const MINIMUM_USER_EVENTS = 3;

const FEATURE_DEFINITIONS = Object.freeze([
  {
    key: "failureRate",
    label: "A larger share of this account's observed login attempts failed.",
  },
  {
    key: "failureStreakRate",
    label: "A concentrated run of failed attempts appeared in this account's history.",
  },
  {
    key: "successAfterFailuresRate",
    label: "Successful logins followed repeated failures more often than the model baseline.",
  },
  {
    key: "attemptFrequency",
    label: "Login attempts were concentrated into a shorter period than the model baseline.",
  },
  {
    key: "intervalVariability",
    label: "Time gaps between login attempts varied more than the model baseline.",
  },
  {
    key: "ipChangeRate",
    label: "IP addresses changed more frequently than the model baseline.",
  },
  {
    key: "newIpRate",
    label: "A larger share of logins used IP addresses not previously seen for this account.",
  },
  {
    key: "deviceChangeRate",
    label: "Devices changed more frequently than the model baseline.",
  },
  {
    key: "newDeviceRate",
    label: "A larger share of logins used devices not previously seen for this account.",
  },
  {
    key: "browserChangeRate",
    label: "Browsers changed more frequently than the model baseline.",
  },
  {
    key: "newBrowserRate",
    label: "A larger share of logins used browsers not previously seen for this account.",
  },
  {
    key: "loginMethodChangeRate",
    label: "Login methods changed more frequently than the model baseline.",
  },
  {
    key: "sharedIpFailureRate",
    label: "Some failed attempts came from IPs observed for multiple accounts; shared networks alone are not evidence of abuse.",
  },
  {
    key: "signalCompleteness",
    label: "Some login events were missing device, browser, IP, or user-agent signals.",
  },
  ...Array.from({ length: 6 }, (_, index) => ({
    key: `utcHourBin${index}`,
    label: `Login timing in UTC hours ${String(index * 4).padStart(2, "0")}-${String(index * 4 + 3).padStart(2, "0")} differed from the model baseline.`,
  })),
]);

const FEATURE_NAMES = FEATURE_DEFINITIONS.map(({ key }) => key);

const getIdentity = (event) => {
  if (typeof event.userId === "string" && event.userId.trim()) {
    const userId = event.userId.trim();
    return {
      identityKey: `id:${userId}`,
      userId,
      userEmail:
        typeof event.userEmail === "string"
          ? event.userEmail.toLowerCase()
          : typeof event.email === "string"
            ? event.email.toLowerCase()
            : null,
    };
  }

  const email = event.userEmail || event.email;
  if (typeof email === "string" && email.trim()) {
    const userEmail = email.trim().toLowerCase();
    return {
      identityKey: `email:${userEmail}`,
      userId: null,
      userEmail,
    };
  }
  return null;
};

const getEventTime = (event) => {
  const value = event.timestamp ?? event.occurredAt;
  const timestamp = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(timestamp) ? timestamp : null;
};

const normalizeEvents = (events, now = new Date()) => {
  const nowMs = new Date(now).getTime();
  return events
    .filter((event) => {
      const eventTime = getEventTime(event);
      return (
        event &&
        event.recordType !== "user_snapshot" &&
        (event.loginStatus === "success" ||
          event.loginStatus === "failure") &&
        eventTime !== null &&
        eventTime <= nowMs
      );
    })
    .map((event) => ({ event, time: getEventTime(event) }))
    .sort((left, right) => left.time - right.time)
    .map(({ event, time }) => ({ ...event, __eventTime: time }));
};

const getSharedIpAccounts = (events, now) => {
  const accountsByIp = new Map();
  for (const event of normalizeEvents(events, now)) {
    if (
      event.loginStatus !== "failure" ||
      typeof event.ipAddress !== "string" ||
      !event.ipAddress.trim()
    ) {
      continue;
    }
    const identity = getIdentity(event);
    if (!identity) continue;

    if (!accountsByIp.has(event.ipAddress)) {
      accountsByIp.set(event.ipAddress, new Set());
    }
    accountsByIp.get(event.ipAddress).add(identity.identityKey);
  }
  return accountsByIp;
};

const rate = (numerator, denominator) =>
  denominator > 0 ? numerator / denominator : 0;

const extractUserProfile = (
  rawEvents,
  {
    now = new Date(),
    sharedIpAccounts = new Map(),
    identity,
  } = {}
) => {
  const events = normalizeEvents(rawEvents, now);
  const resolvedIdentity =
    identity ||
    (events.length ? getIdentity(events[events.length - 1]) : null);
  if (!resolvedIdentity) {
    return {
      sufficientHistory: false,
      reason: "missing_identity",
      eventCount: events.length,
    };
  }
  if (events.length < MINIMUM_USER_EVENTS) {
    return {
      identity: resolvedIdentity,
      sufficientHistory: false,
      reason: events.length ? "insufficient_history" : "no_valid_events",
      eventCount: events.length,
      events,
    };
  }

  const failures = events.filter((event) => event.loginStatus === "failure");
  const successes = events.filter((event) => event.loginStatus === "success");
  let maximumFailureStreak = 0;
  let currentFailureStreak = 0;
  let successAfterRepeatedFailures = 0;
  let failedIpAttemptsOnSharedIps = 0;
  let completeSignals = 0;
  const seenIps = new Set();
  const seenDevices = new Set();
  const seenBrowsers = new Set();
  let newIpCount = 0;
  let newDeviceCount = 0;
  let newBrowserCount = 0;
  let ipChanges = 0;
  let ipTransitions = 0;
  let deviceChanges = 0;
  let deviceTransitions = 0;
  let browserChanges = 0;
  let browserTransitions = 0;
  let methodChanges = 0;
  let methodTransitions = 0;
  let previousEvent = null;
  const intervals = [];
  const hourCounts = Array(6).fill(0);

  for (const event of events) {
    if (event.loginStatus === "failure") {
      currentFailureStreak += 1;
      maximumFailureStreak = Math.max(
        maximumFailureStreak,
        currentFailureStreak
      );
    } else {
      if (currentFailureStreak >= 3) {
        successAfterRepeatedFailures += 1;
      }
      currentFailureStreak = 0;
    }

    const ip = typeof event.ipAddress === "string" ? event.ipAddress : "";
    const device = typeof event.device === "string" ? event.device : "";
    const browser = typeof event.browser === "string" ? event.browser : "";
    const method = typeof event.loginMethod === "string"
      ? event.loginMethod
      : "";

    if (ip && !seenIps.has(ip)) newIpCount += 1;
    if (device && !seenDevices.has(device.toLowerCase())) newDeviceCount += 1;
    if (browser && !seenBrowsers.has(browser.toLowerCase())) {
      newBrowserCount += 1;
    }
    if (
      event.loginStatus === "failure" &&
      ip &&
      (sharedIpAccounts.get(ip)?.size || 0) > 1
    ) {
      failedIpAttemptsOnSharedIps += 1;
    }
    if (ip) seenIps.add(ip);
    if (device) seenDevices.add(device.toLowerCase());
    if (browser) seenBrowsers.add(browser.toLowerCase());

    if (previousEvent) {
      if (event.__eventTime > previousEvent.__eventTime) {
        intervals.push(
          (event.__eventTime - previousEvent.__eventTime) / 60_000
        );
      }
      if (ip && previousEvent.ipAddress) {
        ipTransitions += 1;
        if (ip !== previousEvent.ipAddress) ipChanges += 1;
      }
      if (device && previousEvent.device) {
        deviceTransitions += 1;
        if (
          device.toLowerCase() !==
          String(previousEvent.device).toLowerCase()
        ) {
          deviceChanges += 1;
        }
      }
      if (browser && previousEvent.browser) {
        browserTransitions += 1;
        if (
          browser.toLowerCase() !==
          String(previousEvent.browser).toLowerCase()
        ) {
          browserChanges += 1;
        }
      }
      if (method && previousEvent.loginMethod) {
        methodTransitions += 1;
        if (method !== previousEvent.loginMethod) methodChanges += 1;
      }
    }
    if (ip && device && browser && event.userAgent) completeSignals += 1;

    const hour = new Date(event.__eventTime).getUTCHours();
    hourCounts[Math.floor(hour / 4)] += 1;
    previousEvent = event;
  }

  const durationHours = Math.max(
    (events[events.length - 1].__eventTime -
      events[0].__eventTime) /
      3_600_000,
    1 / 60
  );
  const averageInterval =
    intervals.length > 0
      ? intervals.reduce((sum, value) => sum + value, 0) / intervals.length
      : 0;
  const intervalVariance =
    intervals.length > 1
      ? intervals.reduce(
          (sum, value) => sum + (value - averageInterval) ** 2,
          0
        ) / intervals.length
      : 0;
  const intervalVariability =
    averageInterval > 0
      ? Math.min(20, Math.sqrt(intervalVariance) / averageInterval)
      : 0;
  const sharedIpFailureRate = rate(
    failedIpAttemptsOnSharedIps,
    failures.length
  );

  const values = {
    failureRate: rate(failures.length, events.length),
    failureStreakRate: rate(maximumFailureStreak, events.length),
    successAfterFailuresRate: rate(
      successAfterRepeatedFailures,
      successes.length
    ),
    attemptFrequency: Math.log1p(events.length / durationHours),
    intervalVariability: Math.log1p(intervalVariability),
    ipChangeRate: rate(ipChanges, ipTransitions),
    newIpRate: rate(newIpCount, events.length),
    deviceChangeRate: rate(deviceChanges, deviceTransitions),
    newDeviceRate: rate(newDeviceCount, events.length),
    browserChangeRate: rate(browserChanges, browserTransitions),
    newBrowserRate: rate(newBrowserCount, events.length),
    loginMethodChangeRate: rate(methodChanges, methodTransitions),
    sharedIpFailureRate,
    signalCompleteness: rate(completeSignals, events.length),
  };

  hourCounts.forEach((count, index) => {
    values[`utcHourBin${index}`] = rate(count, events.length);
  });

  const latestEvent = events[events.length - 1];
  return {
    identity: resolvedIdentity,
    sufficientHistory: true,
    eventCount: events.length,
    vector: FEATURE_NAMES.map((name) => values[name]),
    values,
    events,
    relatedEventIds: events
      .slice()
      .reverse()
      .map((event) => event.eventId)
      .filter((eventId) => typeof eventId === "string" && eventId)
      .slice(0, 50),
    latestEvent,
  };
};

const buildUserProfiles = (rawEvents, { now = new Date() } = {}) => {
  const groupedEvents = new Map();
  for (const event of normalizeEvents(rawEvents, now)) {
    const identity = getIdentity(event);
    if (!identity) continue;
    if (!groupedEvents.has(identity.identityKey)) {
      groupedEvents.set(identity.identityKey, {
        identity,
        events: [],
      });
    }
    groupedEvents.get(identity.identityKey).events.push(event);
  }

  const sharedIpAccounts = getSharedIpAccounts(rawEvents, now);
  return [...groupedEvents.values()]
    .map(({ identity, events }) =>
      extractUserProfile(events, {
        now,
        sharedIpAccounts,
        identity,
      })
    )
    .filter((profile) => profile.sufficientHistory)
    .sort((left, right) =>
      left.identity.identityKey.localeCompare(right.identity.identityKey)
    );
};

module.exports = {
  FEATURE_DEFINITIONS,
  FEATURE_NAMES,
  MINIMUM_USER_EVENTS,
  buildUserProfiles,
  extractUserProfile,
  getEventTime,
  getIdentity,
  getSharedIpAccounts,
  normalizeEvents,
};
