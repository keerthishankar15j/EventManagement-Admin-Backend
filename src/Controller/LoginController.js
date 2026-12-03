const axios = require("axios");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");

const adminLogin = async (req, res) => {
  const { email, password } = req.body || {};
  if (
    typeof email !== "string" ||
    !email.trim() ||
    typeof password !== "string" ||
    !password
  ) {
    return res.status(400).json({
      success: false,
      message: "Email and password are required",
    });
  }

  const userBackendLoginUrl =
    process.env.USER_BACKEND_ADMIN_LOGIN_URL ||
    "https://event-userbackend.vercel.app/admin/login";
  const jwtSecret = process.env.JWT_SECRET;
  const jwtExpiresIn = process.env.JWT_EXPIRES_IN;

  if (!jwtSecret || !jwtExpiresIn) {
    console.error("Admin login environment configuration is incomplete");
    return res.status(500).json({
      success: false,
      message: "Admin login is not configured",
    });
  }

  let parsedLoginUrl;
  try {
    parsedLoginUrl = new URL(userBackendLoginUrl);
  } catch {
    return res.status(500).json({
      success: false,
      message: "Admin login is not configured",
    });
  }

  if (
    parsedLoginUrl.protocol !== "https:" &&
    !["localhost", "127.0.0.1"].includes(parsedLoginUrl.hostname)
  ) {
    return res.status(500).json({
      success: false,
      message: "Admin login is not configured",
    });
  }

  let upstream;
  try {
    upstream = await axios.post(
      userBackendLoginUrl,
      { email: email.trim(), password },
      { timeout: 10000 }
    );
  } catch (error) {
    const upstreamStatus = error.response?.status;
    const upstreamMessage = error.response?.data?.message;

    if ([400, 401, 403].includes(upstreamStatus)) {
      return res.status(upstreamStatus).json({
        success: false,
        message:
          typeof upstreamMessage === "string"
            ? upstreamMessage
            : "Admin credentials could not be verified",
      });
    }

    console.error(
      "User Backend admin login failed:",
      error.code || error.message
    );
    return res.status(503).json({
      success: false,
      message: "User Backend admin login is unavailable",
    });
  }

  const upstreamData = upstream.data;
  if (upstreamData?.success !== true) {
    return res.status(401).json({
      success: false,
      message:
        typeof upstreamData?.message === "string"
          ? upstreamData.message
          : "Admin credentials could not be verified",
    });
  }

  const verifiedAdmin = upstreamData.admin;
  if (
    typeof upstreamData.token !== "string" ||
    !upstreamData.token.trim() ||
    !verifiedAdmin ||
    typeof verifiedAdmin._id !== "string" ||
    typeof verifiedAdmin.email !== "string" ||
    typeof verifiedAdmin.role !== "string"
  ) {
    console.error("User Backend admin login returned an invalid response");
    return res.status(503).json({
      success: false,
      message: "User Backend admin login returned an invalid response",
    });
  }

  if (
    verifiedAdmin.role !== "admin" ||
    (verifiedAdmin.status && verifiedAdmin.status !== "active")
  ) {
    return res.status(403).json({
      success: false,
      message: "Administrator access is required",
    });
  }

  try {
    const token = jwt.sign(
      {
        id: verifiedAdmin._id,
        email: verifiedAdmin.email,
        role: verifiedAdmin.role,
        jti: crypto.randomBytes(16).toString("hex"),
      },
      jwtSecret,
      { expiresIn: jwtExpiresIn }
    );

    const admin = {
      _id: verifiedAdmin._id,
      email: verifiedAdmin.email,
      role: verifiedAdmin.role,
    };
    if (typeof verifiedAdmin.name === "string") {
      admin.name = verifiedAdmin.name;
    }

    return res.status(200).json({
      success: true,
      message: "Admin login successful",
      token,
      admin,
    });
  } catch (error) {
    console.error("Admin token generation failed:", error.message);
    return res.status(500).json({
      success: false,
      message: "Unable to complete admin login",
    });
  }
};

module.exports = { adminLogin };
