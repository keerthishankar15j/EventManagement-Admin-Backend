const assert = require("node:assert/strict");
const http = require("node:http");
const test = require("node:test");
const express = require("express");
const jwt = require("jsonwebtoken");
const nodemailer = require("nodemailer");

const AdminBookingModel = require("../src/Model/AdminBookingModel");
const bookingRouter = require("../src/Router/BookingRouter");

test("Admin booking schema retains booking person and extra attendee registration fields", async () => {
  const booking = new AdminBookingModel({
    sourceBookingId: "67a123456789012345678901",
    bookingId: "67a123456789012345678901",
    userName: "Account Holder",
    userEmail: "holder@example.test",
    userPhone: "555-0100",
    bookedBy: {
      userId: "67a123456789012345678904",
      name: "Account Holder",
      email: "holder@example.test",
      phone: "555-0100",
    },
    eventName: "Sample event",
    numberOfTickets: 3,
    ticketQuantity: 3,
    attendees: [
      {
        name: "Attendee One",
        email: "one@example.test",
        phone: "555-0101",
        mealPreference: "vegan",
      },
    ],
  });

  await booking.validate();
  assert.equal(booking.attendees[0].mealPreference, "vegan");
  assert.equal(booking.bookedBy.phone, "555-0100");
  assert.equal(booking.ticketQuantity, 3);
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

const getAdminAuthorization = (t) => {
  const previousJwtSecret = process.env.JWT_SECRET;
  const jwtSecret = "test-admin-jwt-secret";
  process.env.JWT_SECRET = jwtSecret;
  t.after(() => {
    if (previousJwtSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = previousJwtSecret;
    }
  });

  const token = jwt.sign(
    {
      id: "67a123456789012345678904",
      email: "admin@example.test",
      role: "admin",
    },
    jwtSecret,
    { expiresIn: "1h" }
  );
  return `Bearer ${token}`;
};

test("booking sync updates an existing Admin record without replacing email delivery state", async (t) => {
  const previousSyncSecret = process.env.BOOKING_SYNC_SECRET;
  process.env.BOOKING_SYNC_SECRET = "test-sync-secret";

  t.after(() => {
    if (previousSyncSecret === undefined) {
      delete process.env.BOOKING_SYNC_SECRET;
    } else {
      process.env.BOOKING_SYNC_SECRET = previousSyncSecret;
    }
  });

  let saved = false;
  const existingBooking = {
    _id: "67a123456789012345678903",
    sourceBookingId: "67a123456789012345678901",
    emailSent: true,
    set(data) {
      Object.assign(this, data);
    },
    async save() {
      saved = true;
    },
  };
  t.mock.method(AdminBookingModel, "findOne", async () => existingBooking);

  const app = express();
  app.use(express.json());
  app.use("/bookings", bookingRouter);

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/bookings/store`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-booking-sync-secret": "test-sync-secret",
      },
      body: JSON.stringify({
        sourceBookingId: existingBooking.sourceBookingId,
        userName: "Guest",
        userEmail: "guest@example.test",
        eventId: "67a123456789012345678902",
        eventName: "Sample event",
        eventDate: "2027-10-25",
        numberOfTickets: 2,
        totalAmount: 200,
        status: "Cancelled",
        sendConfirmationEmail: false,
      }),
    });
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(payload.success, true);
    assert.equal(payload.booking.numberOfTickets, 2);
    assert.equal(payload.booking.status, "Cancelled");
    assert.equal(payload.booking.emailSent, true);
    assert.equal(saved, true);
  });
});

test("sync-only requests do not send confirmation emails for confirmed bookings", async (t) => {
  const previousSyncSecret = process.env.BOOKING_SYNC_SECRET;
  process.env.BOOKING_SYNC_SECRET = "test-sync-secret";

  t.after(() => {
    if (previousSyncSecret === undefined) {
      delete process.env.BOOKING_SYNC_SECRET;
    } else {
      process.env.BOOKING_SYNC_SECRET = previousSyncSecret;
    }
  });

  const existingBooking = {
    _id: "67a123456789012345678903",
    emailSent: false,
    status: "Confirmed",
    set(data) {
      Object.assign(this, data);
    },
    async save() {},
  };
  t.mock.method(AdminBookingModel, "findOne", async () => existingBooking);

  const app = express();
  app.use(express.json());
  app.use("/bookings", bookingRouter);

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/bookings/store`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-booking-sync-secret": "test-sync-secret",
      },
      body: JSON.stringify({
        sourceBookingId: "67a123456789012345678901",
        userName: "Guest",
        userEmail: "guest@example.test",
        eventId: "67a123456789012345678902",
        eventName: "Sample event",
        eventDate: "2027-10-25",
        numberOfTickets: 2,
        totalAmount: 200,
        status: "Confirmed",
      }),
    });
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(payload.success, true);
    assert.equal(payload.emailSent, false);
    assert.equal(payload.emailError, undefined);
  });
});

test("repeat sync stores all attendee fields and does not send another confirmation email", async (t) => {
  const previousSyncSecret = process.env.BOOKING_SYNC_SECRET;
  process.env.BOOKING_SYNC_SECRET = "test-sync-secret";
  const originalCreateTransport = nodemailer.createTransport;
  let emailSendCount = 0;
  nodemailer.createTransport = () => ({
    sendMail: async () => {
      emailSendCount += 1;
      return {};
    },
  });

  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
    if (previousSyncSecret === undefined) {
      delete process.env.BOOKING_SYNC_SECRET;
    } else {
      process.env.BOOKING_SYNC_SECRET = previousSyncSecret;
    }
  });

  const existingBooking = {
    _id: "67a123456789012345678903",
    emailSent: false,
    status: "Confirmed",
    attendees: [],
    set(data) {
      Object.assign(this, data);
    },
    async save() {},
  };
  t.mock.method(AdminBookingModel, "findOne", async () => existingBooking);

  const app = express();
  app.use(express.json());
  app.use("/bookings", bookingRouter);

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/bookings/store`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-booking-sync-secret": "test-sync-secret",
      },
      body: JSON.stringify({
        sourceBookingId: "67a123456789012345678901",
        userName: "Account Holder",
        userEmail: "holder@example.test",
        userPhone: "555-0100",
        eventId: "67a123456789012345678902",
        eventName: "Sample event",
        numberOfTickets: 3,
        paymentStatus: "Paid",
        attendees: [
          { name: "Attendee One", email: "one@example.test", phone: "555-0101", meal: "vegan" },
          { name: "Attendee Two", email: "two@example.test", phone: "555-0102", meal: "vegetarian" },
          { name: "Attendee Three", email: "three@example.test", phone: "555-0103", meal: "none" },
        ],
      }),
    });
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(payload.booking.bookedBy.name, "Account Holder");
    assert.equal(payload.booking.bookedBy.phone, "555-0100");
    assert.equal(payload.booking.attendees.length, 3);
    assert.equal(payload.booking.attendees[1].meal, "vegetarian");
    assert.equal(payload.booking.ticketQuantity, 3);
    assert.equal(payload.booking.paymentStatus, "Paid");
    assert.equal(payload.emailSent, false);
    assert.equal(emailSendCount, 0);
  });
});

test("single booking details returns every attendee and indicates legacy attendee gaps", async (t) => {
  const authorization = getAdminAuthorization(t);
  const booking = {
    _id: "67a123456789012345678903",
    sourceBookingId: "67a123456789012345678901",
    userId: "67a123456789012345678904",
    userName: "Account Holder",
    userEmail: "holder@example.test",
    userPhone: "555-0100",
    eventId: "67a123456789012345678902",
    eventName: "Sample event",
    numberOfTickets: 3,
    paymentStatus: "Paid",
    status: "Confirmed",
    bookingDate: "2026-12-01T10:00:00.000Z",
    emailSent: true,
    attendees: [
      { name: "Attendee One", email: "one@example.test", phone: "555-0101" },
      { name: "Attendee Two", email: "two@example.test", phone: "555-0102" },
      { name: "Attendee Three", email: "three@example.test", phone: "555-0103" },
    ],
  };
  t.mock.method(AdminBookingModel, "findOne", () => ({
    lean: async () => booking,
  }));

  const app = express();
  app.use("/bookings", bookingRouter);

  await withServer(app, async (baseUrl) => {
    const response = await fetch(
      `${baseUrl}/bookings/by-booking-id/${booking.sourceBookingId}`,
      { headers: { Authorization: authorization } }
    );
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(payload.booking.bookedBy.name, "Account Holder");
    assert.equal(payload.booking.attendees.length, 3);
    assert.equal(payload.booking.ticketQuantity, 3);
    assert.equal(payload.booking.attendeeInformationStatus, "available");
    assert.equal(payload.booking.attendeeInformationComplete, true);
    assert.equal(payload.booking.paymentStatus, "Paid");
    assert.equal(payload.booking.bookingStatus, "Confirmed");
    assert.equal(payload.booking.confirmationEmailStatus, "sent");
    assert.equal(payload.booking.attendeeInformationAvailable, true);
  });
});

test("single booking details identifies legacy records without attendee information", async (t) => {
  const authorization = getAdminAuthorization(t);
  const booking = {
    _id: "67a123456789012345678903",
    sourceBookingId: "67a123456789012345678901",
    userName: "Account Holder",
    userEmail: "holder@example.test",
    numberOfTickets: 2,
    status: "Confirmed",
  };
  t.mock.method(AdminBookingModel, "findOne", () => ({
    lean: async () => booking,
  }));

  const app = express();
  app.use("/bookings", bookingRouter);

  await withServer(app, async (baseUrl) => {
    const response = await fetch(
      `${baseUrl}/bookings/by-booking-id/${booking.sourceBookingId}`,
      { headers: { Authorization: authorization } }
    );
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(payload.booking.attendees, []);
    assert.equal(payload.booking.attendeeInformationAvailable, false);
    assert.equal(payload.booking.attendeeInformationStatus, "missing");
    assert.equal(payload.booking.attendeeInformationComplete, false);
    assert.equal(payload.booking.bookedBy.name, "Account Holder");
  });
});

test("event-wise endpoint groups booking records and ticket totals by event", async (t) => {
  const authorization = getAdminAuthorization(t);
  const booking = {
    _id: "67a123456789012345678903",
    sourceBookingId: "67a123456789012345678901",
    eventId: "67a123456789012345678902",
    eventName: "Sample event",
    numberOfTickets: 3,
    status: "Confirmed",
    attendees: [{ name: "First" }, { name: "Second" }, { name: "Third" }],
  };
  t.mock.method(AdminBookingModel, "aggregate", async () => [
    {
      metadata: [{ totalEvents: 1 }],
      events: [
        {
          _id: booking.eventId,
          name: "Sample event",
          totalBookingRecords: 1,
          totalTickets: 3,
        },
      ],
    },
  ]);
  t.mock.method(AdminBookingModel, "find", () => ({
    sort() {
      return this;
    },
    lean: async () => [booking],
  }));

  const app = express();
  app.use("/bookings", bookingRouter);

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/bookings/by-event`, {
      headers: { Authorization: authorization },
    });
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(payload.events[0].eventId, booking.eventId);
    assert.equal(payload.events[0].totalBookingRecords, 1);
    assert.equal(payload.events[0].totalTickets, 3);
    assert.equal(payload.events[0].bookings[0].attendees.length, 3);
  });
});

test("booking search applies filters and returns bounded pagination metadata", async (t) => {
  const authorization = getAdminAuthorization(t);
  let capturedFilter;
  let capturedSkip;
  let capturedLimit;
  const booking = {
    _id: "67a123456789012345678903",
    sourceBookingId: "67a123456789012345678901",
    eventId: "67a123456789012345678902",
    userName: "Account Holder",
    userEmail: "holder@example.test",
    numberOfTickets: 2,
    status: "Confirmed",
    paymentStatus: "Paid",
    attendees: [{ name: "One" }, { name: "Two" }],
  };
  t.mock.method(AdminBookingModel, "find", (filter) => {
    capturedFilter = filter;
    return {
      sort() {
        return this;
      },
      skip(value) {
        capturedSkip = value;
        return this;
      },
      limit(value) {
        capturedLimit = value;
        return this;
      },
      lean: async () => [booking],
    };
  });
  t.mock.method(AdminBookingModel, "countDocuments", async () => 11);

  const app = express();
  app.use("/bookings", bookingRouter);

  await withServer(app, async (baseUrl) => {
    const response = await fetch(
      `${baseUrl}/bookings/search?eventId=${booking.eventId}&bookingStatus=Confirmed&paymentStatus=Paid&customerName=holder&email=example.test&page=2&limit=5`,
      { headers: { Authorization: authorization } }
    );
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(capturedFilter.status, "Confirmed");
    assert.equal(capturedFilter.paymentStatus, "Paid");
    assert.equal(capturedFilter.userName.$regex, "holder");
    assert.equal(capturedFilter.userEmail.$regex, "example\\.test");
    assert.equal(capturedSkip, 5);
    assert.equal(capturedLimit, 5);
    assert.equal(payload.total, 11);
    assert.equal(payload.totalPages, 3);
    assert.equal(payload.bookings[0].attendees.length, 2);
  });
});
