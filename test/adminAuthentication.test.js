const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const http = require("node:http");
const jwt = require("jsonwebtoken");
const test = require("node:test");
const express = require("express");

const createSecurityEventRouter = require(
  "../src/Router/SecurityEventRouter"
);
const createUserActivityRouter = require(
  "../src/Router/UserActivityRouter"
).createUserActivityRouter;

const TEST_JWT_SECRET = "test-only-admin-jwt-secret-0123456789";
const TEST_HMAC_SECRET = "test-only-login-event-hmac-secret-0123456789";
const validEvent = {
  eventId: "test-event-001",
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

const createAdminToken = (options = {}) =>
  jwt.sign(
    {
      id: "admin-123",
      email: "admin@example.com",
      role: "admin",
    },
    TEST_JWT_SECRET,
    options
  );

const createSignedHeaders = (
  body,
  {
    hmacSecret = TEST_HMAC_SECRET,
    timestamp = String(Math.floor(Date.now() / 1000)),
  } = {}
) => {
  const rawBody = JSON.stringify(body);
  const signingInput =
    `POST\n/security/login-events\n${timestamp}\n${rawBody}`;
  const signature = crypto
    .createHmac("sha256", hmacSecret)
    .update(signingInput)
    .digest("hex");

  return {
    "Content-Type": "application/json",
    "X-Event-Timestamp": timestamp,
    "X-Event-Signature": `v1=${signature}`,
  };
};

const withServer = async (app, run) => {
  const server = http.createServer(app);
  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  try {
    return await run(`http://127.0.0.1:${server.address().port}`);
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

const withSecrets = async (run) => {
  const previousJwtSecret = process.env.JWT_SECRET;
  const previousHmacSecret = process.env.LOGIN_EVENT_HMAC_SECRET;
  process.env.JWT_SECRET = TEST_JWT_SECRET;
  process.env.LOGIN_EVENT_HMAC_SECRET = TEST_HMAC_SECRET;

  try {
    await run();
  } finally {
    if (previousJwtSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = previousJwtSecret;
    }

    if (previousHmacSecret === undefined) {
      delete process.env.LOGIN_EVENT_HMAC_SECRET;
    } else {
      process.env.LOGIN_EVENT_HMAC_SECRET = previousHmacSecret;
    }
  }
};

const createPostApp = () => {
  const app = express();
  app.use(
    "/security/login-events",
    express.raw({
      type: "application/json",
      limit: "16kb",
      inflate: false,
    })
  );
  app.use(express.json());
  app.use(
    "/security",
    createSecurityEventRouter({
      connectDB: async () => {},
      rateLimiter: (req, res, next) => next(),
      createEventHandler: (req, res) =>
        res.status(200).json({
          success: true,
          duplicate: true,
        }),
    })
  );
  return app;
};

const createPersistentPostApp = () => {
  const records = new Map();
  const fakeModel = {
    createIndexes: async () => {},
    findOne: (filter) => ({
      lean: async () => records.get(filter.eventId) || null,
    }),
    create: async (record) => {
      if (records.has(record.eventId)) {
        const error = new Error("duplicate key");
        error.code = 11000;
        throw error;
      }
      records.set(record.eventId, record);
      return {
        ...record,
        _id: `stored-${record.eventId}`,
      };
    },
  };
  const { createLoginEvent } = require(
    "../src/Controller/SecurityEventController"
  ).createSecurityEventController({
    LoginActivityModel: fakeModel,
    assessRisk: async () => ({
      riskScore: 0,
      riskLevel: "low",
      suspicious: false,
      riskReasons: [],
    }),
    scheduleReassessment: () => {},
  });
  const app = express();
  app.use(
    "/security/login-events",
    express.raw({
      type: "application/json",
      limit: "16kb",
      inflate: false,
    })
  );
  app.use(express.json());
  app.use(
    "/security",
    createSecurityEventRouter({
      connectDB: async () => {},
      rateLimiter: (req, res, next) => next(),
      createEventHandler: createLoginEvent,
    })
  );
  return { app, records };
};

test("POST accepts a valid HMAC without Admin JWT authentication", async () => {
  await withSecrets(async () => {
    await withServer(createPostApp(), async (baseUrl) => {
      const response = await fetch(
        `${baseUrl}/security/login-events`,
        {
          method: "POST",
          headers: createSignedHeaders(validEvent),
          body: JSON.stringify(validEvent),
        }
      );

      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), {
        success: true,
        duplicate: true,
      });
    });
  });
});

test("POST treats an identical signed replay as a duplicate and rejects eventId reuse with changed data", async () => {
  await withSecrets(async () => {
    const { app, records } = createPersistentPostApp();
    await withServer(app, async (baseUrl) => {
      const url = `${baseUrl}/security/login-events`;
      const originalBody = JSON.stringify(validEvent);
      const originalHeaders = createSignedHeaders(validEvent);
      const firstResponse = await fetch(url, {
        method: "POST",
        headers: originalHeaders,
        body: originalBody,
      });
      assert.equal(firstResponse.status, 201);

      const replayResponse = await fetch(url, {
        method: "POST",
        headers: originalHeaders,
        body: originalBody,
      });
      assert.equal(replayResponse.status, 200);
      assert.equal((await replayResponse.json()).duplicate, true);

      const changedEvent = {
        ...validEvent,
        browser: "Firefox",
      };
      const changedResponse = await fetch(url, {
        method: "POST",
        headers: createSignedHeaders(changedEvent),
        body: JSON.stringify(changedEvent),
      });
      assert.equal(changedResponse.status, 409);
      assert.equal(records.size, 1);
    });
  });
});

test("POST rejects an invalid HMAC signature", async () => {
  await withSecrets(async () => {
    await withServer(createPostApp(), async (baseUrl) => {
      const response = await fetch(
        `${baseUrl}/security/login-events`,
        {
          method: "POST",
          headers: createSignedHeaders(validEvent, {
            hmacSecret: "different-test-secret-0123456789",
          }),
          body: JSON.stringify(validEvent),
        }
      );

      assert.equal(response.status, 401);
      assert.equal(
        (await response.json()).message,
        "Event request signature is invalid."
      );
    });
  });
});

test("GET events accepts valid Admin JWT and rejects missing, invalid, and expired JWTs", async () => {
  await withSecrets(async () => {
    const app = express();
    app.use(
      "/login-activity",
      createUserActivityRouter({
        getLoginEventsHandler: (req, res) =>
          res.status(200).json({
            success: true,
            data: {
              events: [],
              total: 0,
              page: 1,
              limit: 50,
            },
          }),
      })
    );

    await withServer(app, async (baseUrl) => {
      const url = `${baseUrl}/login-activity/events?page=1&limit=50`;
      const validResponse = await fetch(url, {
        headers: {
          Authorization: `Bearer ${createAdminToken()}`,
        },
      });
      assert.equal(validResponse.status, 200);

      const missingResponse = await fetch(url);
      assert.equal(missingResponse.status, 401);

      const invalidResponse = await fetch(url, {
        headers: {
          Authorization: "Bearer invalid-token",
        },
      });
      assert.equal(invalidResponse.status, 401);

      const expiredResponse = await fetch(url, {
        headers: {
          Authorization: `Bearer ${createAdminToken({
            expiresIn: -1,
          })}`,
        },
      });
      assert.equal(expiredResponse.status, 401);
    });
  });
});
