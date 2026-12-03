const jwt = require("jsonwebtoken");

const requireAdmin = (req, res, next) => {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    return res.status(500).json({
      success: false,
      message: "Admin authentication is not configured",
    });
  }

  const match = /^Bearer\s+([^\s]+)$/i.exec(
    req.get("authorization") || ""
  );
  if (!match) {
    return res.status(401).json({
      success: false,
      message: "Admin authentication is required",
    });
  }

  let payload;
  try {
    payload = jwt.verify(match[1], secret);
  } catch (error) {
    return res.status(401).json({
      success: false,
      message:
        error.name === "TokenExpiredError"
          ? "Admin session has expired"
          : "Admin token is invalid",
    });
  }

  if (
    !payload ||
    typeof payload !== "object" ||
    payload.role !== "admin" ||
    typeof payload.id !== "string" ||
    !payload.id
  ) {
    return res.status(403).json({
      success: false,
      message: "Administrator access is required",
    });
  }

  req.admin = {
    id: payload.id,
    email: typeof payload.email === "string" ? payload.email : undefined,
    role: payload.role,
  };
  return next();
};

module.exports = requireAdmin;
