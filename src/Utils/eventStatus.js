const TIME_ZONE = "Asia/Kolkata";
const EVENT_STATUSES = ["Upcoming", "Completed"];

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

const getIstDateParts = (value) => {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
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
  };
};

const compareDates = (left, right) =>
  left.year - right.year ||
  left.month - right.month ||
  left.day - right.day;

const calculateEventStatus = (event, now = new Date()) => {
  const eventDate = getDateParts(event.date);
  const current = getIstDateParts(now);
  const dateComparison = compareDates(eventDate, current);

  return dateComparison < 0 ? "Completed" : "Upcoming";
};

const addCalculatedStatus = (event, now = new Date()) => {
  const eventData =
    typeof event?.toObject === "function" ? event.toObject() : event;
  const calculatedStatus = calculateEventStatus(eventData, now);
  const response = {
    ...eventData,
    calculatedStatus,
  };

  if (!Object.prototype.hasOwnProperty.call(eventData, "status")) {
    response.status = calculatedStatus;
  }

  return response;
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
