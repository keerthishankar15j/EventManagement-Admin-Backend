const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const http = require("node:http");
const test = require("node:test");
const express = require("express");

const LoginActivity = require("../src/Model/LoginActivityModel");
const LoginEventRateLimit = require(
  "../src/Model/LoginEventRateLimitModel"
);
const createSecurityEventController = require(
  "../src/Controller/SecurityEventController"
).createSecurityEventController;
const createSecurityEventRouter = require(
  "../src/Router/SecurityEventRouter"
);
const validateLoginEvent = require(
  "../src/Utils/loginEventValidation"
);
const verifyLoginEventHmac = require(
  "../src/middleware/verifyLoginEventHmac"
);
const {
  createLoginEventRateLimiter,
} = require("../src/middleware/loginEventRateLimit");

const TEST_SECRET = "test-only-login-event-secret-0123456789";
const validEvent = {
  eventId: "550e8400-e29b-41d4-a716-446655440000",
  userId: "user-123",
  userEmail: "person@example.com",
  status: "success",
  ipAddress: "203.0.113.10",
  browser: "Chrome",
  device: "Desktop",
  occurredAt: "2026-12-05T08:00:00.000Z",
};

const createResponse = () => ({
  statusCode: 200,
  headers: {},
  payload: undefined,
  status(statusCode) {
    this.statusCode = statusCode;
    return this;
  },
  set(name, value) {
    this.headers[name.toLowerCase()] = value;
    return this;
  },
  json(payload) {
    this.payload = payload;
    return this;
  },
});

const createSignedRequest = (body, timestamp = String(Math.floor(Date.now() / 1000))) => {
  const rawBody = Buffer.from(JSON.stringify(body));
  const signingPrefix = Buffer.from(
    `POST\n/security/login-events\n${timestamp}\n`,
    "utf8"
  );
  const signature = crypto
    .createHmac("sha256", TEST_SECRET)
    .update(Buffer.concat([signingPrefix, rawBody]))
    .digest("hex");
  const headers = {
    "content-type": "application/json",
    "x-event-timestamp": timestamp,
    "x-event-signature": `v1=${signature}`,
  };

  return {
    method: "POST",
    baseUrl: "/security",
    path: "/login-events",
    is: (contentType) =>
      headers["content-type"].startsWith(contentType),
    body: rawBody,
    get: (name) => headers[name.toLowerCase()],
  };
};

test("HMAC middleware validates the raw body before parsing JSON", async () => {
  process.env.LOGIN_EVENT_HMAC_SECRET = TEST_SECRET;
  const req = createSignedRequest(validEvent);
  const res = createResponse();
  let nextCalled = false;

  verifyLoginEventHmac(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.deepEqual(req.body, validEvent);
});

test("HMAC middleware rejects stale request timestamps", () => {
  process.env.LOGIN_EVENT_HMAC_SECRET = TEST_SECRET;
  const staleTimestamp = String(
    Math.floor(Date.now() / 1000) - 10 * 60
  );
  const req = createSignedRequest(validEvent, staleTimestamp);
  const res = createResponse();
  let nextCalled = false;

  verifyLoginEventHmac(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 401);
});

test("HMAC middleware rejects a body changed after signing", () => {
  process.env.LOGIN_EVENT_HMAC_SECRET = TEST_SECRET;
  const req = createSignedRequest(validEvent);
  req.body = Buffer.from(
    JSON.stringify({
      ...validEvent,
      device: "Mobile",
    })
  );
  const res = createResponse();
  let nextCalled = false;

  verifyLoginEventHmac(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 401);
});

test("event validation accepts unknown failed users and rejects credential fields", () => {
  const failedEvent = {
    ...validEvent,
    userId: null,
    status: "failure",
  };
  const validResult = validateLoginEvent(failedEvent);
  const credentialResult = validateLoginEvent({
    ...validEvent,
    password: "must-not-be-accepted",
  });
  const invalidDateResult = validateLoginEvent({
    ...failedEvent,
    occurredAt: "2026-02-31T08:00:00.000Z",
  });

  assert.equal(validResult.valid, true);
  assert.equal(validResult.event.userId, null);
  assert.equal(validResult.event.loginStatus, "failure");
  assert.equal(credentialResult.valid, false);
  assert.equal(invalidDateResult.valid, false);
});

test("LoginActivity retains snapshot defaults and validates login-event records", async () => {
  const snapshot = new LoginActivity({
    userId: "user-123",
    name: "Example User",
    email: "person@example.com",
  });
  const loginEvent = new LoginActivity({
    recordType: "login_event",
    eventId: validEvent.eventId,
    userId: null,
    email: validEvent.userEmail,
    loginStatus: "failure",
    ipAddress: validEvent.ipAddress,
    browser: validEvent.browser,
    device: validEvent.device,
    occurredAt: new Date(validEvent.occurredAt),
    receivedAt: new Date(),
  });

  assert.equal(snapshot.recordType, "user_snapshot");
  assert.equal(snapshot.status, "Active");
  await assert.doesNotReject(snapshot.validate());
  await assert.doesNotReject(loginEvent.validate());

  const eventIdIndex = LoginActivity.schema
    .indexes()
    .find(([fields]) => fields.eventId === 1);
  assert.equal(eventIdIndex[1].unique, true);
  assert.deepEqual(eventIdIndex[1].partialFilterExpression, {
    recordType: "login_event",
  });

  const ttlIndex = LoginEventRateLimit.schema
    .indexes()
    .find(([fields]) => fields.expiresAt === 1);
  assert.equal(ttlIndex[1].expireAfterSeconds, 0);
});

test("controller stores an event once and conflicts on eventId reuse with changed data", async () => {
  const records = new Map();
  const fakeModel = {
    createIndexes: async () => {},
    create: async (record) => {
      if (records.has(record.eventId)) {
        const error = new Error("duplicate key");
        error.code = 11000;
        throw error;
      }
      records.set(record.eventId, record);
      return { eventId: record.eventId };
    },
    findOne: (filter) => ({
      lean: async () => records.get(filter.eventId) || null,
    }),
  };
  const { createLoginEvent } = createSecurityEventController({
    LoginActivityModel: fakeModel,
    assessRisk: async () => ({
      riskScore: 20,
      riskLevel: "low",
      suspicious: false,
      riskReasons: [],
    }),
    now: () => new Date("2026-12-05T08:01:00.000Z"),
  });
  const firstResponse = createResponse();
  const duplicateResponse = createResponse();
  const conflictResponse = createResponse();

  await createLoginEvent({ body: validEvent }, firstResponse);
  await createLoginEvent({ body: validEvent }, duplicateResponse);
  await createLoginEvent(
    {
      body: {
        ...validEvent,
        browser: "Firefox",
      },
    },
    conflictResponse
  );

  assert.equal(firstResponse.statusCode, 201);
  assert.equal(duplicateResponse.statusCode, 200);
  assert.equal(duplicateResponse.payload.duplicate, true);
  assert.equal(conflictResponse.statusCode, 409);
  assert.equal(records.size, 1);
});

test("controller deduplicates failed events without a known email", async () => {
  const records = new Map();
  const fakeModel = {
    createIndexes: async () => {},
    create: async (record) => {
      records.set(record.eventId, record);
      return { eventId: record.eventId };
    },
    findOne: (filter) => ({
      lean: async () => records.get(filter.eventId) || null,
    }),
  };
  const { createLoginEvent } = createSecurityEventController({
    LoginActivityModel: fakeModel,
    assessRisk: async () => ({
      riskScore: 0,
      riskLevel: "low",
      suspicious: false,
      riskReasons: [],
    }),
  });
  const failedEvent = {
    ...validEvent,
    eventId: "anonymous-login-failure",
    userId: null,
    userEmail: null,
    status: "failure",
  };
  const firstResponse = createResponse();
  const duplicateResponse = createResponse();

  await createLoginEvent({ body: failedEvent }, firstResponse);
  await createLoginEvent({ body: failedEvent }, duplicateResponse);

  assert.equal(firstResponse.statusCode, 201);
  assert.equal(duplicateResponse.statusCode, 200);
  assert.equal(duplicateResponse.payload.duplicate, true);
  assert.equal(records.size, 1);
});

test("shared rate limiter rejects events after its fixed-window limit", async () => {
  let count = 0;
  const fakeModel = {
    createIndexes: async () => {},
    findOneAndUpdate: (filter, update, options) => ({
      lean: async () => {
        if (count >= filter.count.$lt) {
          if (options.upsert) {
            const error = new Error("duplicate key");
            error.code = 11000;
            throw error;
          }
          return null;
        }
        count += update.$inc.count;
        return { count };
      },
    }),
  };
  const rateLimiter = createLoginEventRateLimiter(
    fakeModel,
    () => 120_000
  );
  let allowed = 0;

  for (let index = 0; index < 120; index += 1) {
    const res = createResponse();
    await rateLimiter({}, res, () => {
      allowed += 1;
    });
  }

  const limitedResponse = createResponse();
  await rateLimiter({}, limitedResponse, () => {
    allowed += 1;
  });

  assert.equal(allowed, 120);
  assert.equal(limitedResponse.statusCode, 429);
  assert.equal(limitedResponse.headers["retry-after"], "60");
});

test("security router receives bounded raw JSON before normal JSON parsing", async () => {
  const app = express();
  let databaseConnected = false;

  app.use(
    "/security/login-events",
    express.raw({
      type: "application/json",
      limit: "16kb",
    })
  );
  app.use(express.json());
  app.use(
    "/security",
    createSecurityEventRouter({
      connectDB: async () => {
        databaseConnected = true;
      },
      verifySignature: (req, res, next) => {
        assert.equal(Buffer.isBuffer(req.body), true);
        req.body = JSON.parse(req.body.toString("utf8"));
        return next();
      },
      rateLimiter: (req, res, next) => next(),
      createEventHandler: (req, res) =>
        res.status(201).json({ eventId: req.body.eventId }),
    })
  );

  const server = http.createServer(app);
  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  try {
    const { port } = server.address();
    const response = await fetch(
      `http://127.0.0.1:${port}/security/login-events`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(validEvent),
      }
    );

    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), {
      eventId: validEvent.eventId,
    });
    assert.equal(databaseConnected, true);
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
