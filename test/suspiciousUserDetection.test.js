const assert = require("node:assert/strict");
const http = require("node:http");
const jwt = require("jsonwebtoken");
const test = require("node:test");
const express = require("express");

const createSecurityEventController = require(
  "../src/Controller/SecurityEventController"
).createSecurityEventController;
const createSuspiciousUserController = require(
  "../src/Controller/SuspiciousUserController"
).createSuspiciousUserController;
const createUserActivityRouter = require(
  "../src/Router/UserActivityRouter"
).createUserActivityRouter;
const SuspiciousUserAssessment = require(
  "../src/Model/SuspiciousUserAssessmentModel"
);
const {
  createSuspiciousUserDetectionService,
  evaluateRisk,
} = require("../src/Service/SuspiciousUserDetectionService");

const NOW = new Date("2026-12-05T12:00:00.000Z");
const BASE_EVENT = {
  userId: "user-123",
  userEmail: "person@example.com",
  loginStatus: "failure",
  loginMethod: "password",
  ipAddress: "203.0.113.10",
  userAgent: "Test browser",
  browser: "Chrome",
  device: "Desktop",
};

const eventAt = (eventId, minutesAgo, overrides = {}) => ({
  ...BASE_EVENT,
  eventId,
  timestamp: new Date(NOW.getTime() - minutesAgo * 60_000),
  occurredAt: new Date(NOW.getTime() - minutesAgo * 60_000),
  ...overrides,
});

const createResponse = () => ({
  statusCode: 200,
  payload: undefined,
  status(statusCode) {
    this.statusCode = statusCode;
    return this;
  },
  json(payload) {
    this.payload = payload;
    return this;
  },
});

const createQuery = (result) => ({
  sort() {
    return this;
  },
  skip() {
    return this;
  },
  limit() {
    return this;
  },
  lean: async () => result,
});

test("one failed login alone remains low risk", () => {
  const result = evaluateRisk({
    userEvents: [eventAt("failure-1", 1)],
    now: NOW,
  });
  assert.equal(result.riskScore, 0);
  assert.equal(result.riskCategory, "low");
  assert.deepEqual(result.detectionReasons, []);
});

test("risk thresholds can be configured per service instance", () => {
  const result = evaluateRisk({
    userEvents: [
      eventAt("failure-1", 1),
      eventAt("failure-2", 2),
    ],
    now: NOW,
    config: {
      repeatedFailureThreshold: 2,
      repeatedFailurePoints: 50,
    },
  });

  assert.equal(result.riskScore, 50);
  assert.equal(result.riskCategory, "high");
});

test("repeated failures cross the suspicious threshold", () => {
  const userEvents = Array.from({ length: 4 }, (_, index) =>
    eventAt(`failure-${index}`, index + 1)
  );
  const result = evaluateRisk({ userEvents, now: NOW });

  assert.equal(result.riskScore, 20);
  assert.equal(result.riskCategory, "suspicious");
  assert.equal(result.detectionReasons[0].code, "repeated_failures");
  assert.equal(result.relatedEventIds.length, 4);
});

test("combined repeated failures, high frequency, and success after failures are high risk", () => {
  const failures = Array.from({ length: 8 }, (_, index) =>
    eventAt(`failure-${index}`, 10 - index)
  );
  const successes = [
    eventAt("success-1", 1, { loginStatus: "success" }),
    eventAt("success-2", 0.5, { loginStatus: "success" }),
  ];
  const result = evaluateRisk({
    userEvents: [...failures, ...successes],
    now: NOW,
  });

  assert.equal(result.riskScore, 65);
  assert.equal(result.riskCategory, "high");
  assert.deepEqual(
    result.detectionReasons.map((reason) => reason.code),
    [
      "repeated_failures",
      "unusual_login_frequency",
      "success_after_repeated_failures",
    ]
  );
});

test("shared-IP failures alone do not classify a user as suspicious", () => {
  const targetEvent = eventAt("target-failure", 1);
  const sharedIpEvents = Array.from({ length: 8 }, (_, index) =>
    eventAt(`shared-failure-${index}`, 2, {
      userId: `user-${index}`,
      userEmail: `user${index}@example.com`,
    })
  );
  sharedIpEvents.push(targetEvent);

  const result = evaluateRisk({
    userEvents: [targetEvent],
    sharedIpEvents,
    now: NOW,
  });

  assert.equal(result.riskScore, 15);
  assert.equal(result.riskCategory, "low");
  assert.equal(result.detectionReasons[0].code, "shared_ip_failures");
});

test("a new device is considered only after enough successful history", () => {
  const insufficientHistory = [
    eventAt("old-success", 100, { loginStatus: "success" }),
    eventAt("new-device", 1, {
      loginStatus: "success",
      device: "Mobile",
    }),
  ];
  const enoughHistory = [
    ...Array.from({ length: 5 }, (_, index) =>
      eventAt(`baseline-${index}`, 100 - index, {
        loginStatus: "success",
      })
    ),
    eventAt("new-device", 1, {
      loginStatus: "success",
      device: "Mobile",
    }),
  ];

  assert.equal(
    evaluateRisk({ userEvents: insufficientHistory, now: NOW }).riskScore,
    0
  );
  const result = evaluateRisk({ userEvents: enoughHistory, now: NOW });
  assert.equal(result.riskScore, 10);
  assert.equal(result.detectionReasons[0].code, "new_device_or_browser");
});

test("reassessment skips missing identities or users without login history", async () => {
  let writes = 0;
  const service = createSuspiciousUserDetectionService({
    LoginActivityModel: {
      find: () => createQuery([]),
    },
    AssessmentModel: {
      updateOne: async () => {
        writes += 1;
      },
    },
    now: () => NOW,
  });

  assert.deepEqual(await service.reassessUser({}), {
    skipped: true,
    reason: "missing_identity",
  });
  assert.deepEqual(
    await service.reassessUser({ userId: "unknown-user" }),
    { skipped: true, reason: "no_login_history" }
  );
  assert.equal(writes, 0);
});

test("reassessment stores an explainable assessment from existing login history", async () => {
  const userEvents = Array.from({ length: 4 }, (_, index) =>
    eventAt(`stored-failure-${index}`, index + 1)
  );
  const writes = [];
  const service = createSuspiciousUserDetectionService({
    LoginActivityModel: {
      find: (filter) =>
        createQuery(filter.ipAddress ? [] : userEvents),
    },
    AssessmentModel: {
      updateOne: async (...args) => writes.push(args),
    },
    now: () => NOW,
  });

  const result = await service.reassessUser({
    userId: "user-123",
  });

  assert.equal(result.userId, "user-123");
  assert.equal(result.userEmail, "person@example.com");
  assert.equal(result.riskScore, 20);
  assert.equal(result.riskCategory, "suspicious");
  assert.equal(result.detectionReasons[0].code, "repeated_failures");
  assert.equal(result.relatedEventIds.length, 4);
  assert.equal(result.lastEvaluatedAt, NOW);
  assert.equal(writes.length, 1);
  assert.equal(writes[0][0].identityKey, "id:user-123");
  assert.equal(writes[0][2].upsert, true);
});

test("assessment collection has a unique identity key and category index", () => {
  const indexes = SuspiciousUserAssessment.schema.indexes();
  const uniqueIdentityIndex = indexes.find(
    ([fields]) => fields.identityKey === 1
  );
  const categoryIndex = indexes.find(
    ([fields]) =>
      fields.riskCategory === 1 &&
      fields.riskScore === -1
  );

  assert.equal(
    SuspiciousUserAssessment.collection.collectionName,
    "suspicious_user_assessments"
  );
  assert.equal(uniqueIdentityIndex[1].unique, true);
  assert.ok(categoryIndex);
});

test("GET login events preserves its existing per-event risk data", async () => {
  const event = eventAt("event-with-assessment", 1, {
    loginStatus: "success",
    riskScore: 15,
    riskLevel: "low",
    suspicious: false,
    riskReasons: ["Existing event-level risk result."],
  });
  const { getLoginEvents } = createSecurityEventController({
    LoginActivityModel: {
      find: () => createQuery([event]),
      countDocuments: async () => 1,
    },
  });
  const response = createResponse();

  await getLoginEvents({ query: {} }, response);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.payload.data.events, [event]);
  assert.equal(response.payload.data.total, 1);
});

test("new login events schedule reassessment once without changing the event response", async (t) => {
  t.mock.method(console, "error", () => {});
  const records = new Map();
  const scheduledTasks = [];
  const calls = [];
  const { createLoginEvent } = createSecurityEventController({
    LoginActivityModel: {
      createIndexes: async () => {},
      findOne: (filter) => ({
        lean: async () => records.get(filter.eventId) || null,
      }),
      create: async (record) => {
        records.set(record.eventId, record);
      },
    },
    assessRisk: async () => ({
      riskScore: 0,
      riskLevel: "low",
      suspicious: false,
      riskReasons: [],
    }),
    reassessUser: async (identity) => calls.push(identity),
    scheduleReassessment: (task) => scheduledTasks.push(task),
    now: () => NOW,
  });
  const body = {
    eventId: "event-for-risk-test",
    ...BASE_EVENT,
    timestamp: NOW.toISOString(),
    loginStatus: "success",
  };
  const firstResponse = createResponse();

  await createLoginEvent({ body }, firstResponse);
  assert.equal(firstResponse.statusCode, 201);
  assert.equal(firstResponse.payload.success, true);
  assert.equal(firstResponse.payload.eventId, body.eventId);
  assert.equal(firstResponse.payload.duplicate, false);
  assert.equal(firstResponse.payload.riskScore, 0);
  assert.equal(scheduledTasks.length, 1);
  assert.equal(calls.length, 0);

  await scheduledTasks[0]();
  assert.deepEqual(calls, [
    { userId: "user-123", userEmail: "person@example.com" },
  ]);

  const duplicateResponse = createResponse();
  await createLoginEvent({ body }, duplicateResponse);
  assert.equal(duplicateResponse.statusCode, 200);
  assert.equal(scheduledTasks.length, 1);
});

test("reassessment failures do not change successful login-event ingestion", async (t) => {
  t.mock.method(console, "error", () => {});
  const scheduledTasks = [];
  const { createLoginEvent } = createSecurityEventController({
    LoginActivityModel: {
      createIndexes: async () => {},
      findOne: () => ({ lean: async () => null }),
      create: async () => {},
    },
    assessRisk: async () => ({
      riskScore: 0,
      riskLevel: "low",
      suspicious: false,
      riskReasons: [],
    }),
    reassessUser: async () => {
      throw new Error("private assessment database error");
    },
    scheduleReassessment: (task) => scheduledTasks.push(task),
  });
  const response = createResponse();

  await createLoginEvent(
    {
      body: {
        eventId: "assessment-error-event",
        ...BASE_EVENT,
        timestamp: NOW.toISOString(),
      },
    },
    response
  );
  await scheduledTasks[0]();

  assert.equal(response.statusCode, 201);
  assert.equal(response.payload.message, undefined);
});

test("suspicious-user APIs require Admin authentication", async (t) => {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "test-only-admin-jwt-secret-0123456789";
  const app = express();
  app.use(
    "/login-activity",
    createUserActivityRouter({
      listSuspiciousUsersHandler: (req, res) =>
        res.status(200).json({ success: true }),
    })
  );
  const server = http.createServer(app);

  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  try {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/login-activity/suspicious-users`
    );
    assert.equal(response.status, 401);

    const token = jwt.sign(
      {
        id: "admin-123",
        email: "admin@example.com",
        role: "admin",
      },
      process.env.JWT_SECRET,
      { expiresIn: "5m" }
    );
    const authorizedResponse = await fetch(
      `http://127.0.0.1:${server.address().port}/login-activity/suspicious-users`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      }
    );
    assert.equal(authorizedResponse.status, 200);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
    if (previousSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = previousSecret;
    }
  }
});

test("router registers list, detail, and manual reassessment endpoints", async () => {
  const app = express();
  app.use(
    "/login-activity",
    createUserActivityRouter({
      authenticateAdmin: (req, res, next) => next(),
      listSuspiciousUsersHandler: (req, res) =>
        res.status(200).json({ endpoint: "list" }),
      getUserAssessmentHandler: (req, res) =>
        res.status(200).json({ endpoint: `detail:${req.params.userId}` }),
      reassessUserHandler: (req, res) =>
        res.status(200).json({ endpoint: `reassess:${req.params.userId}` }),
    })
  );
  const server = http.createServer(app);

  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  try {
    const baseUrl = `http://127.0.0.1:${server.address().port}/login-activity/suspicious-users`;
    const listResponse = await fetch(baseUrl);
    const detailResponse = await fetch(`${baseUrl}/user-123`);
    const reassessResponse = await fetch(
      `${baseUrl}/user-123/reassess`,
      { method: "POST" }
    );

    assert.deepEqual(await listResponse.json(), { endpoint: "list" });
    assert.deepEqual(await detailResponse.json(), {
      endpoint: "detail:user-123",
    });
    assert.deepEqual(await reassessResponse.json(), {
      endpoint: "reassess:user-123",
    });
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }
});

test("assessment API filters and searches and returns detection reasons", async () => {
  const assessment = {
    userId: "user-123",
    userEmail: "person@example.com",
    riskScore: 20,
    riskCategory: "suspicious",
    detectionReasons: [
      {
        code: "repeated_failures",
        description: "Repeated recent failures.",
        points: 20,
      },
    ],
    relatedEventIds: ["event-1"],
    lastEvaluatedAt: NOW,
  };
  let capturedFilter;
  const controller = createSuspiciousUserController({
    AssessmentModel: {
      find: (filter) => {
        capturedFilter = filter;
        return createQuery([assessment]);
      },
      countDocuments: async () => 1,
      findOne: () => createQuery(assessment),
    },
    reassessUser: async () => assessment,
  });
  const listResponse = createResponse();
  await controller.listSuspiciousUsers(
    {
      query: {
        category: "suspicious",
        search: "PERSON@EXAMPLE.COM",
        page: "1",
        limit: "20",
      },
    },
    listResponse
  );

  assert.equal(listResponse.statusCode, 200);
  assert.equal(capturedFilter.riskCategory, "suspicious");
  assert.equal(capturedFilter.$or.length, 2);
  assert.equal(listResponse.payload.data.users[0].riskScore, 20);
  assert.equal(
    listResponse.payload.message,
    "Suspicious users retrieved successfully"
  );
  assert.deepEqual(listResponse.payload.pagination, {
    page: 1,
    limit: 20,
    total: 1,
    totalPages: 1,
  });

  const detailResponse = createResponse();
  await controller.getUserAssessment(
    { params: { userId: "user-123" } },
    detailResponse
  );
  assert.equal(detailResponse.payload.data.detectionReasons[0].code, "repeated_failures");

  const reassessResponse = createResponse();
  await controller.reassessUserHandler(
    { params: { userId: "user-123" } },
    reassessResponse
  );
  assert.equal(reassessResponse.statusCode, 200);
  assert.equal(reassessResponse.payload.data.riskCategory, "suspicious");
});

test("assessment API returns safe errors for database failures", async (t) => {
  t.mock.method(console, "error", () => {});
  const controller = createSuspiciousUserController({
    AssessmentModel: {
      find: () => {
        throw new Error("private assessment database details");
      },
      countDocuments: async () => 0,
    },
    reassessUser: async () => {
      throw new Error("private assessment database details");
    },
  });
  const listResponse = createResponse();
  await controller.listSuspiciousUsers({ query: {} }, listResponse);
  assert.equal(listResponse.statusCode, 500);
  assert.equal(
    JSON.stringify(listResponse.payload).includes(
      "private assessment database details"
    ),
    false
  );

  const reassessResponse = createResponse();
  await controller.reassessUserHandler(
    { params: { userId: "user-123" } },
    reassessResponse
  );
  assert.equal(reassessResponse.statusCode, 500);
  assert.equal(
    JSON.stringify(reassessResponse.payload).includes(
      "private assessment database details"
    ),
    false
  );
});
