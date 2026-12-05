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
  loginStatus: "success",
  loginMethod: "password",
  timestamp: "2026-12-05T08:00:00.000Z",
  ipAddress: "203.0.113.10",
  userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0",
  browser: "Chrome",
  device: "Desktop",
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

const withHmacSecret = (secret, callback) => {
  const previous = process.env.LOGIN_EVENT_HMAC_SECRET;
  if (secret === undefined) {
    delete process.env.LOGIN_EVENT_HMAC_SECRET;
  } else {
    process.env.LOGIN_EVENT_HMAC_SECRET = secret;
  }

  try {
    return callback();
  } finally {
    if (previous === undefined) {
      delete process.env.LOGIN_EVENT_HMAC_SECRET;
    } else {
      process.env.LOGIN_EVENT_HMAC_SECRET = previous;
    }
  }
};

const postJsonLocally = async (app, path, body) => {
  const server = http.createServer(app);
  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  try {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}${path}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      }
    );
    return {
      status: response.status,
      body: await response.json(),
    };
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
};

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

const createSecurityTestApp = ({
  connectDB,
  createEventHandler,
}) => {
  const app = express();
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
      connectDB,
      verifySignature: (req, res, next) => {
        assert.equal(Buffer.isBuffer(req.body), true);
        req.body = JSON.parse(req.body.toString("utf8"));
        return next();
      },
      rateLimiter: (req, res, next) => next(),
      createEventHandler,
    })
  );
  return app;
};

test("HMAC middleware validates the raw body before parsing JSON", () => {
  withHmacSecret(TEST_SECRET, () => {
    const req = createSignedRequest(validEvent);
    const res = createResponse();
    let nextCalled = false;

    verifyLoginEventHmac(req, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, true);
    assert.deepEqual(req.body, validEvent);
  });
});

test("HMAC middleware rejects stale request timestamps", () => {
  withHmacSecret(TEST_SECRET, () => {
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
});

test("HMAC middleware rejects a body changed after signing", () => {
  withHmacSecret(TEST_SECRET, () => {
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
});

test("HMAC middleware rejects missing and invalid signatures", () => {
  withHmacSecret(TEST_SECRET, () => {
    for (const signature of ["", `v1=${"f".repeat(64)}`]) {
      const req = createSignedRequest(validEvent);
      const originalGet = req.get;
      req.get = (name) =>
        name.toLowerCase() === "x-event-signature"
          ? signature
          : originalGet(name);
      const res = createResponse();

      verifyLoginEventHmac(req, res, () => {
        assert.fail("Invalid signature must not reach next().");
      });

      assert.equal(res.statusCode, 401);
    }
  });
});

test("HMAC middleware rejects requests when the secret is not configured", () => {
  withHmacSecret(undefined, () => {
    const req = createSignedRequest(validEvent);
    const res = createResponse();

    verifyLoginEventHmac(req, res, () => {
      assert.fail("Missing secret must not reach next().");
    });

    assert.equal(res.statusCode, 503);
  });
});

test("current payload validation accepts password and Google success/failure", () => {
  const cases = [
    { loginMethod: "password", loginStatus: "success" },
    { loginMethod: "password", loginStatus: "failure" },
    { loginMethod: "google", loginStatus: "success" },
    { loginMethod: "google", loginStatus: "failure" },
  ];

  for (const [index, loginCase] of cases.entries()) {
    const isFailure = loginCase.loginStatus === "failure";
    const result = validateLoginEvent({
      ...validEvent,
      eventId: `login-case-${index}`,
      ...loginCase,
      userId: isFailure ? null : "user-123",
      userEmail: isFailure ? null : "person@example.com",
    });

    assert.equal(result.valid, true);
    assert.equal(result.event.loginMethod, loginCase.loginMethod);
    assert.equal(result.event.loginStatus, loginCase.loginStatus);
  }
});

test("payload validation rejects legacy fields, extra fields, and missing metadata", () => {
  const {
    loginStatus,
    loginMethod,
    timestamp,
    userAgent,
    ...commonFields
  } = validEvent;
  const legacyEvent = {
    ...commonFields,
    status: loginStatus,
    occurredAt: timestamp,
  };
  const extraFieldEvent = {
    ...validEvent,
    credential: "must-not-be-accepted",
  };
  const missingMetadataEvent = {
    ...validEvent,
  };
  delete missingMetadataEvent.userAgent;

  assert.equal(validateLoginEvent(legacyEvent).valid, false);
  assert.equal(validateLoginEvent(extraFieldEvent).valid, false);
  assert.equal(validateLoginEvent(missingMetadataEvent).valid, false);
  assert.equal(
    validateLoginEvent({
      ...validEvent,
      timestamp: "2026-02-31T08:00:00.000Z",
    }).valid,
    false
  );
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
    email: null,
    userEmail: null,
    loginStatus: "failure",
    loginMethod: "password",
    ipAddress: validEvent.ipAddress,
    userAgent: validEvent.userAgent,
    browser: validEvent.browser,
    device: validEvent.device,
    timestamp: new Date(validEvent.timestamp),
    occurredAt: new Date(validEvent.timestamp),
    receivedAt: new Date(),
  });

  assert.equal(snapshot.recordType, "user_snapshot");
  assert.equal(snapshot.status, "Active");
  await assert.doesNotReject(snapshot.validate());
  await assert.doesNotReject(loginEvent.validate());
  assert.equal(loginEvent.riskScore, undefined);
  assert.equal(loginEvent.riskLevel, undefined);
  assert.equal(loginEvent.suspicious, undefined);
  assert.equal(loginEvent.riskReasons, undefined);
  assert.equal(loginEvent.aiAnalysis, undefined);
  assert.equal(loginEvent.reviewedStatus, undefined);

  const invalidSnapshot = new LoginActivity({
    recordType: "user_snapshot",
    userId: "user-123",
    name: "Example User",
  });
  await assert.rejects(invalidSnapshot.validate());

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
    now: () => new Date("2026-12-05T08:01:00.000Z"),
    scheduleReassessment: () => {},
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
  assert.equal(records.get(validEvent.eventId).riskScore, undefined);
  assert.equal(records.get(validEvent.eventId).aiAnalysis, undefined);
});

test("controller handles concurrent same-content inserts as one event", async () => {
  const records = new Map();
  let initialLookups = 0;
  let releaseInitialLookups;
  const bothInitialLookups = new Promise((resolve) => {
    releaseInitialLookups = resolve;
  });
  const fakeModel = {
    createIndexes: async () => {},
    create: async (record) => {
      if (records.has(record.eventId)) {
        const error = new Error("duplicate key");
        error.code = 11000;
        throw error;
      }
      records.set(record.eventId, record);
      return { _id: record.eventId, eventId: record.eventId };
    },
    findOne: (filter) => ({
      lean: async () => {
        if (initialLookups < 2) {
          initialLookups += 1;
          if (initialLookups === 2) {
            releaseInitialLookups();
          }
          await bothInitialLookups;
        }
        return records.get(filter.eventId) || null;
      },
    }),
  };
  const { createLoginEvent } = createSecurityEventController({
    LoginActivityModel: fakeModel,
    scheduleReassessment: () => {},
  });
  const firstResponse = createResponse();
  const concurrentResponse = createResponse();

  await Promise.all([
    createLoginEvent({ body: validEvent }, firstResponse),
    createLoginEvent({ body: validEvent }, concurrentResponse),
  ]);

  assert.deepEqual(
    [firstResponse.statusCode, concurrentResponse.statusCode].sort(),
    [200, 201]
  );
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
    scheduleReassessment: () => {},
  });
  const failedEvent = {
    ...validEvent,
    eventId: "anonymous-login-failure",
    userId: null,
    userEmail: null,
    loginStatus: "failure",
  };
  const firstResponse = createResponse();
  const duplicateResponse = createResponse();

  await createLoginEvent({ body: failedEvent }, firstResponse);
  await createLoginEvent({ body: failedEvent }, duplicateResponse);

  assert.equal(firstResponse.statusCode, 201);
  assert.equal(duplicateResponse.statusCode, 200);
  assert.equal(duplicateResponse.payload.duplicate, true);
  assert.equal(records.get(failedEvent.eventId).loginStatus, "failure");
  assert.equal(records.size, 1);
});

test("controller returns a safe error when event storage fails", async (t) => {
  t.mock.method(console, "error", () => {});
  const fakeModel = {
    createIndexes: async () => {},
    create: async () => {
      throw new Error("private database detail");
    },
    findOne: () => ({
      lean: async () => null,
    }),
  };
  const { createLoginEvent } = createSecurityEventController({
    LoginActivityModel: fakeModel,
    scheduleReassessment: () => {},
  });
  const res = createResponse();

  await createLoginEvent({ body: validEvent }, res);

  assert.equal(res.statusCode, 500);
  assert.equal(res.payload.message, "Unable to store the login event.");
  assert.equal(
    JSON.stringify(res.payload).includes("private database detail"),
    false
  );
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
  let databaseConnected = false;
  const app = createSecurityTestApp({
    connectDB: async () => {
      databaseConnected = true;
    },
    createEventHandler: (req, res) =>
      res.status(201).json({ eventId: req.loginEvent.eventId }),
  });
  const response = await postJsonLocally(
    app,
    "/security/login-events",
    validEvent
  );

  assert.equal(response.status, 201);
  assert.deepEqual(response.body, {
    eventId: validEvent.eventId,
  });
  assert.equal(databaseConnected, true);
});

test("security router returns a safe 503 when database connection fails", async () => {
  const app = createSecurityTestApp({
    connectDB: async () => {
      throw new Error("private connection details");
    },
    createEventHandler: (req, res) =>
      res.status(201).json({ eventId: req.loginEvent.eventId }),
  });
  const response = await postJsonLocally(
    app,
    "/security/login-events",
    validEvent
  );

  assert.equal(response.status, 503);
  assert.equal(
    response.body.message,
    "Login event storage is temporarily unavailable."
  );
  assert.equal(
    JSON.stringify(response.body).includes("private connection details"),
    false
  );
});

test("security router returns a safe 500 for unexpected handler errors", async (t) => {
  t.mock.method(console, "error", () => {});
  const app = createSecurityTestApp({
    connectDB: async () => {},
    createEventHandler: (req, res, next) =>
      next(new Error("private handler details")),
  });
  const response = await postJsonLocally(
    app,
    "/security/login-events",
    validEvent
  );

  assert.equal(response.status, 500);
  assert.equal(
    response.body.message,
    "Unable to process the login event."
  );
  assert.equal(
    JSON.stringify(response.body).includes("private handler details"),
    false
  );
});
