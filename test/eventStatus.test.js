const assert = require("node:assert/strict");
const http = require("node:http");
const test = require("node:test");
const express = require("express");

const EventModel = require("../src/Model/EventModel");
const EventRouter = require("../src/Router/EventRouter");
const {
  addCalculatedStatus,
  calculateEventStatus,
} = require("../src/Utils/eventStatus");

const startServer = async (app, callback) => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    await callback(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
};

const getIstDate = (date) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(
    parts
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value])
  );
  return `${values.year}-${values.month}-${values.day}`;
};

test("event status uses only the IST calendar date", () => {
  const now = new Date("2026-12-07T04:30:00Z");
  const cases = [
    ["2026-11-06", "Completed"],
    ["2026-12-06", "Completed"],
    ["2026-12-07", "Upcoming"],
    ["2026-12-21", "Upcoming"],
    ["2026-12-31", "Upcoming"],
  ];

  for (const [date, expected] of cases) {
    assert.equal(calculateEventStatus({ date }, now), expected);
  }
  assert.equal(
    calculateEventStatus(
      { date: "2026-12-07" },
      new Date("2026-12-07T18:29:59.999Z")
    ),
    "Upcoming"
  );
  assert.equal(
    calculateEventStatus(
      { date: "2026-12-07" },
      new Date("2026-12-07T18:30:00Z")
    ),
    "Completed"
  );
});

test("event status is independent of server timezone and preserves existing status fields", (t) => {
  const previousTimezone = process.env.TZ;
  process.env.TZ = "America/Los_Angeles";

  t.after(() => {
    if (previousTimezone === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = previousTimezone;
    }
  });

  assert.equal(
    calculateEventStatus(
      { date: "2026-12-07" },
      new Date("2026-12-07T18:29:00Z")
    ),
    "Upcoming"
  );

  const event = {
    date: "2026-12-07",
    status: "Reviewed",
  };
  const response = addCalculatedStatus(event, new Date("2026-12-07T18:29:00Z"));
  assert.equal(response.calculatedStatus, "Upcoming");
  assert.equal(response.status, "Reviewed");
  assert.equal(event.calculatedStatus, undefined);
});

test("date-only values in the stored ISO format are not shifted by UTC parsing", () => {
  assert.equal(
    calculateEventStatus(
      { date: "2026-12-07" },
      new Date("2026-12-06T18:30:00Z")
    ),
    "Upcoming"
  );
});

test("GET /events/getevents returns calculated status and supports all status filters", async (t) => {
  const originalFind = EventModel.find;
  const originalFindById = EventModel.findById;
  const today = getIstDate(new Date());
  const events = [
    {
      _id: "past-event",
      name: "Past event",
      date: "2000-01-01",
      time: "10:00",
      toObject() {
        return { ...this };
      },
    },
    {
      _id: "today-event",
      name: "Today event",
      date: today,
      time: "00:00",
      toObject() {
        return { ...this };
      },
    },
    {
      _id: "future-event",
      name: "Future event",
      date: "2999-01-01",
      time: "10:00",
      toObject() {
        return { ...this };
      },
    },
  ];

  EventModel.find = () => ({
    select() {
      return this;
    },
    sort: async () => events,
  });
  EventModel.findById = async () => events[1];
  t.after(() => {
    EventModel.find = originalFind;
    EventModel.findById = originalFindById;
  });

  const app = express();
  app.use("/events", EventRouter);

  await startServer(app, async (baseUrl) => {
    const expectations = [
      ["All", ["past-event", "today-event", "future-event"]],
      ["Upcoming", ["today-event", "future-event"]],
      ["Completed", ["past-event"]],
    ];

    for (const [status, expectedIds] of expectations) {
      const response = await fetch(
        `${baseUrl}/events/getevents?calculatedStatus=${status}`
      );
      const payload = await response.json();

      assert.equal(response.status, 200);
      assert.deepEqual(
        payload.data.map((event) => event._id),
        expectedIds
      );
      assert.ok(payload.data.every((event) => event.calculatedStatus));
    }

    const invalidFilter = await fetch(
      `${baseUrl}/events/getevents?calculatedStatus=Ongoing`
    );
    assert.equal(invalidFilter.status, 400);

    const singleEvent = await fetch(
      `${baseUrl}/events/get/today-event`
    );
    const singlePayload = await singleEvent.json();
    assert.equal(singleEvent.status, 200);
    assert.equal(singlePayload.data.calculatedStatus, "Upcoming");
    assert.equal(singlePayload.data.status, "Upcoming");
    assert.equal(events[1].calculatedStatus, undefined);
    assert.equal(events[1].status, undefined);
  });
});
