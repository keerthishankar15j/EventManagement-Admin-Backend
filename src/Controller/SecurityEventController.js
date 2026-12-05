const LoginActivity = require("../Model/LoginActivityModel");
const SuspiciousUserAssessment = require(
  "../Model/SuspiciousUserAssessmentModel"
);
const { waitUntil } = require("@vercel/functions");
const validateLoginEvent = require("../Utils/loginEventValidation");
const {
  reassessUser: defaultReassessUser,
} = require("../Service/SuspiciousUserDetectionService");

const isSameEvent = (storedEvent, event) => {
  const storedTimestamp = new Date(
    storedEvent.timestamp || storedEvent.occurredAt
  ).getTime();
  const storedEmail =
    storedEvent.userEmail ?? storedEvent.email ?? null;
  const emailsMatch =
    storedEmail === null
      ? event.userEmail === null
      : typeof event.userEmail === "string" &&
        String(storedEmail).toLowerCase() === event.userEmail;

  return (
    String(storedEvent.userId) === String(event.userId) &&
    emailsMatch &&
    storedEvent.loginStatus === event.loginStatus &&
    (storedEvent.loginMethod || "unknown") === event.loginMethod &&
    storedEvent.ipAddress === event.ipAddress &&
    (storedEvent.userAgent || null) === event.userAgent &&
    storedEvent.browser === event.browser &&
    storedEvent.device === event.device &&
    storedTimestamp === event.timestamp.getTime()
  );
};

const safeErrorLog = (label, error) => {
  console.error(label, error.name, error.code);
};

const parseFilters = (query) => {
  const page = Number(query.page ?? 1);
  const limit = Number(query.limit ?? 50);
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100
  ) {
    return {
      valid: false,
      message: "page must be positive and limit must be between 1 and 100.",
    };
  }

  const filters = {};
  if (query.loginMethod !== undefined) {
    if (!["password", "google", "unknown"].includes(query.loginMethod)) {
      return {
        valid: false,
        message: "loginMethod must be password, google, or unknown.",
      };
    }
    filters.loginMethod = query.loginMethod;
  }

  if (query.loginStatus !== undefined) {
    if (!["success", "failure"].includes(query.loginStatus)) {
      return {
        valid: false,
        message: "loginStatus must be success or failure.",
      };
    }
    filters.loginStatus = query.loginStatus;
  }

  const dateRange = {};
  for (const [queryName, operator] of [["from", "$gte"], ["to", "$lte"]]) {
    if (query[queryName] === undefined) {
      continue;
    }

    const date = new Date(query[queryName]);
    if (Number.isNaN(date.getTime())) {
      return {
        valid: false,
        message: `${queryName} must be a valid date.`,
      };
    }
    dateRange[operator] = date;
  }

  if (
    dateRange.$gte &&
    dateRange.$lte &&
    dateRange.$gte > dateRange.$lte
  ) {
    return {
      valid: false,
      message: "from must be earlier than or equal to to.",
    };
  }

  return {
    valid: true,
    page,
    limit,
    filters,
    dateRange: Object.keys(dateRange).length ? dateRange : null,
  };
};

const buildEventFilter = (parsed) => {
  const filter = {
    recordType: "login_event",
    ...parsed.filters,
  };

  if (parsed.dateRange) {
    filter.$or = [
      { timestamp: parsed.dateRange },
      { occurredAt: parsed.dateRange },
    ];
  }

  return filter;
};

const getAssessmentIdentityKey = (event) => {
  if (typeof event.userId === "string" && event.userId.trim()) {
    return `id:${event.userId.trim()}`;
  }

  const email = event.userEmail || event.email;
  return typeof email === "string" && email.trim()
    ? `email:${email.trim().toLowerCase()}`
    : null;
};

const enrichEventsWithAssessments = async (
  events,
  AssessmentModel
) => {
  const identityKeys = [
    ...new Set(events.map(getAssessmentIdentityKey).filter(Boolean)),
  ];
  if (!identityKeys.length) {
    return events;
  }

  const assessments = await AssessmentModel.find({
    identityKey: { $in: identityKeys },
  }).lean();
  const assessmentsByIdentity = new Map(
    assessments.map((assessment) => [
      assessment.identityKey,
      assessment,
    ])
  );
  const legacyRiskLevels = {
    low: "low",
    suspicious: "medium",
    high: "high",
  };

  return events.map((event) => {
    const assessment = assessmentsByIdentity.get(
      getAssessmentIdentityKey(event)
    );
    if (!assessment) {
      return event;
    }

    return {
      ...event,
      riskScore: assessment.riskScore,
      riskLevel: legacyRiskLevels[assessment.riskCategory],
      suspicious: assessment.riskCategory !== "low",
      riskReasons: Array.isArray(assessment.detectionReasons)
        ? assessment.detectionReasons.map(
            (reason) => reason.description
          )
        : [],
    };
  });
};

const createSecurityEventController = ({
  LoginActivityModel = LoginActivity,
  AssessmentModel = SuspiciousUserAssessment,
  validateEvent = validateLoginEvent,
  reassessUser = defaultReassessUser,
  scheduleReassessment = (task) => {
    if (process.env.VERCEL) {
      waitUntil(task());
      return;
    }
    setImmediate(() => {
      void task();
    });
  },
  now = () => new Date(),
} = {}) => {
  let indexesReady;

  const ensureIndexes = () => {
    if (!indexesReady) {
      indexesReady = LoginActivityModel.createIndexes().catch((error) => {
        indexesReady = undefined;
        throw error;
      });
    }
    return indexesReady;
  };

  const scheduleUserReassessment = (event) => {
    if (!event.userId && !event.userEmail) {
      return;
    }

    try {
      const task = () =>
        Promise.resolve()
          .then(() =>
            reassessUser({
              userId: event.userId,
              userEmail: event.userEmail,
            })
          )
          .catch((error) =>
            safeErrorLog(
              "LOGIN EVENT RISK REASSESSMENT ERROR:",
              error
            )
          );
      scheduleReassessment(task);
    } catch (error) {
      safeErrorLog(
        "LOGIN EVENT RISK REASSESSMENT SCHEDULING ERROR:",
        error
      );
    }
  };

  const createLoginEvent = async (req, res) => {
    const validation = req.loginEvent
      ? {
          valid: true,
          event: req.loginEvent,
        }
      : validateEvent(req.body);
    if (!validation.valid) {
      return res.status(400).json({
        success: false,
        message: validation.message,
      });
    }

    const event = validation.event;
    const eventFilter = {
      recordType: "login_event",
      eventId: event.eventId,
    };

    try {
      await ensureIndexes();

      const existingEvent = await LoginActivityModel.findOne(
        eventFilter
      ).lean();
      if (existingEvent) {
        if (isSameEvent(existingEvent, event)) {
          return res.status(200).json({
            success: true,
            eventId: event.eventId,
            duplicate: true,
          });
        }
        return res.status(409).json({
          success: false,
          message: "eventId was already used for a different login event.",
        });
      }

      const record = {
        recordType: "login_event",
        eventId: event.eventId,
        userId: event.userId,
        email: event.userEmail,
        userEmail: event.userEmail,
        loginStatus: event.loginStatus,
        loginMethod: event.loginMethod,
        timestamp: event.timestamp,
        occurredAt: event.timestamp,
        ipAddress: event.ipAddress,
        userAgent: event.userAgent,
        device: event.device,
        browser: event.browser,
        receivedAt: now(),
      };

      await LoginActivityModel.create(record);
      scheduleUserReassessment(event);

      return res.status(201).json({
        success: true,
        eventId: event.eventId,
        duplicate: false,
      });
    } catch (error) {
      if (error.code === 11000) {
        try {
          const existingEvent = await LoginActivityModel.findOne(
            eventFilter
          ).lean();

          if (existingEvent && isSameEvent(existingEvent, event)) {
            return res.status(200).json({
              success: true,
              eventId: event.eventId,
              duplicate: true,
            });
          }

          if (existingEvent) {
            return res.status(409).json({
              success: false,
              message: "eventId was already used for a different login event.",
            });
          }
        } catch (lookupError) {
          safeErrorLog("LOGIN EVENT DUPLICATE LOOKUP ERROR:", lookupError);
          return res.status(500).json({
            success: false,
            message: "Unable to process the login event.",
          });
        }
      }

      safeErrorLog("LOGIN EVENT PERSISTENCE ERROR:", error);
      return res.status(500).json({
        success: false,
        message: "Unable to store the login event.",
      });
    }
  };

  const listLoginEvents = async (req, res) => {
    const parsed = parseFilters(req.query);
    if (!parsed.valid) {
      return res.status(400).json({
        success: false,
        message: parsed.message,
      });
    }

    try {
      const filter = buildEventFilter(parsed);
      const [events, total] = await Promise.all([
        LoginActivityModel.find(filter)
          .sort({ timestamp: -1, occurredAt: -1, _id: -1 })
          .skip((parsed.page - 1) * parsed.limit)
          .limit(parsed.limit)
          .lean(),
        LoginActivityModel.countDocuments(filter),
      ]);
      const enrichedEvents = await enrichEventsWithAssessments(
        events,
        AssessmentModel
      );

      return res.status(200).json({
        success: true,
        data: {
          events: enrichedEvents,
          total,
          page: parsed.page,
          limit: parsed.limit,
        },
      });
    } catch (error) {
      safeErrorLog("LOGIN EVENT HISTORY ERROR:", error);
      return res.status(500).json({
        success: false,
        message: "Unable to fetch login events.",
      });
    }
  };

  const getLoginEvents = (req, res) =>
    listLoginEvents(req, res);

  const getLoginEvent = async (req, res) => {
    if (!req.params.eventId || req.params.eventId.length > 128) {
      return res.status(400).json({
        success: false,
        message: "eventId is invalid.",
      });
    }

    try {
      const event = await LoginActivityModel.findOne({
        recordType: "login_event",
        eventId: req.params.eventId,
      }).lean();
      if (!event) {
        return res.status(404).json({
          success: false,
          message: "Login event not found.",
        });
      }

      return res.status(200).json({
        success: true,
        data: event,
      });
    } catch (error) {
      safeErrorLog("LOGIN EVENT DETAIL ERROR:", error);
      return res.status(500).json({
        success: false,
        message: "Unable to fetch login event.",
      });
    }
  };

  const getLoginStats = async (req, res) => {
    const parsed = parseFilters(req.query);
    if (!parsed.valid) {
      return res.status(400).json({
        success: false,
        message: parsed.message,
      });
    }

    const filter = buildEventFilter(parsed);
    try {
      const [total, successful, failed] = await Promise.all([
        LoginActivityModel.countDocuments(filter),
        LoginActivityModel.countDocuments({
          ...filter,
          loginStatus: "success",
        }),
        LoginActivityModel.countDocuments({
          ...filter,
          loginStatus: "failure",
        }),
      ]);

      return res.status(200).json({
        success: true,
        data: {
          total,
          successful,
          failed,
        },
      });
    } catch (error) {
      safeErrorLog("LOGIN EVENT STATS ERROR:", error);
      return res.status(500).json({
        success: false,
        message: "Unable to fetch login event statistics.",
      });
    }
  };

  return {
    createLoginEvent,
    getLoginEvents,
    getLoginEvent,
    getLoginStats,
  };
};

const controller = createSecurityEventController();

module.exports = {
  ...controller,
  createSecurityEventController,
};
