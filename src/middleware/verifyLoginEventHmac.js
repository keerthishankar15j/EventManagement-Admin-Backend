const crypto = require("crypto");

const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;
const MIN_SECRET_BYTES = 32;

const reject = (res, status, message) =>
  res.status(status).json({
    success: false,
    message,
  });

const verifyLoginEventHmac = (req, res, next) => {
  const secret = process.env.LOGIN_EVENT_HMAC_SECRET;

  if (
    typeof secret !== "string" ||
    Buffer.byteLength(secret, "utf8") < MIN_SECRET_BYTES
  ) {
    return reject(
      res,
      503,
      "Login event authentication is not configured."
    );
  }

  if (!req.is("application/json") || !Buffer.isBuffer(req.body)) {
    return reject(res, 415, "Content-Type must be application/json.");
  }

  const timestamp = req.get("x-event-timestamp") || "";
  if (!/^\d{10}$/.test(timestamp)) {
    return reject(res, 401, "Event request timestamp is invalid.");
  }

  const requestTimeMs = Number(timestamp) * 1000;
  if (
    !Number.isSafeInteger(requestTimeMs) ||
    Math.abs(Date.now() - requestTimeMs) > MAX_CLOCK_SKEW_MS
  ) {
    return reject(res, 401, "Event request timestamp is outside the allowed window.");
  }

  const signatureHeader = req.get("x-event-signature") || "";
  const signatureMatch = /^v1=([a-f0-9]{64})$/i.exec(signatureHeader);
  if (!signatureMatch) {
    return reject(res, 401, "Event request signature is invalid.");
  }

  const requestMethod = req.method;
  const requestPath = `${req.baseUrl}${req.path}`;
  const signingPrefix = Buffer.from(
    `${requestMethod}\n${requestPath}\n${timestamp}\n`,
    "utf8"
  );
  const expectedSignature = crypto
    .createHmac("sha256", secret)
    .update(Buffer.concat([signingPrefix, req.body]))
    .digest();
  const providedSignature = Buffer.from(signatureMatch[1], "hex");

  if (
    expectedSignature.length !== providedSignature.length ||
    !crypto.timingSafeEqual(expectedSignature, providedSignature)
  ) {
    return reject(res, 401, "Event request signature is invalid.");
  }

  try {
    req.body = JSON.parse(req.body.toString("utf8"));
  } catch {
    return reject(res, 400, "Request body must contain valid JSON.");
  }

  return next();
};

module.exports = verifyLoginEventHmac;
