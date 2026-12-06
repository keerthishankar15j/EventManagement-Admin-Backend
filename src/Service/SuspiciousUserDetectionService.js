const LoginActivity = require("../Model/LoginActivityModel");
const SuspiciousUserAssessment = require(
  "../Model/SuspiciousUserAssessmentModel"
);
const SuspiciousUserModel = require("../Model/SuspiciousUserModel");
const {
  DEFAULT_TREE_COUNT,
  fitIsolationForest,
  scoreIsolationForest,
  validateForest,
} = require("./IsolationForest");
const {
  FEATURE_DEFINITIONS,
  FEATURE_NAMES,
  MINIMUM_USER_EVENTS,
  buildUserProfiles,
  extractUserProfile,
  getEventTime,
  getIdentity,
  getSharedIpAccounts,
  normalizeEvents,
} = require("./SuspiciousUserFeatures");

const MODEL_ID = "suspicious-user-isolation-forest";
const MODEL_NAME = "Isolation Forest";
const MODEL_VERSION = "1.0.0";
const SCORE_TYPE = "uncalibrated_anomaly_score";
const MINIMUM_TRAINING_PROFILES = 12;

const DEFAULT_CONFIG = Object.freeze({
  historyLimit: 500,
  sharedIpHistoryLimit: 5000,
  trainingEventLimit: 100000,
  minimumTrainingProfiles: MINIMUM_TRAINING_PROFILES,
  treeCount: DEFAULT_TREE_COUNT,
  sampleSize: 256,
  seed: 41,
  suspiciousPercentile: 0.8,
  highPercentile: 0.95,
});

const escapeRegex = (value) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const getIdentityFilter = (identity) => {
  if (identity.userId) {
    return {
      recordType: "login_event",
      userId: identity.userId,
    };
  }

  const emailPattern = new RegExp(
    `^${escapeRegex(identity.userEmail)}$`,
    "i"
  );
  return {
    recordType: "login_event",
    $or: [
      { userEmail: emailPattern },
      { email: emailPattern },
    ],
  };
};

const median = (values) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
};

const quantile = (values, percentile) => {
  if (!values.length) {
    throw new TypeError("Calibration requires at least one model score.");
  }
  const sorted = [...values].sort((left, right) => left - right);
  const position = (sorted.length - 1) * percentile;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  return (
    sorted[lower] +
    (sorted[upper] - sorted[lower]) * (position - lower)
  );
};

const stableHash = (value) => {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

const categoryForScore = (score, thresholds) => {
  if (score >= thresholds.high) return "high";
  if (score >= thresholds.suspicious) return "suspicious";
  return "low";
};

const modelForest = (storedModel) => ({
  formatVersion: storedModel.forestFormatVersion,
  sampleSize: storedModel.sampleSize,
  featureCount: storedModel.featureNames.length,
  trees: storedModel.trees,
});

const validateStoredModel = (storedModel) => {
  if (
    !storedModel ||
    storedModel.name !== MODEL_NAME ||
    storedModel.version !== MODEL_VERSION ||
    !Array.isArray(storedModel.featureNames) ||
    storedModel.featureNames.length !== FEATURE_NAMES.length ||
    storedModel.featureNames.some(
      (feature, index) => feature !== FEATURE_NAMES[index]
    ) ||
    !Array.isArray(storedModel.featureMedians) ||
    storedModel.featureMedians.length !== FEATURE_NAMES.length ||
    storedModel.featureMedians.some((value) => !Number.isFinite(value)) ||
    !storedModel.thresholds ||
    !Number.isFinite(storedModel.thresholds.suspicious) ||
    !Number.isFinite(storedModel.thresholds.high) ||
    storedModel.thresholds.suspicious < 0 ||
    storedModel.thresholds.high > 1 ||
    storedModel.thresholds.high < storedModel.thresholds.suspicious ||
    !Number.isSafeInteger(storedModel.trainingProfileCount) ||
    storedModel.trainingProfileCount < 2
  ) {
    throw new TypeError("The stored Suspicious Users model metadata is invalid.");
  }

  const forest = modelForest(storedModel);
  validateForest(forest, FEATURE_NAMES.length);
  return forest;
};

const makeContributions = (profile, model, forest, score) => {
  const contributions = [];
  for (let index = 0; index < FEATURE_NAMES.length; index += 1) {
    const counterfactual = [...profile.vector];
    counterfactual[index] = model.featureMedians[index];
    const counterfactualScore = scoreIsolationForest(forest, counterfactual);
    const contribution = score - counterfactualScore;
    if (contribution > 0.0001) {
      contributions.push({
        feature: FEATURE_NAMES[index],
        contribution,
        observedValue: profile.vector[index],
        baselineValue: model.featureMedians[index],
        description: FEATURE_DEFINITIONS[index].label,
      });
    }
  }
  return contributions
    .sort((left, right) => right.contribution - left.contribution)
    .slice(0, 4);
};

const explainAssessment = (riskCategory, score, anomalies, thresholds) => {
  const bandDescription =
    riskCategory === "low"
      ? "below the Suspicious threshold learned from held-out login profiles"
      : riskCategory === "high"
        ? "within the highest anomaly-score band learned from held-out login profiles"
        : "within the elevated anomaly-score band learned from held-out login profiles";
  const leadingSignals = anomalies
    .slice(0, 3)
    .map((anomaly) => anomaly.description);

  if (leadingSignals.length) {
    return `The Isolation Forest anomaly score is ${bandDescription}. Model-based counterfactual feature analysis identified: ${leadingSignals.join(" ")}`;
  }
  if (riskCategory === "low") {
    return `The Isolation Forest anomaly score is ${bandDescription}; no individual feature materially increased the score relative to the model's training baseline.`;
  }
  return `The combined login-behaviour profile is ${bandDescription}, although no single feature materially changed the score when compared with its model baseline.`;
};

const recommendedActionFor = (riskCategory) => {
  if (riskCategory === "high") {
    return "Review the linked login activity and verify the user's identity through the normal Admin workflow. Do not block or disable the account based on this score alone.";
  }
  if (riskCategory === "suspicious") {
    return "Review the linked login activity and monitor for further anomalies. This model does not make authentication or account-blocking decisions.";
  }
  return "No action is recommended from this anomaly score alone; continue normal monitoring.";
};

const createSuspiciousUserDetectionService = ({
  LoginActivityModel = LoginActivity,
  AssessmentModel = SuspiciousUserAssessment,
  ModelStore = SuspiciousUserModel,
  config: overrides = {},
  now = () => new Date(),
} = {}) => {
  const config = { ...DEFAULT_CONFIG, ...overrides };
  let assessmentIndexesReady;

  const ensureAssessmentIndexes = () => {
    if (typeof AssessmentModel.createIndexes !== "function") {
      return Promise.resolve();
    }
    if (!assessmentIndexesReady) {
      assessmentIndexesReady = AssessmentModel.createIndexes().catch(
        (error) => {
          assessmentIndexesReady = undefined;
          throw error;
        }
      );
    }
    return assessmentIndexesReady;
  };

  const loadModel = async () => {
    const storedModel = await ModelStore.findOne({ _id: MODEL_ID }).lean();
    if (!storedModel) return null;
    return {
      stored: storedModel,
      forest: validateStoredModel(storedModel),
    };
  };

  const writeAssessment = async (assessment) => {
    await ensureAssessmentIndexes();
    const filter = { identityKey: assessment.identityKey };
    const update = {
      $set: assessment,
      $unset: {
        riskScore: "",
        detectionReasons: "",
      },
    };
    try {
      await AssessmentModel.updateOne(
        filter,
        update,
        { upsert: true, runValidators: true }
      );
    } catch (error) {
      if (error.code !== 11000) throw error;
      await AssessmentModel.updateOne(
        filter,
        update,
        { runValidators: true }
      );
    }
    return assessment;
  };

  const createUnavailableAssessment = async ({
    identity,
    profile,
    reason,
    evaluationTime,
  }) => {
    const latestEvent = profile.latestEvent;
    return writeAssessment({
      identityKey: identity.identityKey,
      userId: identity.userId,
      userEmail:
        identity.userEmail ||
        (typeof latestEvent?.userEmail === "string"
          ? latestEvent.userEmail.toLowerCase()
          : typeof latestEvent?.email === "string"
            ? latestEvent.email.toLowerCase()
            : null),
      analysisStatus: "unavailable",
      unavailableReason: reason,
      anomalyScore: null,
      anomalyScoreType: SCORE_TYPE,
      riskCategory: "unavailable",
      explanation:
        reason === "insufficient_history"
          ? `At least ${MINIMUM_USER_EVENTS} valid login events are required; no AI score was produced.`
          : "A trained Isolation Forest is not available; no AI score was produced.",
      behavioralAnomalies: [],
      detectedAnomalies: [],
      recommendedAction:
        "No automated action is available. Review the existing login history and wait until a model can be trained on a sufficient cohort.",
      relatedEventIds: profile.relatedEventIds || [],
      modelName: MODEL_NAME,
      modelVersion: null,
      analysisTimestamp: evaluationTime,
      lastEvaluatedAt: evaluationTime,
    });
  };

  const createCompletedAssessment = async (
    identity,
    profile,
    loadedModel,
    evaluationTime
  ) => {
    const { stored: model, forest } = loadedModel;
    const anomalyScore = scoreIsolationForest(forest, profile.vector);
    const riskCategory = categoryForScore(anomalyScore, model.thresholds);
    const detectedAnomalies =
      riskCategory === "low"
        ? []
        : makeContributions(profile, model, forest, anomalyScore);
    const explanation = explainAssessment(
      riskCategory,
      anomalyScore,
      detectedAnomalies,
      model.thresholds
    );
    const latestEvent = profile.latestEvent;

    return writeAssessment({
      identityKey: identity.identityKey,
      userId: identity.userId,
      userEmail:
        identity.userEmail ||
        (typeof latestEvent?.userEmail === "string"
          ? latestEvent.userEmail.toLowerCase()
          : typeof latestEvent?.email === "string"
            ? latestEvent.email.toLowerCase()
            : null),
      analysisStatus: "completed",
      unavailableReason: null,
      anomalyScore,
      anomalyScoreType: SCORE_TYPE,
      riskCategory,
      explanation,
      behavioralAnomalies: detectedAnomalies.map(
        (anomaly) => anomaly.description
      ),
      detectedAnomalies,
      recommendedAction: recommendedActionFor(riskCategory),
      relatedEventIds: profile.relatedEventIds,
      modelName: model.name,
      modelVersion: model.version,
      modelTrainedAt: model.trainedAt,
      analysisTimestamp: evaluationTime,
      lastEvaluatedAt: evaluationTime,
    });
  };

  const loadSharedIpEvents = async (userEvents, evaluationTime) => {
    const ips = [
      ...new Set(
        normalizeEvents(userEvents, evaluationTime)
          .filter(
            (event) =>
              event.loginStatus === "failure" &&
              typeof event.ipAddress === "string" &&
              event.ipAddress.trim()
          )
          .map((event) => event.ipAddress)
      ),
    ].slice(0, 50);
    if (!ips.length) return [];

    return LoginActivityModel.find({
      recordType: "login_event",
      loginStatus: "failure",
      ipAddress: { $in: ips },
    })
      .sort({ timestamp: -1, occurredAt: -1, _id: -1 })
      .limit(config.sharedIpHistoryLimit)
      .lean();
  };

  const reassessUser = async ({ userId, userEmail } = {}) => {
    const identity = getIdentity({ userId, userEmail });
    if (!identity) {
      return { skipped: true, reason: "missing_identity" };
    }

    const userEvents = await LoginActivityModel.find(
      getIdentityFilter(identity)
    )
      .sort({ timestamp: -1, occurredAt: -1, _id: -1 })
      .limit(config.historyLimit)
      .lean();
    if (!userEvents.length) {
      return { skipped: true, reason: "no_login_history" };
    }

    const evaluationTime = now();
    const [sharedIpEvents, loadedModel] = await Promise.all([
      loadSharedIpEvents(userEvents, evaluationTime),
      loadModel(),
    ]);
    const sharedIpAccounts = getSharedIpAccounts(
      sharedIpEvents,
      evaluationTime
    );
    const profile = extractUserProfile(userEvents, {
      now: evaluationTime,
      sharedIpAccounts,
      identity,
    });
    if (!profile.sufficientHistory) {
      return createUnavailableAssessment({
        identity,
        profile,
        reason: profile.reason,
        evaluationTime,
      });
    }
    if (!loadedModel) {
      return createUnavailableAssessment({
        identity,
        profile,
        reason: "model_untrained",
        evaluationTime,
      });
    }

    return createCompletedAssessment(
      identity,
      profile,
      loadedModel,
      evaluationTime
    );
  };

  const getModelStatus = async () => {
    const loadedModel = await loadModel();
    if (!loadedModel) {
      return {
        available: false,
        state: "untrained",
        name: MODEL_NAME,
        version: MODEL_VERSION,
        scoreType: SCORE_TYPE,
        featureCount: FEATURE_NAMES.length,
        minimumTrainingProfiles: config.minimumTrainingProfiles,
        trainingProfileCount: 0,
        calibrationProfileCount: 0,
        trainedAt: null,
      };
    }

    const model = loadedModel.stored;
    return {
      available: true,
      state: "ready",
      name: model.name,
      version: model.version,
      scoreType: SCORE_TYPE,
      featureCount: model.featureNames.length,
      trainingProfileCount: model.trainingProfileCount,
      calibrationProfileCount: model.calibrationProfileCount,
      trainingEventCount: model.trainingEventCount,
      thresholds: model.thresholds,
      trainedAt: model.trainedAt,
    };
  };

  const trainModel = async () => {
    const trainingEvents = await LoginActivityModel.find({
      recordType: "login_event",
    })
      .sort({ timestamp: -1, occurredAt: -1, _id: -1 })
      .limit(config.trainingEventLimit)
      .lean();
    const trainingTime = now();
    const profiles = buildUserProfiles(trainingEvents, {
      now: trainingTime,
    });

    if (profiles.length < config.minimumTrainingProfiles) {
      return {
        trained: false,
        state: "insufficient_data",
        name: MODEL_NAME,
        version: MODEL_VERSION,
        profileCount: profiles.length,
        minimumTrainingProfiles: config.minimumTrainingProfiles,
      };
    }

    const deterministicProfiles = [...profiles].sort((left, right) => {
      const leftHash = stableHash(
        `${config.seed}:${left.identity.identityKey}`
      );
      const rightHash = stableHash(
        `${config.seed}:${right.identity.identityKey}`
      );
      return (
        leftHash - rightHash ||
        left.identity.identityKey.localeCompare(right.identity.identityKey)
      );
    });
    const calibrationCount = Math.max(
      2,
      Math.ceil(deterministicProfiles.length * 0.2)
    );
    const calibrationProfiles =
      deterministicProfiles.slice(0, calibrationCount);
    const trainingProfiles =
      deterministicProfiles.slice(calibrationCount);
    if (trainingProfiles.length < 2) {
      return {
        trained: false,
        state: "insufficient_data",
        name: MODEL_NAME,
        version: MODEL_VERSION,
        profileCount: profiles.length,
        minimumTrainingProfiles: config.minimumTrainingProfiles,
      };
    }

    const forest = fitIsolationForest(
      trainingProfiles.map((profile) => profile.vector),
      {
        treeCount: config.treeCount,
        sampleSize: config.sampleSize,
        seed: config.seed,
      }
    );
    const calibrationScores = calibrationProfiles.map((profile) =>
      scoreIsolationForest(forest, profile.vector)
    );
    const featureMedians = FEATURE_NAMES.map((_, featureIndex) =>
      median(
        trainingProfiles.map((profile) => profile.vector[featureIndex])
      )
    );
    const thresholds = {
      suspicious: quantile(
        calibrationScores,
        config.suspiciousPercentile
      ),
      high: quantile(calibrationScores, config.highPercentile),
    };
    const allTimes = profiles.flatMap((profile) =>
      profile.events.map((event) => getEventTime(event))
    );
    const modelDocument = {
      _id: MODEL_ID,
      name: MODEL_NAME,
      version: MODEL_VERSION,
      forestFormatVersion: forest.formatVersion,
      featureNames: FEATURE_NAMES,
      trees: forest.trees,
      sampleSize: forest.sampleSize,
      featureMedians,
      thresholds,
      trainingProfileCount: trainingProfiles.length,
      calibrationProfileCount: calibrationProfiles.length,
      trainingEventCount: profiles.reduce(
        (total, profile) => total + profile.eventCount,
        0
      ),
      trainedAt: trainingTime,
      trainingRangeStart: new Date(Math.min(...allTimes)),
      trainingRangeEnd: new Date(Math.max(...allTimes)),
    };

    const savedModel = await ModelStore.findOneAndUpdate(
      { _id: MODEL_ID },
      { $set: modelDocument },
      { upsert: true, new: true, runValidators: true }
    ).lean();
    const storedModel = savedModel || modelDocument;
    const loadedModel = {
      stored: storedModel,
      forest: validateStoredModel(storedModel),
    };
    for (const profile of profiles) {
      await createCompletedAssessment(
        profile.identity,
        profile,
        loadedModel,
        trainingTime
      );
    }

    return {
      trained: true,
      state: "ready",
      name: MODEL_NAME,
      version: MODEL_VERSION,
      trainingProfileCount: trainingProfiles.length,
      calibrationProfileCount: calibrationProfiles.length,
      trainingEventCount: modelDocument.trainingEventCount,
      trainedAt: trainingTime,
    };
  };

  return {
    getModelStatus,
    reassessUser,
    trainModel,
  };
};

const defaultService = createSuspiciousUserDetectionService();

module.exports = {
  DEFAULT_CONFIG,
  FEATURE_NAMES,
  MODEL_NAME,
  MODEL_VERSION,
  SCORE_TYPE,
  createSuspiciousUserDetectionService,
  reassessUser: defaultService.reassessUser,
  getModelStatus: defaultService.getModelStatus,
  trainModel: defaultService.trainModel,
};
