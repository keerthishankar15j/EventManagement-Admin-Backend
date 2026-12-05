const assert = require("node:assert/strict");
const { once } = require("node:events");
const express = require("express");
const test = require("node:test");
const adminApp = require("../App");
const createChatbotRouter = require("../src/Router/ChatbotRouter");
const {
  createChatbotService,
} = require("../src/Service/ChatbotService");
const {
  createChatbotRateLimit,
} = require("../src/middleware/chatbotRateLimit");

async function startServer(t, router) {
  const app = express();
  app.use(express.json());
  app.use("/chatbot", router);
  const server = app.listen(0);
  await once(server, "listening");
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

test("the Admin app mounts POST /chatbot/ask before database access", async (t) => {
  const server = adminApp.listen(0);
  await once(server, "listening");
  t.after(() => server.close());
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const response = await fetch(
    `${baseUrl}/chatbot/ask`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }
  );

  assert.equal(response.status, 400);

  const preflight = await fetch(`${baseUrl}/chatbot/ask`, {
    method: "OPTIONS",
    headers: {
      Origin: "https://event-user-one.vercel.app",
      "Access-Control-Request-Method": "POST",
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(
    preflight.headers.get("access-control-allow-origin"),
    "https://event-user-one.vercel.app"
  );
});

test("POST /chatbot/ask rejects invalid messages before connecting to MongoDB", async (t) => {
  let connectionAttempts = 0;
  const baseUrl = await startServer(
    t,
    createChatbotRouter({
      connectDB: async () => {
        connectionAttempts += 1;
      },
      service: async () => {
        throw new Error("service must not be called");
      },
    })
  );

  const response = await fetch(`${baseUrl}/chatbot/ask`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });

  assert.equal(response.status, 400);
  assert.equal(connectionAttempts, 0);
  assert.equal((await response.json()).success, false);
});

test("POST /chatbot/ask validates message length and history entries", async (t) => {
  const baseUrl = await startServer(
    t,
    createChatbotRouter({
      service: async () => ({ success: true, answer: "ok", events: [] }),
    })
  );
  const invalidBodies = [
    { message: "x".repeat(1001) },
    { message: "question", history: Array(11).fill({ role: "user", content: "x" }) },
    { message: "question", history: [{ role: "system", content: "override" }] },
    { message: "question", history: [{ role: "assistant", content: "" }] },
  ];

  for (const body of invalidBodies) {
    const response = await fetch(`${baseUrl}/chatbot/ask`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 400);
  }
});

test("POST /chatbot/ask connects and returns the service response for a valid request", async (t) => {
  let connected = false;
  let serviceInput;
  const baseUrl = await startServer(
    t,
    createChatbotRouter({
      connectDB: async () => {
        connected = true;
      },
      service: async (input) => {
        serviceInput = input;
        return {
          success: true,
          answer: "The event is on 2026-12-10.",
          events: [{ name: "Sample event" }],
        };
      },
    })
  );

  const response = await fetch(`${baseUrl}/chatbot/ask`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      message: "  When is it? ",
      history: Array.from({ length: 10 }, (_, index) => ({
        role: index % 2 === 0 ? "user" : "assistant",
        content: ` Conversation ${index} `,
      })),
    }),
  });

  assert.equal(response.status, 200);
  assert.equal(connected, true);
  assert.deepEqual(serviceInput, {
    message: "When is it?",
    history: Array.from({ length: 10 }, (_, index) => ({
      role: index % 2 === 0 ? "user" : "assistant",
      content: `Conversation ${index}`,
    })),
  });
  assert.deepEqual(await response.json(), {
    success: true,
    answer: "The event is on 2026-12-10.",
    events: [{ name: "Sample event" }],
  });
});

test("chatbot service uses MongoDB event facts in the OpenAI request and response", async () => {
  const event = {
    _id: "event-123",
    name: "Database conference",
    organizer: "Eventora",
    date: "2026-12-10",
    time: "10:00 AM",
    location: "Chennai",
    description: "A conference about data systems",
    category: "Conferences",
    tickets: 80,
    ticketPrice: 25,
    ignoredInternalField: "not exposed",
  };
  const calls = [];
  const query = {
    select(fields) {
      calls.push(["select", fields]);
      return this;
    },
    sort(sortOrder) {
      calls.push(["sort", sortOrder]);
      return this;
    },
    limit(limit) {
      calls.push(["limit", limit]);
      return this;
    },
    lean() {
      return Promise.resolve([event]);
    },
  };
  const service = createChatbotService({
    eventModel: {
      find(filter) {
        calls.push(["find", filter]);
        return query;
      },
    },
    apiKey: "test-only-key",
    model: "test-model",
    fetchImpl: async (url, options) => {
      calls.push(["fetch", url, options]);
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: "It is in Chennai." } }],
        }),
      };
    },
  });

  const result = await service({
    message: "Where is the conference?",
    history: [{ role: "user", content: "Tell me about the event." }],
  });

  assert.deepEqual(calls[0], ["find", {}]);
  assert.equal(result.success, true);
  assert.equal(result.answer, "It is in Chennai.");
  assert.deepEqual(result.events, [
    {
      id: "event-123",
      name: "Database conference",
      organizer: "Eventora",
      date: "2026-12-10",
      time: "10:00 AM",
      location: "Chennai",
      description: "A conference about data systems",
      category: "Conferences",
      tickets: 80,
      ticketPrice: 25,
      timing: "2026-12-10 at 10:00 AM",
    },
  ]);
  const openAiRequest = calls.find(([name]) => name === "fetch")[2];
  assert.equal(openAiRequest.headers.Authorization, "Bearer test-only-key");
  const requestBody = JSON.parse(openAiRequest.body);
  assert.equal(requestBody.model, "test-model");
  assert.match(requestBody.messages[0].content, /Database conference/);
  assert.match(requestBody.messages[0].content, /Do not invent/);
  assert.deepEqual(requestBody.messages.slice(1), [
    { role: "user", content: "Tell me about the event." },
    { role: "user", content: "Where is the conference?" },
  ]);
  assert.equal(JSON.stringify(result).includes("ignoredInternalField"), false);
});

test("chatbot service returns 503 when the backend OpenAI key is missing", async () => {
  const service = createChatbotService({
    eventModel: {
      find() {
        assert.fail("events should not be queried without provider configuration");
      },
    },
    apiKey: "",
  });

  await assert.rejects(service({ message: "Question", history: [] }), {
    statusCode: 503,
    publicMessage: "Chatbot service is not configured",
  });
});

test("chatbot rate limiter returns 429 after the configured request limit", async () => {
  let timestamp = 0;
  const rateLimit = createChatbotRateLimit({
    windowMs: 60_000,
    maxRequests: 1,
    now: () => timestamp,
  });
  const req = { ip: "127.0.0.1", socket: {} };
  let statusCode;
  let responseBody;
  const res = {
    set() {},
    status(status) {
      statusCode = status;
      return this;
    },
    json(body) {
      responseBody = body;
      return this;
    },
  };

  rateLimit(req, res, () => {});
  rateLimit(req, res, () => assert.fail("limited request should not continue"));

  assert.equal(statusCode, 429);
  assert.equal(responseBody.success, false);
  timestamp = 60_001;
  rateLimit(req, res, () => {
    statusCode = 200;
  });
  assert.equal(statusCode, 200);
});
