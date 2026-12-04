const crypto = require("crypto");

const requireInternalService = (req, res, next) => {
  const expectedSecret = process.env.BOOKING_SYNC_SECRET;
  const providedSecret = req.get("x-booking-sync-secret") || "";

  if (!expectedSecret) {
    return res.status(503).json({
      success: false,
      message: "Internal service authentication is not configured.",
    });
  }

  const expectedBuffer = Buffer.from(expectedSecret);
  const providedBuffer = Buffer.from(providedSecret);

  if (
    expectedBuffer.length !== providedBuffer.length ||
    !crypto.timingSafeEqual(expectedBuffer, providedBuffer)
  ) {
    return res.status(401).json({
      success: false,
      message: "Internal service authentication failed.",
    });
  }

  return next();
};

module.exports = requireInternalService;
