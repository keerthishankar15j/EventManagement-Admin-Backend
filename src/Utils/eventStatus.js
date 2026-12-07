const TIME_ZONE = "Asia/Kolkata";
const EVENT_STATUSES = ["Upcoming", "Ongoing", "Completed"];

const getDateParts = (value) => {
  if (typeof value !== "string") {
    throw new TypeError("Event date must be a string.");
  }

  const date = value.trim();
  let year;
  let month;
  let day;
  let match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);

  if (match) {
    [, year, month, day] = match;
  } else {
    match = /^(\d{1,2})[/. -](\d{1,2})[/. -](\d{4})$/.exec(date);
    if (!match) {
      throw new TypeError("Event date has an unsupported format.");
    }

    [, day, month, year] = match;
  }

  const parts = {
    year: Number(year),
    month: Number(month),
    day: Number(day),
  };
  const parsed = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));

  if (
    parsed.getUTCFullYear() !== parts.year ||
    parsed.getUTCMonth() + 1 !== parts.month ||
    parsed.getUTCDate() !== parts.day
  ) {
    throw new TypeError("Event date is invalid.");
  }

  return parts;
};

const getStartMinutes = (value) => {
  if (typeof value !== "string") {
    throw new TypeError("Event start time must be a string.");
  }

  const time = value.trim();
  let match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(time);
  let hours;
  let minutes;

  if (match) {
    hours = Number(match[1]);
    minutes = Number(match[2]);
    if (hours > 23 || minutes > 59) {
      throw new TypeError("Event start time is invalid.");
    }
  } else {
    match = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(time);
    if (!match) {
      throw new TypeError("Event start time has an unsupported format.");
    }

    hours = Number(match[1]);
    minutes = Number(match[2]);
    if (hours < 1 || hours > 12 || minutes > 59) {
      throw new TypeError("Event start time is invalid.");
    }

    const isAfternoon = match[3].toUpperCase() === "PM";
    hours = (hours % 12) + (isAfternoon ? 12 : 0);
  }

  return hours * 60 + minutes;
};

const getIstDateTimeParts = (value) => {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(value);
  const values = Object.fromEntries(
    parts
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, Number(part.value)])
  );

  return {
    year: values.year,
    month: values.month,
    day: values.day,
    minutes: values.hour * 60 + values.minute,
  };
};

const compareDates = (left, right) =>
  left.year - right.year ||
  left.month - right.month ||
  left.day - right.day;

const calculateEventStatus = (event, now = new Date()) => {
  const eventDate = getDateParts(event.date);
  const startMinutes = getStartMinutes(event.time);
  const current = getIstDateTimeParts(now);
  const dateComparison = compareDates(eventDate, current);

  if (dateComparison > 0) {
    return "Upcoming";
  }
  if (dateComparison < 0) {
    return "Completed";
  }

  return current.minutes >= startMinutes ? "Ongoing" : "Upcoming";
};

const addCalculatedStatus = (event, now = new Date()) => {
  const eventData =
    typeof event?.toObject === "function" ? event.toObject() : event;

  return {
    ...eventData,
    calculatedStatus: calculateEventStatus(eventData, now),
  };
};

const filterEventsByCalculatedStatus = (
  events,
  status,
  now = new Date()
) => {
  const normalizedStatus =
    typeof status === "string" ? status.trim().toLowerCase() : "";

  if (!normalizedStatus || normalizedStatus === "all") {
    return events.map((event) => addCalculatedStatus(event, now));
  }

  const selectedStatus = EVENT_STATUSES.find(
    (eventStatus) => eventStatus.toLowerCase() === normalizedStatus
  );
  if (!selectedStatus) {
    return null;
  }

  return events
    .map((event) => addCalculatedStatus(event, now))
    .filter((event) => event.calculatedStatus === selectedStatus);
};

module.exports = {
  EVENT_STATUSES,
  addCalculatedStatus,
  calculateEventStatus,
  filterEventsByCalculatedStatus,
};
