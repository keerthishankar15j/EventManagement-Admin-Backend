function formatEventTiming(event) {
  const date = typeof event.date === "string" ? event.date.trim() : "";
  const time = typeof event.time === "string" ? event.time.trim() : "";

  if (date && time) {
    return `${date} at ${time}`;
  }

  return date || time || "Not specified";
}

module.exports = {
  formatEventTiming,
};
