const createChatbotService = require("../Service/ChatbotService");

function createChatbotController(service = createChatbotService()) {
  return async (req, res) => {
    try {
      const result = await service(req.chatbotInput);
      return res.status(200).json(result);
    } catch (error) {
      console.error(
        "CHATBOT REQUEST FAILED:",
        error.name || "Error"
      );

      const statusCode = Number.isInteger(error.statusCode)
        ? error.statusCode
        : 500;
      const message =
        error.publicMessage || "Unable to answer this question";

      return res.status(statusCode).json({
        success: false,
        message,
      });
    }
  };
}

module.exports = createChatbotController;
