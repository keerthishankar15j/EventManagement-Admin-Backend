const WINDOW_MS = 60 * 1000;
const MAX_REQUESTS = 10;

function createChatbotRateLimit({
  windowMs = WINDOW_MS,
  maxRequests = MAX_REQUESTS,
  now = Date.now,
} = {}) {
  const clients = new Map();

  return (req, res, next) => {
    const key = req.ip || req.socket.remoteAddress || "unknown";
    const timestamp = now();
    let client = clients.get(key);

    if (!client || timestamp - client.startedAt >= windowMs) {
      client = { startedAt: timestamp, requestCount: 0 };
      clients.set(key, client);
    }

    client.requestCount += 1;

    if (clients.size > 1000) {
      for (const [clientKey, entry] of clients) {
        if (timestamp - entry.startedAt >= windowMs) {
          clients.delete(clientKey);
        }
      }
    }

    if (client.requestCount > maxRequests) {
      const retryAfter = Math.max(
        1,
        Math.ceil((client.startedAt + windowMs - timestamp) / 1000)
      );
      res.set("Retry-After", String(retryAfter));
      return res.status(429).json({
        success: false,
        message: "Too many chatbot requests. Please try again later.",
      });
    }

    return next();
  };
}

module.exports = createChatbotRateLimit();
module.exports.createChatbotRateLimit = createChatbotRateLimit;
