const assert = require("node:assert/strict");
const test = require("node:test");

const LoginActivity = require("../src/Model/LoginActivityModel");
const createSecurityEventController = require(
  "../src/Controller/SecurityEventController"
).createSecurityEventController;
const validateLoginEvent = require(
  "../src/Utils/loginEventValidation"
);
const createGeminiAnalysisService = require(
  "../src/Service/GeminiAnalysisService"
).createGeminiAnalysisService;
const createLoginRiskService = require(
  "../src/Service/LoginRiskService"
).createLoginRiskService;

const event = {
  eventId: "test-event-002",
  userId: "user-123",
  userEmail: "person@example.com",
  loginStatus: "success",
  loginMethod: "password",
  timestamp: "2026-12-05T08:00:00.000Z",
  ipAddress: "203.0.113.10",
  userAgent: "Example test client",
  device: "Desktop",
  browser: "Chrome",
};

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

const createHistoryModel = (history) => ({
  find: () => ({
    sort() {
      return this;
    },
    limit() {
      return this;
    },
    lean: async () => history,
  }),
});

test("event validation accepts password and Google login events", () => {
  const passwordEvent = validateLoginEvent(event);
  const googleEvent = validateLoginEvent({
    ...event,
    loginMethod: "google",
  });

  assert.equal(passwordEvent.valid, true);
  assert.equal(passwordEvent.event.loginMethod, "password");
  assert.equal(googleEvent.valid, true);
  assert.equal(googleEvent.event.loginMethod, "google");
});

test("failed events may omit an unknown email, while successful events may not", () => {
  const anonymousFailure = validateLoginEvent({
    ...event,
    userId: null,
    userEmail: null,
    loginStatus: "failure",
    loginMethod: "google",
  });
  const anonymousSuccess = validateLoginEvent({
    ...event,
    userEmail: null,
  });

  assert.equal(anonymousFailure.valid, true);
  assert.equal(anonymousFailure.event.userEmail, null);
  assert.equal(anonymousSuccess.valid, false);
});

test("event validation rejects secrets and unsupported request fields", () => {
  const result = validateLoginEvent({
    ...event,
    refreshToken: "must-not-be-accepted",
  });

  assert.equal(result.valid, false);
  assert.match(result.message, /unsupported fields/);
});

test("new IP and device alone remain low risk", async () => {
  const service = createLoginRiskService({
    LoginActivityModel: createHistoryModel([]),
    env: {},
    now: () => new Date(event.timestamp),
  });

  const risk = await service({
    ...event,
    timestamp: new Date(event.timestamp),
  });

  assert.equal(risk.riskScore, 20);
  assert.equal(risk.riskLevel, "low");
  assert.equal(risk.suspicious, false);
});

test("risk analysis handles failed events with no known user identity", async () => {
  const service = createLoginRiskService({
    LoginActivityModel: createHistoryModel([]),
    env: {},
    now: () => new Date(event.timestamp),
  });

  const risk = await service({
    ...event,
    userId: null,
    userEmail: null,
    loginStatus: "failure",
    timestamp: new Date(event.timestamp),
  });

  assert.equal(risk.riskScore, 20);
  assert.equal(risk.riskLevel, "low");
});

test("multiple failures followed by a success produce high risk", async () => {
  const now = new Date(event.timestamp);
  const history = Array.from({ length: 3 }, (_, index) => ({
    recordType: "login_event",
    userId: "user-123",
    email: "person@example.com",
    loginStatus: "failure",
    ipAddress: `198.51.100.${index + 1}`,
    device: "Old device",
    timestamp: new Date(now.getTime() - (index + 1) * 60_000),
  }));
  const service = createLoginRiskService({
    LoginActivityModel: createHistoryModel(history),
    env: {},
    now: () => now,
  });

  const risk = await service({
    ...event,
    timestamp: now,
    loginStatus: "success",
    ipAddress: "203.0.113.10",
    device: "New device",
  });

  assert.equal(risk.riskScore, 95);
  assert.equal(risk.riskLevel, "high");
  assert.equal(risk.suspicious, true);
  assert.ok(risk.riskReasons.some((reason) => /failed attempts/.test(reason)));
  assert.ok(risk.riskReasons.some((reason) => /successful login/.test(reason)));
});

test("Gemini provider failure returns a safe fallback", async () => {
  const service = createGeminiAnalysisService({
    env: {
      GEMINI_API_KEY: "test-only-key",
    },
    clientFactory: () => ({
      models: {
        generateContent: async () => {
          throw new Error("simulated provider outage");
        },
      },
    }),
  });

  const analysis = await service(
    {
      ...event,
      timestamp: new Date(event.timestamp),
    },
    {
      riskScore: 80,
      riskLevel: "high",
      riskReasons: ["Repeated failed login attempts."],
    }
  );

  assert.equal(analysis.status, "unavailable");
  assert.deepEqual(analysis.riskFactors, []);
});

test("Gemini failure does not prevent event persistence or rule score storage", async () => {
  let storedRecord;
  let storedAnalysis;
  const fakeModel = {
    createIndexes: async () => {},
    findOne: () => ({
      lean: async () => null,
    }),
    create: async (record) => {
      storedRecord = record;
      return {
        ...record,
        _id: "stored-event-id",
      };
    },
    updateOne: async (filter, update) => {
      storedAnalysis = update.$set.aiAnalysis;
    },
  };
  const controller = createSecurityEventController({
    LoginActivityModel: fakeModel,
    assessRisk: async () => ({
      riskScore: 80,
      riskLevel: "high",
      suspicious: true,
      riskReasons: ["Repeated failed login attempts."],
    }),
    analyzeEvent: async () => ({
      status: "unavailable",
      explanation: null,
      riskFactors: [],
      recommendedAction: null,
      securitySuggestions: [],
    }),
    scheduleReassessment: () => {},
  });
  const res = createResponse();

  await controller.createLoginEvent({ body: event }, res);

  assert.equal(res.statusCode, 201);
  assert.equal(storedRecord.riskScore, 80);
  assert.equal(storedRecord.suspicious, true);
  assert.equal(storedAnalysis.status, "unavailable");
  assert.equal(res.payload.riskLevel, "high");
});

test("LoginActivity snapshot defaults remain unchanged", async () => {
  const snapshot = new LoginActivity({
    userId: "user-123",
    name: "Example User",
    email: "person@example.com",
  });

  assert.equal(snapshot.recordType, "user_snapshot");
  assert.equal(snapshot.status, "Active");
  assert.equal(snapshot.riskScore, undefined);
  assert.equal(snapshot.loginMethod, undefined);
  assert.equal(snapshot.aiAnalysis, undefined);
  await assert.doesNotReject(snapshot.validate());
});

test("LoginActivity accepts anonymous failure events without changing snapshot requirements", async () => {
  const anonymousFailure = new LoginActivity({
    recordType: "login_event",
    eventId: "anonymous-google-failure",
    userId: null,
    email: null,
    userEmail: null,
    loginStatus: "failure",
    loginMethod: "google",
    ipAddress: "203.0.113.10",
    userAgent: "Example test client",
    browser: "Chrome",
    device: "Desktop",
    timestamp: new Date(event.timestamp),
    occurredAt: new Date(event.timestamp),
    receivedAt: new Date(event.timestamp),
  });
  const invalidSnapshot = new LoginActivity({
    recordType: "user_snapshot",
    userId: "user-123",
    name: "Example User",
  });

  await assert.doesNotReject(anonymousFailure.validate());
  await assert.rejects(invalidSnapshot.validate());
});
