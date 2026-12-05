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
  constructor(statusCode, publicMessage) {
    super(publicMessage);
    this.name = "ChatbotServiceError";
    this.statusCode = statusCode;
    this.publicMessage = publicMessage;
  }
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
  model = process.env.OPENAI_MODEL || "gpt-4o-mini",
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
          temperature: 0.2,
          max_tokens: 500,
        }),
        signal: abortController.signal,
      });

      if (!response.ok) {
        throw new ChatbotServiceError(
          502,
          "Chatbot provider returned an error"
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
module.exports.toEventFact = toEventFact;
