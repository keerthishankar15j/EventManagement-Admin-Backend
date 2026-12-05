const LoginEventRateLimit = require(
  "../Model/LoginEventRateLimitModel"
);

const WINDOW_MS = 60 * 1000;
const MAX_EVENTS_PER_WINDOW = 120;

const createLoginEventRateLimiter = (
  RateLimitModel = LoginEventRateLimit,
  now = () => Date.now()
) => {
  let indexesReady;

  const ensureIndexes = () => {
    if (!indexesReady) {
      indexesReady = RateLimitModel.createIndexes().catch((error) => {
        indexesReady = undefined;
        throw error;
      });
    }
    return indexesReady;
  };

  return async (req, res, next) => {
    const currentTime = now();
    const windowNumber = Math.floor(currentTime / WINDOW_MS);
    const bucketId = `login-events:${windowNumber}`;
    const filter = {
      _id: bucketId,
      count: { $lt: MAX_EVENTS_PER_WINDOW },
    };

    try {
      await ensureIndexes();

      let bucket;
      try {
        bucket = await RateLimitModel.findOneAndUpdate(
          filter,
          {
            $inc: { count: 1 },
            $setOnInsert: {
              expiresAt: new Date((windowNumber + 2) * WINDOW_MS),
            },
          },
          {
            new: true,
            upsert: true,
            setDefaultsOnInsert: true,
          }
        ).lean();
      } catch (error) {
        if (error.code !== 11000) {
          throw error;
        }

        bucket = await RateLimitModel.findOneAndUpdate(
          filter,
          { $inc: { count: 1 } },
          { new: true }
        ).lean();
      }

      if (!bucket) {
        const retryAfter = Math.max(
          1,
          Math.ceil(
            (((windowNumber + 1) * WINDOW_MS) - currentTime) / 1000
          )
        );
        res.set("Retry-After", String(retryAfter));
        return res.status(429).json({
          success: false,
          message: "Too many login events. Retry after the current rate window.",
        });
      }

      return next();
    } catch (error) {
      console.error(
        "LOGIN EVENT RATE LIMIT ERROR:",
        error.name,
        error.code
      );
      return res.status(503).json({
        success: false,
        message: "Login event rate limiting is temporarily unavailable.",
      });
    }
  };
};

const loginEventRateLimiter = createLoginEventRateLimiter();

module.exports = loginEventRateLimiter;
module.exports.createLoginEventRateLimiter =
  createLoginEventRateLimiter;
