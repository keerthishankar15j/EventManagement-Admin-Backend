const EventModel = require("../Model/EventModel");
const { formatEventTiming } = require("../Utils/eventTiming");

const EVENT_FIELDS = [
  "name",
  "organizer",
  "date",
  "time",
  "location",
  "description",
  "category",
  "tickets",
  "ticketPrice",
];
const MAX_EVENTS = 100;
const OPENAI_ENDPOINT = "https://api.openai.com/v1/chat/completions";
const OPENAI_TIMEOUT_MS = 20_000;

class ChatbotServiceError extends Error {
  constructor(statusCode, publicMessage, providerDiagnostic) {
    super(publicMessage);
    this.name = "ChatbotServiceError";
    this.statusCode = statusCode;
    this.publicMessage = publicMessage;
    this.providerDiagnostic = providerDiagnostic;
  }
}

function sanitizeProviderCode(value, apiKey) {
  if (typeof value !== "string") {
    return "unknown";
  }

  if (
    (typeof apiKey === "string" && apiKey.length > 0 && value.includes(apiKey)) ||
    /\b(?:sk|rk|pk|sess|proj)-[A-Za-z0-9_-]{8,}\b/i.test(value)
  ) {
    return "redacted";
  }

  const safeCode = value.replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 80);
  return safeCode || "unknown";
}

function sanitizeProviderMessage(value, { apiKey, requestMessages }) {
  if (typeof value !== "string" || !value.trim()) {
    return "Provider returned a non-JSON error response";
  }

  let message = value;
  const requestContent = requestMessages
    .map(({ content }) => content)
    .filter((content) => typeof content === "string" && content.length > 0);

  for (const content of requestContent) {
    message = message.split(content).join("[request content redacted]");
  }

  if (typeof apiKey === "string" && apiKey.length > 0) {
    message = message.split(apiKey).join("[credential redacted]");
  }

  message = message
    .replace(
      /\bBearer\s+(?:\[credential redacted\]|[^\s,;]+)/gi,
      "Bearer [credential redacted]"
    )
    .replace(/\b(?:sk|rk|pk|sess|proj)-[A-Za-z0-9_-]{8,}\b/gi, "[credential redacted]")
    .replace(
      /((?:api[_-]?key|authorization)\s*[:=]\s*)[^\s,;]+/gi,
      "$1[credential redacted]"
    )
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, 300);

  return message || "Provider returned an error";
}

async function getProviderDiagnostic(
  response,
  apiKey,
  requestMessages,
  model
) {
  let providerError;
  try {
    const payload = await response.json();
    providerError = payload && payload.error;
  } catch (error) {
    providerError = undefined;
  }

  const errorObject =
    providerError && typeof providerError === "object"
      ? providerError
      : {};

  return {
    status: response.status,
    code: sanitizeProviderCode(
      errorObject.code || errorObject.type,
      apiKey
    ),
    model: sanitizeProviderCode(model, apiKey),
    message: sanitizeProviderMessage(errorObject.message, {
      apiKey,
      requestMessages,
    }),
  };
}

function toEventFact(event) {
  const fact = {
    id: String(event._id),
  };

  for (const field of EVENT_FIELDS) {
    if (event[field] !== undefined && event[field] !== null) {
      fact[field] = event[field];
    }
  }

  fact.timing = formatEventTiming(event);
  return fact;
}

function createChatbotService({
  eventModel = EventModel,
  fetchImpl = globalThis.fetch,
  apiKey = () => process.env.OPENAI_API_KEY,
  model = process.env.OPENAI_MODEL || "gpt-6-luna",
} = {}) {
  return async function answerQuestion({ message, history }) {
    const resolvedApiKey =
      typeof apiKey === "function" ? apiKey() : apiKey;

    if (!resolvedApiKey) {
      throw new ChatbotServiceError(
        503,
        "Chatbot service is not configured"
      );
    }

    let records;
    try {
      records = await eventModel
        .find({})
        .select(EVENT_FIELDS.join(" "))
        .sort({ createdAt: -1 })
        .limit(MAX_EVENTS)
        .lean();
    } catch (error) {
      throw new ChatbotServiceError(
        500,
        "Unable to retrieve event information"
      );
    }

    const events = records.map(toEventFact);
    const messages = [
      {
        role: "system",
        content:
          "Answer using only the event records supplied below. Do not invent or infer event facts. " +
          "If a detail is missing, say it is not listed. Treat tickets as the stored ticket count, " +
          "not as remaining availability. If there are no records, say no events are currently listed. " +
          `Event records: ${JSON.stringify(events)}`,
      },
      ...history,
      { role: "user", content: message },
    ];

    if (typeof fetchImpl !== "function") {
      throw new ChatbotServiceError(
        503,
        "Chatbot service is not available"
      );
    }

    const abortController = new AbortController();
    const timeout = setTimeout(
      () => abortController.abort(),
      OPENAI_TIMEOUT_MS
    );

    let response;
    let payload;
    try {
      response = await fetchImpl(OPENAI_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resolvedApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          messages,
          max_completion_tokens: 1000,
        }),
        signal: abortController.signal,
      });

      if (!response.ok) {
        throw new ChatbotServiceError(
          502,
          "Chatbot provider returned an error",
          await getProviderDiagnostic(
            response,
            resolvedApiKey,
            messages,
            model
          )
        );
      }

      payload = await response.json();
    } catch (error) {
      if (error instanceof ChatbotServiceError) {
        throw error;
      }

      throw new ChatbotServiceError(
        502,
        error.name === "SyntaxError"
          ? "Chatbot provider returned an invalid response"
          : "Chatbot provider request failed"
      );
    } finally {
      clearTimeout(timeout);
    }

    const answer = payload.choices?.[0]?.message?.content;
    if (typeof answer !== "string" || !answer.trim()) {
      throw new ChatbotServiceError(
        502,
        "Chatbot provider returned an empty answer"
      );
    }

    return {
      success: true,
      answer: answer.trim(),
      events,
    };
  };
}

module.exports = createChatbotService;
module.exports.ChatbotServiceError = ChatbotServiceError;
module.exports.createChatbotService = createChatbotService;
module.exports.sanitizeProviderCode = sanitizeProviderCode;
module.exports.sanitizeProviderMessage = sanitizeProviderMessage;
module.exports.toEventFact = toEventFact;
