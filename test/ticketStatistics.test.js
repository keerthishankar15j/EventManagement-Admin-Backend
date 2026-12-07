const assert = require("node:assert/strict");
const http = require("node:http");
const jwt = require("jsonwebtoken");
const test = require("node:test");
const express = require("express");

const EventModel = require("../src/Model/EventModel");
const BookingModel = require("../src/Model/AdminBookingModel");
const EventRouter = require("../src/Router/EventRouter");
const {
  createTicketStatisticsController,
  getConfirmedBookingStatistics,
  getConfirmedBookedTicketCounts,
} = require("../src/Controller/TicketStatisticsController");

const createResponse = () => ({
  statusCode: 200,
  payload: undefined,
  status(statusCode) {
    this.statusCode = statusCode;
    return this;
  },
  json(payload) {
    this.payload = payload;
    return this;
  },
});

const createEventQuery = (events) => ({
  select() {
    return this;
  },
  sort() {
    return this;
  },
  lean: async () => events,
});

const withServer = async (app, callback) => {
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

test("capacity field rejects fractional ticket counts", async () => {
  const validationError = await new EventModel({
    name: "Test Event",
    organizer: "Test Organizer",
    date: "2026-12-06",
    time: "12:00",
    location: "Test Location",
    description: "Test event",
    category: "Technology",
    tickets: 2.5,
    ticketPrice: 10,
    image: "data:image/png;base64,AA==",
  }).validate().then(
    () => null,
    (error) => error
  );

  assert.ok(validationError?.errors.tickets);
  assert.match(validationError.errors.tickets.message, /positive integer/);
});

test("confirmed booking aggregation sums ticket quantities and excludes other states", async () => {
  let pipeline;
  const counts = await getConfirmedBookedTicketCounts("event-1", {
    BookingModel: {
      aggregate: async (value) => {
        pipeline = value;
        return [{ _id: "event-1", bookedTickets: 5 }];
      },
    },
  });

  assert.deepEqual(pipeline[0].$match, {
    status: "Confirmed",
    eventId: "event-1",
    numberOfTickets: { $type: "number", $gt: 0 },
  });
  assert.deepEqual(pipeline[1], {
    $match: {
      $expr: {
        $eq: ["$numberOfTickets", { $trunc: "$numberOfTickets" }],
      },
    },
  });
  assert.deepEqual(pipeline[3].$group, {
    _id: {
      $ifNull: ["$sourceBookingId", "$_id"],
    },
    eventId: { $first: "$eventId" },
    numberOfTickets: { $first: "$numberOfTickets" },
    totalAmount: { $first: "$totalAmount" },
  });
  assert.equal(counts.get("event-1"), 5);
});

test("ticket statistics merge source and synchronized bookings without duplicates", async () => {
  const sourceRows = [
    {
      _id: "source-one",
      eventId: "event-one",
      numberOfTickets: 1,
      totalAmount: 10,
    },
    {
      _id: "source-two-a",
      eventId: "event-two",
      numberOfTickets: 1,
      totalAmount: 10,
    },
    {
      _id: "source-two-b",
      eventId: "event-two",
      numberOfTickets: 1,
      totalAmount: 10,
    },
    {
      _id: "source-three",
      eventId: "event-three",
      numberOfTickets: 3,
      totalAmount: 30,
    },
    {
      _id: "source-full",
      eventId: "event-full",
      numberOfTickets: 5,
      totalAmount: 50,
    },
  ];

  const statistics = await getConfirmedBookingStatistics(undefined, {
    TicketCollection: {
      aggregate: () => ({
        toArray: async () => sourceRows,
      }),
    },
    BookingModel: {
      aggregate: async () => [
        {
          _id: "source-one",
          eventId: "event-one",
          numberOfTickets: 1,
          totalAmount: 10,
        },
      ],
    },
  });

  assert.deepEqual(statistics.get("event-one"), {
    bookedTickets: 1,
    bookedRevenue: 10,
  });
  assert.deepEqual(statistics.get("event-two"), {
    bookedTickets: 2,
    bookedRevenue: 20,
  });
  assert.deepEqual(statistics.get("event-three"), {
    bookedTickets: 3,
    bookedRevenue: 30,
  });
  assert.deepEqual(statistics.get("event-full"), {
    bookedTickets: 5,
    bookedRevenue: 50,
  });
  assert.equal(statistics.has("event-cancelled"), false);
});

test("ticket statistics return remaining tickets and actual confirmed revenue", async () => {
  const sourceRows = [
    {
      _id: "source-one",
      eventId: "event-one",
      numberOfTickets: 1,
      totalAmount: 10,
    },
    {
      _id: "source-full",
      eventId: "event-full",
      numberOfTickets: 5,
      totalAmount: 50,
    },
  ];
  const controller = createTicketStatisticsController({
    EventModel: {
      find: () =>
        createEventQuery([
          {
            _id: "event-one",
            name: "Code Clash",
            tickets: 5,
            ticketPrice: 10,
          },
          {
            _id: "event-full",
            name: "Sold Out Event",
            tickets: 5,
            ticketPrice: 10,
          },
        ]),
    },
    TicketCollection: {
      aggregate: () => ({
        toArray: async () => sourceRows,
      }),
    },
    BookingModel: {
      aggregate: async () => [],
    },
  });
  const response = createResponse();

  await controller.getTicketStatistics({}, response);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.payload.data[0], {
    eventId: "event-one",
    eventName: "Code Clash",
    totalTickets: 5,
    bookedTickets: 1,
    remainingTickets: 4,
    ticketPrice: 10,
    ticketPriceStatus: "available",
    totalTicketValue: 50,
    bookedRevenue: 10,
    availabilityStatus: "Available",
  });
  assert.equal(response.payload.data[1].remainingTickets, 0);
  assert.equal(response.payload.data[1].bookedTickets, 5);
  assert.equal(response.payload.data[1].bookedRevenue, 50);
  assert.equal(response.payload.data[1].availabilityStatus, "Sold Out");
});

test("ticket statistics calculate per-event and dashboard totals from confirmed quantities", async () => {
  const controller = createTicketStatisticsController({
    EventModel: {
      find: () =>
        createEventQuery([
          {
            _id: "event-1",
            name: "Tech Fest",
            tickets: 20,
            ticketPrice: 15,
          },
          {
            _id: "event-2",
            name: "Workshop",
            tickets: 10,
            ticketPrice: 0,
          },
        ]),
    },
    BookingModel: {
      aggregate: async () => [
        {
          _id: "event-1",
          bookedTickets: 18,
          bookedRevenue: 270,
        },
        {
          _id: "event-2",
          bookedTickets: 12,
          bookedRevenue: 0,
        },
      ],
    },
  });
  const response = createResponse();

  await controller.getTicketStatistics({}, response);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.payload.data, [
    {
      eventId: "event-1",
      eventName: "Tech Fest",
      totalTickets: 20,
      bookedTickets: 18,
      remainingTickets: 2,
      ticketPrice: 15,
      ticketPriceStatus: "available",
      totalTicketValue: 300,
      bookedRevenue: 270,
      availabilityStatus: "Available",
    },
    {
      eventId: "event-2",
      eventName: "Workshop",
      totalTickets: 10,
      bookedTickets: 12,
      remainingTickets: 0,
      ticketPrice: 0,
      ticketPriceStatus: "available",
      totalTicketValue: 0,
      bookedRevenue: 0,
      availabilityStatus: "Over Capacity",
    },
  ]);
  assert.deepEqual(response.payload.summary, {
    totalEvents: 2,
    totalTicketCapacity: 30,
    totalBookedTickets: 30,
    totalRemainingTickets: 2,
    totalTicketValue: 300,
    totalConfirmedBookingRevenue: 270,
  });
});

test("missing and invalid prices stay null while an explicit zero remains free", async () => {
  const controller = createTicketStatisticsController({
    EventModel: {
      find: () =>
        createEventQuery([
          { _id: "missing", name: "Missing price", tickets: 10 },
          {
            _id: "null",
            name: "Null price",
            tickets: 10,
            ticketPrice: null,
          },
          {
            _id: "invalid",
            name: "Invalid price",
            tickets: 10,
            ticketPrice: "0",
          },
          {
            _id: "free",
            name: "Free event",
            tickets: 10,
            ticketPrice: 0,
          },
        ]),
    },
    BookingModel: {
      aggregate: async () => [],
    },
  });
  const response = createResponse();

  await controller.getTicketStatistics({}, response);

  assert.equal(response.statusCode, 200);
  for (const event of response.payload.data.slice(0, 3)) {
    assert.equal(event.ticketPrice, null);
    assert.equal(event.ticketPriceStatus, "unavailable");
    assert.equal(event.totalTicketValue, null);
    assert.equal(event.bookedRevenue, null);
  }
  assert.equal(response.payload.data[3].ticketPrice, 0);
  assert.equal(response.payload.data[3].totalTicketValue, 0);
  assert.equal(response.payload.data[3].bookedRevenue, 0);
  assert.equal(response.payload.summary.totalTicketValue, null);
  assert.equal(
    response.payload.summary.totalConfirmedBookingRevenue,
    null
  );
});

test("ticket statistics route requires Admin authentication", async (t) => {
  const secret = "test-only-admin-secret-for-ticket-statistics";
  const previousSecret = process.env.JWT_SECRET;
  const originalFind = EventModel.find;
  const originalAggregate = BookingModel.aggregate;
  process.env.JWT_SECRET = secret;
  EventModel.find = () =>
    createEventQuery([
      {
        _id: "event-route-test",
        name: "Route test event",
        tickets: 5,
        ticketPrice: 20,
      },
    ]);
  BookingModel.aggregate = async () => [
    {
      _id: "source-route-test",
      eventId: "event-route-test",
      numberOfTickets: 2,
      totalAmount: 40,
    },
  ];
  t.after(() => {
    if (previousSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = previousSecret;
    }
    EventModel.find = originalFind;
    BookingModel.aggregate = originalAggregate;
  });

  const app = express();
  app.use("/events", EventRouter);
  const token = jwt.sign(
    {
      id: "admin-123",
      email: "admin@example.com",
      role: "admin",
    },
    secret,
    { expiresIn: "5m" }
  );
  await withServer(app, async (baseUrl) => {
    const unauthenticated = await fetch(
      `${baseUrl}/events/ticket-statistics`
    );
    assert.equal(unauthenticated.status, 401);

    const invalidToken = await fetch(
      `${baseUrl}/events/ticket-statistics`,
      { headers: { Authorization: "Bearer invalid-token" } }
    );
    assert.equal(invalidToken.status, 401);

    const authorized = await fetch(
      `${baseUrl}/events/ticket-statistics`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    assert.equal(authorized.status, 200);
    const payload = await authorized.json();
    assert.equal(payload.data[0].bookedTickets, 2);
    assert.equal(payload.data[0].bookedRevenue, 40);
  });
});

test("ticket statistics use the existing Event and AdminBooking collections", () => {
  assert.equal(EventModel.collection.collectionName, "events");
  assert.equal(BookingModel.collection.collectionName, "adminbookings");
});

test("event capacity cannot be reduced below confirmed booking quantities", async (t) => {
  const secret = "test-only-admin-secret-for-event-capacity";
  const previousSecret = process.env.JWT_SECRET;
  const originalFindById = EventModel.findById;
  const originalAggregate = BookingModel.aggregate;
  let saveCalls = 0;
  const event = {
    _id: "event-capacity-test",
    tickets: 20,
    ticketPrice: 10,
    async save() {
      saveCalls += 1;
      return this;
    },
    toObject() {
      return { ...this };
    },
  };
  process.env.JWT_SECRET = secret;
  EventModel.findById = async () => event;
  BookingModel.aggregate = async () => [
    {
      _id: "source-capacity-test",
      eventId: "event-capacity-test",
      numberOfTickets: 8,
      totalAmount: 80,
    },
  ];

  t.after(() => {
    if (previousSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = previousSecret;
    }
    EventModel.findById = originalFindById;
    BookingModel.aggregate = originalAggregate;
  });

  const app = express();
  app.use(express.json());
  app.use("/events", EventRouter);
  const token = jwt.sign(
    {
      id: "admin-123",
      email: "admin@example.com",
      role: "admin",
    },
    secret,
    { expiresIn: "5m" }
  );

  await withServer(app, async (baseUrl) => {
    const response = await fetch(
      `${baseUrl}/events/update/event-capacity-test`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ tickets: 7 }),
      }
    );
    assert.equal(response.status, 409);
    assert.match(
      (await response.json()).message,
      /cannot be reduced below confirmed bookings/
    );
    assert.equal(saveCalls, 0);
    assert.equal(event.tickets, 20);
  });
});
