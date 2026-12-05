const LoginActivity = require("../Model/LoginActivityModel");
const SuspiciousUserAssessment = require(
  "../Model/SuspiciousUserAssessmentModel"
);

const DEFAULT_CONFIG = Object.freeze({
  historyLimit: 200,
  sharedIpHistoryLimit: 500,
  lowRiskMax: 19,
  suspiciousRiskMax: 49,
  failureWindowMs: 15 * 60 * 1000,
  sharedIpWindowMs: 15 * 60 * 1000,
  frequencyWindowMs: 10 * 60 * 1000,
  successAfterFailureWindowMs: 30 * 60 * 1000,
  repeatedFailureThreshold: 4,
  severeFailureThreshold: 8,
  successAfterFailureThreshold: 3,
  unusualFrequencyThreshold: 10,
  sharedIpAccountThreshold: 4,
  sharedIpFailureThreshold: 8,
  deviceBaselineEvents: 5,
  repeatedFailurePoints: 20,
  severeFailurePoints: 35,
  successfulLoginAfterFailuresPoints: 15,
  unusualFrequencyPoints: 15,
  sharedIpPoints: 15,
  newDeviceOrBrowserPoints: 10,
});

const getEventTime = (event) => {
  if (event.timestamp !== null && event.timestamp !== undefined) {
    const timestamp = new Date(event.timestamp).getTime();
    if (Number.isFinite(timestamp)) {
      return timestamp;
    }
  }

  if (event.occurredAt === null || event.occurredAt === undefined) {
    return null;
  }
  const occurredAt = new Date(event.occurredAt).getTime();
  return Number.isFinite(occurredAt) ? occurredAt : null;
};

const getAccountIdentity = (event) => {
  if (typeof event.userId === "string" && event.userId.trim()) {
    return `id:${event.userId.trim()}`;
  }

  const email = event.userEmail || event.email;
  return typeof email === "string" && email.trim()
    ? `email:${email.trim().toLowerCase()}`
    : null;
};

const getIdentity = ({ userId, userEmail }) => {
  if (typeof userId === "string" && userId.trim()) {
    const normalizedUserId = userId.trim();
    return {
      identityKey: `id:${normalizedUserId}`,
      userId: normalizedUserId,
    };
  }

  if (typeof userEmail === "string" && userEmail.trim()) {
    const normalizedEmail = userEmail.trim().toLowerCase();
    return {
      identityKey: `email:${normalizedEmail}`,
      userId: null,
      userEmail: normalizedEmail,
    };
  }

  return null;
};

const escapeRegex = (value) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const getUserHistoryFilter = (identity) => {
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

const getRiskCategory = (riskScore, config = DEFAULT_CONFIG) => {
  if (riskScore <= config.lowRiskMax) {
    return "low";
  }
  if (riskScore <= config.suspiciousRiskMax) {
    return "suspicious";
  }
  return "high";
};

const evaluateRisk = ({
  userEvents = [],
  sharedIpEvents = [],
  now = new Date(),
  config: overrides = {},
} = {}) => {
  const config = { ...DEFAULT_CONFIG, ...overrides };
  const nowMs = new Date(now).getTime();
  const validUserEvents = userEvents.filter(
    (event) => {
      const eventTime = getEventTime(event);
      return eventTime !== null && eventTime <= nowMs;
    }
  );
  let riskScore = 0;
  const detectionReasons = [];
  const relatedEventIds = new Set();

  const addReason = (code, description, points, events) => {
    riskScore += points;
    detectionReasons.push({ code, description, points });
    for (const event of events) {
      if (typeof event.eventId === "string" && event.eventId) {
        relatedEventIds.add(event.eventId);
      }
    }
  };

  const recentFailures = validUserEvents.filter((event) => {
    const eventTime = getEventTime(event);
    return (
      event.loginStatus === "failure" &&
      eventTime >= nowMs - config.failureWindowMs &&
      eventTime <= nowMs
    );
  });

  if (recentFailures.length >= config.severeFailureThreshold) {
    addReason(
      "repeated_failures",
      `${recentFailures.length} failed login attempts were recorded for this account in the recent window.`,
      config.severeFailurePoints,
      recentFailures
    );
  } else if (
    recentFailures.length >= config.repeatedFailureThreshold
  ) {
    addReason(
      "repeated_failures",
      `${recentFailures.length} failed login attempts were recorded for this account in the recent window.`,
      config.repeatedFailurePoints,
      recentFailures
    );
  }

  const recentAttempts = validUserEvents.filter((event) => {
    const eventTime = getEventTime(event);
    return (
      eventTime >= nowMs - config.frequencyWindowMs &&
      eventTime <= nowMs
    );
  });
  if (recentAttempts.length >= config.unusualFrequencyThreshold) {
    addReason(
      "unusual_login_frequency",
      `${recentAttempts.length} login attempts occurred in a short time window.`,
      config.unusualFrequencyPoints,
      recentAttempts
    );
  }

  const latestSuccess = validUserEvents
    .filter((event) => event.loginStatus === "success")
    .sort((left, right) => getEventTime(right) - getEventTime(left))[0];
  if (latestSuccess) {
    const successTime = getEventTime(latestSuccess);
    const failuresBeforeSuccess = validUserEvents.filter((event) => {
      const eventTime = getEventTime(event);
      return (
        event.loginStatus === "failure" &&
        eventTime >=
          successTime - config.successAfterFailureWindowMs &&
        eventTime < successTime
      );
    });
    if (
      failuresBeforeSuccess.length >=
      config.successAfterFailureThreshold
    ) {
      addReason(
        "success_after_repeated_failures",
        `A successful login followed ${failuresBeforeSuccess.length} failed attempts.`,
        config.successfulLoginAfterFailuresPoints,
        [...failuresBeforeSuccess, latestSuccess]
      );
    }
  }

  const recentSharedEvents = sharedIpEvents.filter((event) => {
    const eventTime = getEventTime(event);
    return (
      event.loginStatus === "failure" &&
      eventTime !== null &&
      eventTime >= nowMs - config.sharedIpWindowMs &&
      eventTime <= nowMs
    );
  });
  const recentUserIps = new Set(
    validUserEvents
      .filter((event) => {
        const eventTime = getEventTime(event);
        return (
          event.loginStatus === "failure" &&
          eventTime >= nowMs - config.sharedIpWindowMs &&
          eventTime <= nowMs &&
          typeof event.ipAddress === "string"
        );
      })
      .map((event) => event.ipAddress)
  );
  const sharedIpEvidence = [];

  for (const ipAddress of recentUserIps) {
    const ipEvents = recentSharedEvents.filter(
      (event) => event.ipAddress === ipAddress
    );
    const distinctAccounts = new Set(
      ipEvents.map(getAccountIdentity).filter(Boolean)
    );
    if (
      distinctAccounts.size >= config.sharedIpAccountThreshold &&
      ipEvents.length >= config.sharedIpFailureThreshold
    ) {
      sharedIpEvidence.push(...ipEvents);
    }
  }
  if (sharedIpEvidence.length) {
    addReason(
      "shared_ip_failures",
      "Repeated failed logins from the same IP affected multiple known accounts; shared IP alone is not treated as sufficient risk.",
      config.sharedIpPoints,
      sharedIpEvidence
    );
  }

  const successfulEvents = validUserEvents
    .filter((event) => event.loginStatus === "success")
    .sort((left, right) => getEventTime(right) - getEventTime(left));
  const latestSuccessfulEvent = successfulEvents[0];
  const baseline = successfulEvents.slice(1);
  if (
    latestSuccessfulEvent &&
    baseline.length >= config.deviceBaselineEvents
  ) {
    const newDevice =
      typeof latestSuccessfulEvent.device === "string" &&
      !baseline.some(
        (event) => event.device === latestSuccessfulEvent.device
      );
    const newBrowser =
      typeof latestSuccessfulEvent.browser === "string" &&
      !baseline.some(
        (event) => event.browser === latestSuccessfulEvent.browser
      );
    if (newDevice || newBrowser) {
      const changedSignals = [
        newDevice ? "device" : null,
        newBrowser ? "browser" : null,
      ]
        .filter(Boolean)
        .join(" and ");
      addReason(
        "new_device_or_browser",
        `The latest successful login used a ${changedSignals} not seen in at least ${config.deviceBaselineEvents} prior successful logins.`,
        config.newDeviceOrBrowserPoints,
        [latestSuccessfulEvent]
      );
    }
  }

  riskScore = Math.min(100, riskScore);
  return {
    riskScore,
    riskCategory: getRiskCategory(riskScore, config),
    detectionReasons,
    relatedEventIds: [...relatedEventIds].slice(-50),
  };
};

const createSuspiciousUserDetectionService = ({
  LoginActivityModel = LoginActivity,
  AssessmentModel = SuspiciousUserAssessment,
  config = DEFAULT_CONFIG,
  now = () => new Date(),
} = {}) => {
  const resolvedConfig = { ...DEFAULT_CONFIG, ...config };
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

  const reassessUser = async ({ userId, userEmail } = {}) => {
    const identity = getIdentity({ userId, userEmail });
    if (!identity) {
      return { skipped: true, reason: "missing_identity" };
    }

    const userEvents = await LoginActivityModel.find(
      getUserHistoryFilter(identity)
    )
      .sort({ timestamp: -1, occurredAt: -1, _id: -1 })
      .limit(resolvedConfig.historyLimit)
      .lean();
    if (!userEvents.length) {
      return { skipped: true, reason: "no_login_history" };
    }

    const evaluationTime = now();
    const sharedWindowStart = new Date(
      new Date(evaluationTime).getTime() -
        resolvedConfig.sharedIpWindowMs
    );
    const recentIps = [
      ...new Set(
        userEvents
          .filter(
            (event) =>
              event.loginStatus === "failure" &&
              typeof event.ipAddress === "string" &&
              getEventTime(event) >= sharedWindowStart.getTime()
          )
          .map((event) => event.ipAddress)
      ),
    ].slice(0, 5);
    let sharedIpEvents = [];
    if (recentIps.length) {
      sharedIpEvents = await LoginActivityModel.find({
        recordType: "login_event",
        loginStatus: "failure",
        ipAddress: { $in: recentIps },
        $or: [
          { timestamp: { $gte: sharedWindowStart } },
          { occurredAt: { $gte: sharedWindowStart } },
        ],
      })
        .sort({ timestamp: -1, occurredAt: -1, _id: -1 })
        .limit(resolvedConfig.sharedIpHistoryLimit)
        .lean();
    }

    const evaluation = evaluateRisk({
      userEvents,
      sharedIpEvents,
      now: evaluationTime,
      config: resolvedConfig,
    });
    const latestEvent = userEvents[0];
    const storedAssessment = {
      identityKey: identity.identityKey,
      userId: identity.userId,
      userEmail:
        identity.userEmail ||
        (typeof latestEvent.userEmail === "string"
          ? latestEvent.userEmail.toLowerCase()
          : typeof latestEvent.email === "string"
            ? latestEvent.email.toLowerCase()
            : null),
      ...evaluation,
      lastEvaluatedAt: evaluationTime,
    };

    await ensureAssessmentIndexes();
    const assessmentFilter = {
      identityKey: identity.identityKey,
    };
    try {
      await AssessmentModel.updateOne(
        assessmentFilter,
        { $set: storedAssessment },
        { upsert: true, runValidators: true }
      );
    } catch (error) {
      if (error.code !== 11000) {
        throw error;
      }
      await AssessmentModel.updateOne(
        assessmentFilter,
        { $set: storedAssessment },
        { runValidators: true }
      );
    }

    return storedAssessment;
  };

  return { reassessUser };
};

const defaultService = createSuspiciousUserDetectionService();

module.exports = {
  DEFAULT_CONFIG,
  createSuspiciousUserDetectionService,
  evaluateRisk,
  getIdentity,
  getRiskCategory,
  reassessUser: defaultService.reassessUser,
};
