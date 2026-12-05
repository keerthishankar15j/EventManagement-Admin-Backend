const net = require("net");

const currentFields = new Set([
  "eventId",
  "userId",
  "userEmail",
  "loginStatus",
  "loginMethod",
  "timestamp",
  "ipAddress",
  "userAgent",
  "device",
  "browser",
]);
const legacyFields = new Set([
  "eventId",
  "userId",
  "userEmail",
  "status",
  "occurredAt",
  "ipAddress",
  "device",
  "browser",
]);
const utcTimestampPattern =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const controlCharacterPattern = /[\u0000-\u001f\u007f]/;

const isBoundedString = (value, maxLength) =>
  typeof value === "string" &&
  value.trim().length > 0 &&
  value.trim().length <= maxLength &&
  !controlCharacterPattern.test(value);

const parseUtcTimestamp = (value) => {
  const match =
    typeof value === "string"
      ? utcTimestampPattern.exec(value)
      : null;
  const parsed = match ? new Date(value) : null;
  const expectedMilliseconds = match
    ? Number((match[7] || "").padEnd(3, "0"))
    : null;

  if (
    !match ||
    Number.isNaN(parsed.getTime()) ||
    parsed.getUTCFullYear() !== Number(match[1]) ||
    parsed.getUTCMonth() + 1 !== Number(match[2]) ||
    parsed.getUTCDate() !== Number(match[3]) ||
    parsed.getUTCHours() !== Number(match[4]) ||
    parsed.getUTCMinutes() !== Number(match[5]) ||
    parsed.getUTCSeconds() !== Number(match[6]) ||
    parsed.getUTCMilliseconds() !== expectedMilliseconds
  ) {
    return null;
  }

  return parsed;
};

const validateLoginEvent = (body) => {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.getPrototypeOf(body) !== Object.prototype
  ) {
    return {
      valid: false,
      message: "Request body must be a JSON object.",
    };
  }

  const hasLegacyFields =
    Object.hasOwn(body, "status") ||
    Object.hasOwn(body, "occurredAt");
  const hasCurrentFields =
    Object.hasOwn(body, "loginStatus") ||
    Object.hasOwn(body, "loginMethod") ||
    Object.hasOwn(body, "timestamp") ||
    Object.hasOwn(body, "userAgent");

  if (hasLegacyFields && hasCurrentFields) {
    return {
      valid: false,
      message: "Legacy and current login event fields cannot be mixed.",
    };
  }

  const isLegacy = hasLegacyFields;
  const allowedFields = isLegacy ? legacyFields : currentFields;
  if (Object.keys(body).some((field) => !allowedFields.has(field))) {
    return {
      valid: false,
      message: "Request body contains unsupported fields.",
    };
  }

  if (!isBoundedString(body.eventId, 128)) {
    return {
      valid: false,
      message: "eventId must be a non-empty string of at most 128 characters.",
    };
  }

  if (
    body.userId !== null &&
    !isBoundedString(body.userId, 128)
  ) {
    return {
      valid: false,
      message: "userId must be a non-empty string or null.",
    };
  }

  const loginStatus = isLegacy ? body.status : body.loginStatus;
  if (loginStatus !== "success" && loginStatus !== "failure") {
    return {
      valid: false,
      message: "loginStatus must be success or failure.",
    };
  }

  if (loginStatus === "success" && body.userId === null) {
    return {
      valid: false,
      message: "userId is required for a successful login.",
    };
  }

  const validEmail =
    typeof body.userEmail === "string" &&
    body.userEmail.length <= 254 &&
    emailPattern.test(body.userEmail.trim());
  if (
    body.userEmail === null
      ? loginStatus !== "failure"
      : !validEmail
  ) {
    return {
      valid: false,
      message: "userEmail must be valid; only failed events may use null.",
    };
  }

  if (
    !isBoundedString(body.ipAddress, 45) ||
    net.isIP(body.ipAddress.trim()) === 0
  ) {
    return {
      valid: false,
      message: "ipAddress must be a valid IPv4 or IPv6 address.",
    };
  }

  if (!isBoundedString(body.browser, 120)) {
    return {
      valid: false,
      message: "browser must be a non-empty string of at most 120 characters.",
    };
  }

  if (!isBoundedString(body.device, 120)) {
    return {
      valid: false,
      message: "device must be a non-empty string of at most 120 characters.",
    };
  }

  const userAgent = isLegacy ? null : body.userAgent;
  if (
    !isLegacy &&
    !isBoundedString(userAgent, 1024)
  ) {
    return {
      valid: false,
      message: "userAgent must be a non-empty string of at most 1024 characters.",
    };
  }

  const timestamp = parseUtcTimestamp(
    isLegacy ? body.occurredAt : body.timestamp
  );
  if (!timestamp) {
    return {
      valid: false,
      message: "timestamp must be an ISO-8601 UTC timestamp.",
    };
  }

  const loginMethod = isLegacy
    ? "unknown"
    : body.loginMethod;
  if (
    !isLegacy &&
    loginMethod !== "password" &&
    loginMethod !== "google"
  ) {
    return {
      valid: false,
      message: "loginMethod must be password or google.",
    };
  }

  return {
    valid: true,
    event: {
      eventId: body.eventId.trim(),
      userId: body.userId === null ? null : body.userId.trim(),
      userEmail:
        body.userEmail === null
          ? null
          : body.userEmail.trim().toLowerCase(),
      loginStatus,
      loginMethod,
      timestamp,
      ipAddress: body.ipAddress.trim(),
      userAgent,
      device: body.device.trim(),
      browser: body.browser.trim(),
    },
  };
};

module.exports = validateLoginEvent;
