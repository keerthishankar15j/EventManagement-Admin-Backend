const LoginActivity = require("../Model/LoginActivityModel");

const readInteger = (env, name, fallback, min, max) => {
  const raw = env[name];
  if (raw === undefined || raw === "") {
    return fallback;
  }

  const value = Number(raw);
  if (
    !Number.isInteger(value) ||
    value < min ||
    value > max
  ) {
    throw new Error(`${name} must be an integer between ${min} and ${max}.`);
  }

  return value;
};

const readConfig = (env) => {
  const config = {
    lowRiskMax: readInteger(env, "LOGIN_RISK_LOW_MAX", 29, 0, 98),
    mediumRiskMax: readInteger(env, "LOGIN_RISK_MEDIUM_MAX", 69, 1, 99),
    historyWindowMinutes: readInteger(
      env,
      "LOGIN_RISK_HISTORY_WINDOW_MINUTES",
      60,
      1,
      10080
    ),
    failureWindowMinutes: readInteger(
      env,
      "LOGIN_RISK_FAILURE_WINDOW_MINUTES",
      15,
      1,
      1440
    ),
    failedAccountThreshold: readInteger(
      env,
      "LOGIN_RISK_FAILED_ACCOUNT_THRESHOLD",
      3,
      2,
      100
    ),
    failedIpThreshold: readInteger(
      env,
      "LOGIN_RISK_FAILED_IP_THRESHOLD",
      5,
      2,
      100
    ),
    multipleIpThreshold: readInteger(
      env,
      "LOGIN_RISK_MULTIPLE_IP_THRESHOLD",
      2,
      2,
      100
    ),
    failedAccountScore: readInteger(
      env,
      "LOGIN_RISK_SCORE_FAILED_ACCOUNT",
      25,
      0,
      100
    ),
    failedIpScore: readInteger(
      env,
      "LOGIN_RISK_SCORE_FAILED_IP",
      25,
      0,
      100
    ),
    multipleIpScore: readInteger(
      env,
      "LOGIN_RISK_SCORE_MULTIPLE_IPS",
      20,
      0,
      100
    ),
    newDeviceScore: readInteger(
      env,
      "LOGIN_RISK_SCORE_NEW_DEVICE",
      10,
      0,
      100
    ),
    newIpScore: readInteger(
      env,
      "LOGIN_RISK_SCORE_NEW_IP",
      10,
      0,
      100
    ),
    successAfterFailuresScore: readInteger(
      env,
      "LOGIN_RISK_SCORE_SUCCESS_AFTER_FAILURES",
      30,
      0,
      100
    ),
  };

  if (config.lowRiskMax >= config.mediumRiskMax) {
    throw new Error(
      "LOGIN_RISK_LOW_MAX must be less than LOGIN_RISK_MEDIUM_MAX."
    );
  }

  return config;
};

const toDate = (record) => {
  const value = record.timestamp || record.occurredAt;
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
};

const sameAccount = (record, event) =>
  (event.userId !== null && String(record.userId) === event.userId) ||
  (typeof event.userEmail === "string" &&
    String(record.userEmail || record.email || "").toLowerCase() ===
      event.userEmail.toLowerCase());

const createLoginRiskService = ({
  LoginActivityModel = LoginActivity,
  env = process.env,
  now = () => new Date(),
} = {}) => async (event) => {
  const config = readConfig(env);
  const currentTime = new Date(now());
  const historyCutoff = new Date(
    currentTime.getTime() -
      config.historyWindowMinutes * 60 * 1000
  );
  const failureCutoff = new Date(
    currentTime.getTime() -
      config.failureWindowMinutes * 60 * 1000
  );

  const accountFilters = [];
  if (event.userId !== null) {
    accountFilters.push({ userId: event.userId });
  }
  if (typeof event.userEmail === "string") {
    accountFilters.push(
      { email: event.userEmail },
      { userEmail: event.userEmail }
    );
  }
  const history = await LoginActivityModel.find({
    recordType: "login_event",
    $or: [
      ...accountFilters,
      { ipAddress: event.ipAddress },
    ],
  })
    .sort({ timestamp: -1, occurredAt: -1 })
    .limit(500)
    .lean();

  const recentHistory = history.filter((record) => {
    const date = toDate(record);
    return date && date <= currentTime && date >= historyCutoff;
  });
  const accountHistory = recentHistory.filter((record) =>
    sameAccount(record, event)
  );
  const accountFailures = accountHistory.filter((record) => {
    const date = toDate(record);
    return (
      date >= failureCutoff &&
      (record.loginStatus || record.status) === "failure"
    );
  });
  const ipFailures = recentHistory.filter((record) => {
    const date = toDate(record);
    return (
      date >= failureCutoff &&
      record.ipAddress === event.ipAddress &&
      (record.loginStatus || record.status) === "failure"
    );
  });
  const accountFailureCount =
    accountFailures.length +
    (event.loginStatus === "failure" ? 1 : 0);
  const ipFailureCount =
    ipFailures.length +
    (event.loginStatus === "failure" ? 1 : 0);
  const knownIps = new Set(
    accountHistory
      .map((record) => record.ipAddress)
      .filter(Boolean)
  );
  const knownDevices = new Set(
    accountHistory
      .map((record) => String(record.device || "").toLowerCase())
      .filter(Boolean)
  );
  const distinctIpCount = new Set([
    ...knownIps,
    event.ipAddress,
  ]).size;
  const newIp = !knownIps.has(event.ipAddress);
  const newDevice = !knownDevices.has(
    event.device.toLowerCase()
  );

  let riskScore = 0;
  const riskReasons = [];
  const addRisk = (score, reason) => {
    riskScore += score;
    riskReasons.push(reason);
  };

  if (accountFailureCount >= config.failedAccountThreshold) {
    addRisk(
      config.failedAccountScore,
      `At least ${config.failedAccountThreshold} failed attempts for this account in the recent window.`
    );
  }

  if (ipFailureCount >= config.failedIpThreshold) {
    addRisk(
      config.failedIpScore,
      `At least ${config.failedIpThreshold} failed attempts from this IP in the recent window.`
    );
  }

  if (distinctIpCount >= config.multipleIpThreshold) {
    addRisk(
      config.multipleIpScore,
      `This account has used ${distinctIpCount} IP addresses in the recent window.`
    );
  }

  if (newDevice) {
    addRisk(
      config.newDeviceScore,
      "This device has not appeared in the available account history."
    );
  }

  if (newIp) {
    addRisk(
      config.newIpScore,
      "This IP address has not appeared in the available account history."
    );
  }

  if (
    event.loginStatus === "success" &&
    accountFailures.length >= config.failedAccountThreshold
  ) {
    addRisk(
      config.successAfterFailuresScore,
      "A successful login followed multiple recent failed attempts for this account."
    );
  }

  riskScore = Math.min(100, riskScore);
  const riskLevel = riskScore <= config.lowRiskMax
    ? "low"
    : riskScore <= config.mediumRiskMax
      ? "medium"
      : "high";

  return {
    riskScore,
    riskLevel,
    suspicious: riskLevel !== "low",
    riskReasons,
  };
};

const assessLoginRisk = createLoginRiskService();

module.exports = {
  createLoginRiskService,
  assessLoginRisk,
};
