const assert = require("node:assert/strict");
const http = require("node:http");
const test = require("node:test");
const express = require("express");

const EventModel = require("../src/Model/EventModel");
const EventRouter = require("../src/Router/EventRouter");
const {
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

test("event status follows IST date boundaries and start time", () => {
  const event = {
    date: "2026-12-07",
    time: "10:00",
  };

  assert.equal(
    calculateEventStatus(event, new Date("2026-12-06T18:29:00Z")),
    "Upcoming"
  );
  assert.equal(
    calculateEventStatus(event, new Date("2026-12-07T03:30:00Z")),
    "Upcoming"
  );
  assert.equal(
    calculateEventStatus(event, new Date("2026-12-07T04:30:00Z")),
    "Ongoing"
  );
  assert.equal(
    calculateEventStatus(event, new Date("2026-12-07T11:30:00Z")),
    "Ongoing"
  );
  assert.equal(
    calculateEventStatus(event, new Date("2026-12-07T18:30:00Z")),
    "Completed"
  );
  assert.equal(
    calculateEventStatus(
      { date: "2026-12-06", time: "10:00" },
      new Date("2026-12-06T18:31:00Z")
    ),
    "Completed"
  );
});

test("event status is independent of the server timezone and accepts legacy date/time formats", (t) => {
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
      { date: "07/12/2026", time: "10:00 AM" },
      new Date("2026-12-07T04:30:00Z")
    ),
    "Ongoing"
  );
  assert.equal(
    calculateEventStatus(
      { date: "2026-12-08", time: "00:00" },
      new Date("2026-12-07T18:30:00Z")
    ),
    "Ongoing"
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
      ["Upcoming", ["future-event"]],
      ["Ongoing", ["today-event"]],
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
      `${baseUrl}/events/getevents?calculatedStatus=Cancelled`
    );
    assert.equal(invalidFilter.status, 400);

    const singleEvent = await fetch(
      `${baseUrl}/events/get/today-event`
    );
    const singlePayload = await singleEvent.json();
    assert.equal(singleEvent.status, 200);
    assert.equal(singlePayload.data.calculatedStatus, "Ongoing");
    assert.equal(events[1].calculatedStatus, undefined);
  });
});
