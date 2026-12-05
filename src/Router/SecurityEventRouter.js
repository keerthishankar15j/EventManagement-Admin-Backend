const express = require("express");

const verifyLoginEventHmac = require(
  "../middleware/verifyLoginEventHmac"
);
const loginEventRateLimiter = require(
  "../middleware/loginEventRateLimit"
);
const validateLoginEvent = require(
  "../Utils/loginEventValidation"
);
const {
  createLoginEvent,
} = require("../Controller/SecurityEventController");

const createSecurityEventRouter = ({
  connectDB,
  verifySignature = verifyLoginEventHmac,
  rateLimiter = loginEventRateLimiter,
  createEventHandler = createLoginEvent,
} = {}) => {
  if (typeof connectDB !== "function") {
    throw new TypeError("connectDB must be provided.");
  }

  const router = express.Router();

  const ensureDatabaseConnected = async (req, res, next) => {
    try {
      await connectDB();
      return next();
    } catch (error) {
      console.error(
        "LOGIN EVENT DATABASE ERROR:",
        error.name,
        error.code
      );
      return res.status(503).json({
        success: false,
        message: "Login event storage is temporarily unavailable.",
      });
    }
  };

  const validateEventRequest = (req, res, next) => {
    const validation = validateLoginEvent(req.body);
    if (!validation.valid) {
      return res.status(400).json({
        success: false,
        message: validation.message,
      });
    }

    req.loginEvent = validation.event;
    return next();
  };

  router.post(
    "/login-events",
    verifySignature,
    validateEventRequest,
    ensureDatabaseConnected,
    rateLimiter,
    createEventHandler
  );

  return router;
};

module.exports = createSecurityEventRouter;
