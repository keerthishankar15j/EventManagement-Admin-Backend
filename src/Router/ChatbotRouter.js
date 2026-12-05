const express = require("express");
const createChatbotController = require(
  "../Controller/ChatbotController"
);
const chatbotRateLimit = require(
  "../middleware/chatbotRateLimit"
);

const MAX_MESSAGE_LENGTH = 1000;
const MAX_HISTORY_LENGTH = 10;

function validateChatbotRequest(req, res, next) {
  const body = req.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return res.status(400).json({
      success: false,
      message: "Request body must be an object",
    });
  }

  if (
    typeof body.message !== "string" ||
    body.message.trim().length === 0 ||
    body.message.length > MAX_MESSAGE_LENGTH
  ) {
    return res.status(400).json({
      success: false,
      message: `message must be a non-empty string of at most ${MAX_MESSAGE_LENGTH} characters`,
    });
  }

  const history = body.history === undefined ? [] : body.history;
  if (
    !Array.isArray(history) ||
    history.length > MAX_HISTORY_LENGTH ||
    history.some(
      (entry) =>
        !entry ||
        typeof entry !== "object" ||
        Array.isArray(entry) ||
        !["user", "assistant"].includes(entry.role) ||
        typeof entry.content !== "string" ||
        entry.content.trim().length === 0 ||
        entry.content.length > MAX_MESSAGE_LENGTH
    )
  ) {
    return res.status(400).json({
      success: false,
      message:
        "history must contain at most 10 user/assistant messages with non-empty content of at most 1000 characters",
    });
  }

  req.chatbotInput = {
    message: body.message.trim(),
    history: history.map(({ role, content }) => ({
      role,
      content: content.trim(),
    })),
  };

  return next();
}

function createChatbotRouter({ connectDB, service } = {}) {
  const router = express.Router();
  const controller = createChatbotController(service);

  router.post(
    "/ask",
    chatbotRateLimit,
    validateChatbotRequest,
    async (req, res, next) => {
      if (!connectDB) {
        return next();
      }

      try {
        await connectDB();
        return next();
      } catch (error) {
        console.error(
          "CHATBOT DATABASE CONNECTION FAILED:",
          error.name || "Error"
        );
        return res.status(503).json({
          success: false,
          message: "Event database is unavailable",
        });
      }
    },
    controller
  );

  return router;
}

module.exports = createChatbotRouter;
module.exports.validateChatbotRequest = validateChatbotRequest;
