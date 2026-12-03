const jwt = require("jsonwebtoken");

const requireAdmin = (req, res, next) => {
  const authorization = req.get("authorization") || "";
  const match = /^Bearer\s+([^\s]+)$/i.exec(authorization);

  if (!match) {
    return res.status(401).json({
      success: false,
      message: "Admin authentication is required",
    });
  }

  const secret = process.env.USER_BACKEND_JWT_SECRET;
  if (!secret) {
    return res.status(503).json({
      success: false,
      message: "Admin authentication is not configured",
    });
  }

  let payload;
  try {
    payload = jwt.verify(match[1], secret, {
      algorithms: ["HS256"],
    });
  } catch {
    return res.status(401).json({
      success: false,
      message: "Admin token is invalid or expired",
    });
  }

  if (
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload)
  ) {
    return res.status(401).json({
      success: false,
      message: "Admin token payload is invalid",
    });
  }

  if (payload.role !== "admin") {
    return res.status(403).json({
      success: false,
      message: "Administrator access is required",
    });
  }

  if (
    typeof payload.id !== "string" ||
    payload.id.trim() === "" ||
    typeof payload.email !== "string" ||
    payload.email.trim() === ""
  ) {
    return res.status(401).json({
      success: false,
      message: "Admin token payload is invalid",
    });
  }

  req.admin = {
    id: payload.id,
    email: payload.email,
    role: payload.role,
  };

  return next();
};

module.exports = requireAdmin;
