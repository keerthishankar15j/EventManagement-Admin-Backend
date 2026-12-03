const { timingSafeEqual } = require("crypto");

const adminToken = (req, res, next) => {
  const expectedToken = process.env.ADMIN_API_TOKEN;

  if (!expectedToken) {
    console.error("ADMIN_API_TOKEN is not configured");

    return res.status(500).json({
      success: false,
      message: "Server authentication is not configured",
    });
  }

  const authorization = req.get("authorization") || "";
  const match = /^Bearer\s+(\S+)$/i.exec(authorization);

  if (!match) {
    return res.status(401).json({
      success: false,
      message: "Admin token is required",
    });
  }

  const providedToken = Buffer.from(match[1], "utf8");
  const configuredToken = Buffer.from(expectedToken, "utf8");

  if (
    providedToken.length !== configuredToken.length ||
    !timingSafeEqual(providedToken, configuredToken)
  ) {
    return res.status(401).json({
      success: false,
      message: "Invalid admin token",
    });
  }

  return next();
};

module.exports = adminToken;
