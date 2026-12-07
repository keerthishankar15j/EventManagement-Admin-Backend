const assert = require("node:assert/strict");
const http = require("node:http");
const test = require("node:test");
const express = require("express");
const jwt = require("jsonwebtoken");
const nodemailer = require("nodemailer");

const AdminBookingModel = require("../src/Model/AdminBookingModel");
const bookingRouter = require("../src/Router/BookingRouter");

test("Admin booking schema retains the User booking shape and unmodeled registration data", async () => {
  const booking = new AdminBookingModel({
    sourceBookingId: "67a123456789012345678901",
    userId: "67a123456789012345678904",
    userName: "Account Holder",
    userEmail: "holder@example.test",
    eventId: "67a123456789012345678902",
    eventName: "Sample event",
    numberOfTickets: 3,
    attendees: [
      {
        name: "Attendee One",
        email: "one@example.test",
        phone: "555-0101",
        seatNumber: "A1",
        registrationAnswer: "vegan",
      },
    ],
    extensionData: { flag: "preserve" },
  });

  await booking.validate();
  assert.equal(booking.attendees[0].registrationAnswer, "vegan");
  assert.deepEqual(booking.extensionData, { flag: "preserve" });

  const legacyBooking = new AdminBookingModel({
    sourceBookingId: "67a123456789012345678905",
    userName: "Legacy User",
    userEmail: "legacy@example.test",
    eventName: "Old event",
    numberOfTickets: 1,
  });
  assert.equal(legacyBooking.attendees, undefined);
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

test("store accepts the verified User booking shape and GET all returns it unchanged", async (t) => {
  const previousSyncSecret = process.env.BOOKING_SYNC_SECRET;
  const previousEmailUser = process.env.EMAIL_USER;
  const previousEmailPass = process.env.EMAIL_PASS;
  process.env.BOOKING_SYNC_SECRET = "test-sync-secret";
  process.env.EMAIL_USER = "mailer@example.test";
  process.env.EMAIL_PASS = "test-mailer-password-auto";
  const authorization = getAdminAuthorization(t);
  const sourceBookingId = "67a123456789012345678901";
  let createdBooking;
  let createCount = 0;
  let emailSendCount = 0;
  const originalCreateTransport = nodemailer.createTransport;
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
    if (previousEmailUser === undefined) {
      delete process.env.EMAIL_USER;
    } else {
      process.env.EMAIL_USER = previousEmailUser;
    }
    if (previousEmailPass === undefined) {
      delete process.env.EMAIL_PASS;
    } else {
      process.env.EMAIL_PASS = previousEmailPass;
    }
  });

  t.mock.method(AdminBookingModel, "findOne", async () => createdBooking || null);
  t.mock.method(AdminBookingModel, "findById", async () => null);
  t.mock.method(AdminBookingModel, "create", async (data) => {
    createCount += 1;
    createdBooking = {
      ...data,
      _id: "67a123456789012345678903",
      set(values) {
        Object.assign(this, values);
      },
      async save() {},
    };
    return createdBooking;
  });
  t.mock.method(AdminBookingModel, "findOneAndUpdate", async (filter) => {
    if (!createdBooking || createdBooking.emailSent === true) {
      return null;
    }
    createdBooking.emailDeliveryStatus = "sending";
    return createdBooking;
  });
  t.mock.method(AdminBookingModel, "find", () => ({
    sort() {
      return this;
    },
    lean: async () => [createdBooking],
  }));

  const app = express();
  app.use(express.json());
  app.use("/bookings", bookingRouter);

  await withServer(app, async (baseUrl) => {
    const storeResponse = await fetch(`${baseUrl}/bookings/store`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-booking-sync-secret": "test-sync-secret",
      },
      body: JSON.stringify({
        _id: sourceBookingId,
        sourceBookingId,
        userId: "67a123456789012345678904",
        userName: "Account Holder",
        userEmail: "holder@example.test",
        eventId: "67a123456789012345678902",
        eventName: "Sample event",
        eventDate: "2026-12-01",
        eventTime: "18:00",
        eventLocation: "Main Hall",
        eventCategory: "Music",
        ticketPrice: 100,
        numberOfTickets: 3,
        attendees: [
          { name: "One", email: "one@example.test", phone: "555-0101", seatNumber: "A1", customAnswer: "alpha" },
          { name: "Two", email: "two@example.test", phone: "555-0102", seatNumber: "A2", customAnswer: "beta" },
          { name: "Three", email: "three@example.test", phone: "555-0103", seatNumber: "A3", customAnswer: "gamma" },
        ],
        totalAmount: 300,
        bookingDate: "2026-11-30T12:00:00.000Z",
        status: "Confirmed",
        emailSent: false,
        __v: 0,
        sendConfirmationEmail: true,
      }),
    });
    const storePayload = await storeResponse.json();

    assert.equal(storeResponse.status, 201);
    assert.equal(storePayload.booking.sourceBookingId, sourceBookingId);
    assert.equal(createdBooking._id, "67a123456789012345678903");
    assert.equal(createdBooking.__v, undefined);
    assert.equal(createdBooking.sendConfirmationEmail, undefined);
    assert.equal(createdBooking.attendees.length, 3);
    assert.equal(createdBooking.attendees[2].customAnswer, "gamma");
    assert.equal(createdBooking.emailSent, true);
    assert.equal(createdBooking.emailDeliveryStatus, "sent");
    assert.equal(emailSendCount, 1);

    const duplicateResponse = await fetch(`${baseUrl}/bookings/store`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-booking-sync-secret": "test-sync-secret",
      },
      body: JSON.stringify({
        sourceBookingId,
        attendees: [
          { name: "Updated One", email: "updated@example.test", phone: "555-0199" },
        ],
        sendConfirmationEmail: true,
      }),
    });
    const duplicatePayload = await duplicateResponse.json();
    assert.equal(duplicateResponse.status, 200);
    assert.equal(duplicatePayload.alreadyExists, true);
    assert.equal(createCount, 1);
    assert.equal(createdBooking.attendees.length, 1);
    assert.equal(createdBooking.attendees[0].name, "Updated One");
    assert.equal(emailSendCount, 1);

    const getAllResponse = await fetch(`${baseUrl}/bookings/getbookings`, {
      headers: { Authorization: authorization },
    });
    const getAllPayload = await getAllResponse.json();

    assert.equal(getAllResponse.status, 200);
    assert.equal(getAllPayload.count, 1);
    assert.equal(getAllPayload.bookings[0].attendees.length, 1);
    assert.equal(getAllPayload.bookings[0].userName, "Account Holder");
    assert.equal(emailSendCount, 1);
  });
});

test("partial repeat sync preserves omitted attendees and unmodeled data; explicit attendee updates replace the array", async (t) => {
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
    sourceBookingId: "67a123456789012345678901",
    userName: "Account Holder",
    userEmail: "holder@example.test",
    eventName: "Sample event",
    numberOfTickets: 2,
    status: "Confirmed",
    emailSent: true,
    extensionData: { flag: "kept" },
    attendees: [
      { name: "Original One", email: "one@example.test", phone: "555-0101" },
      { name: "Original Two", email: "two@example.test", phone: "555-0102" },
    ],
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
    const postSync = (data) =>
      fetch(`${baseUrl}/bookings/store`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-booking-sync-secret": "test-sync-secret",
        },
        body: JSON.stringify({
          sourceBookingId: existingBooking.sourceBookingId,
          ...data,
        }),
      });

    let response = await postSync({ status: "Cancelled" });
    assert.equal(response.status, 200);
    assert.equal(existingBooking.attendees.length, 2);
    assert.equal(existingBooking.extensionData.flag, "kept");
    assert.equal(existingBooking.status, "Cancelled");
    assert.equal(existingBooking.emailSent, true);

    response = await postSync({
      status: "Confirmed",
      attendees: [
        { name: "Updated One", email: "updated@example.test", phone: "555-0199" },
      ],
    });
    assert.equal(response.status, 200);
    assert.equal(existingBooking.attendees.length, 1);
    assert.equal(existingBooking.attendees[0].name, "Updated One");
    assert.equal(existingBooking.extensionData.flag, "kept");
    assert.equal(existingBooking.status, "Confirmed");

    response = await postSync({ status: "Cancelled" });
    assert.equal(response.status, 200);
    assert.equal(existingBooking.attendees.length, 1);
    assert.equal(existingBooking.attendees[0].name, "Updated One");

    response = await postSync({ attendees: [] });
    assert.equal(response.status, 200);
    assert.deepEqual(existingBooking.attendees, []);
  });
});

test("repeat sync updates attendees and does not send another confirmation email", async (t) => {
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
        eventId: "67a123456789012345678902",
        eventName: "Sample event",
        numberOfTickets: 3,
        extensionData: { flag: "preserve" },
        attendees: [
          { name: "Attendee One", email: "one@example.test", phone: "555-0101", registrationAnswer: "vegan" },
          { name: "Attendee Two", email: "two@example.test", phone: "555-0102", registrationAnswer: "vegetarian" },
          { name: "Attendee Three", email: "three@example.test", phone: "555-0103", registrationAnswer: "none" },
        ],
      }),
    });
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(payload.booking.attendees.length, 3);
    assert.equal(payload.booking.attendees[1].registrationAnswer, "vegetarian");
    assert.deepEqual(payload.booking.extensionData, { flag: "preserve" });
    assert.equal(payload.emailSent, false);
    assert.equal(emailSendCount, 0);
  });
});

test("Admin single-booking GET returns the stored document without dropping fields", async (t) => {
  const authorization = getAdminAuthorization(t);
  const booking = {
    _id: "67a123456789012345678903",
    sourceBookingId: "67a123456789012345678901",
    userId: "67a123456789012345678904",
    userName: "Account Holder",
    userEmail: "holder@example.test",
    eventId: "67a123456789012345678902",
    eventName: "Sample event",
    numberOfTickets: 3,
    extensionData: { flag: "preserve" },
    status: "Confirmed",
    bookingDate: "2026-12-01T10:00:00.000Z",
    emailSent: true,
    attendees: [
      { name: "Attendee One", email: "one@example.test", phone: "555-0101", registrationAnswer: "one" },
      { name: "Attendee Two", email: "two@example.test", phone: "555-0102", registrationAnswer: "two" },
      { name: "Attendee Three", email: "three@example.test", phone: "555-0103", registrationAnswer: "three" },
    ],
  };
  t.mock.method(AdminBookingModel, "findById", () => ({
    lean: async () => null,
  }));
  t.mock.method(AdminBookingModel, "findOne", () => ({
    lean: async () => booking,
  }));

  const app = express();
  app.use("/bookings", bookingRouter);

  await withServer(app, async (baseUrl) => {
    const response = await fetch(
      `${baseUrl}/bookings/getbooking/${booking.sourceBookingId}`,
      { headers: { Authorization: authorization } }
    );
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(payload.booking.userName, "Account Holder");
    assert.equal(payload.booking.attendees.length, 3);
    assert.equal(payload.booking.attendees[2].registrationAnswer, "three");
    assert.deepEqual(payload.booking.extensionData, { flag: "preserve" });
  });
});

test("Admin single-booking GET leaves absent legacy attendees absent", async (t) => {
  const authorization = getAdminAuthorization(t);
  const booking = {
    _id: "67a123456789012345678903",
    sourceBookingId: "67a123456789012345678901",
    userName: "Account Holder",
    userEmail: "holder@example.test",
    numberOfTickets: 2,
    status: "Confirmed",
  };
  t.mock.method(AdminBookingModel, "findById", () => ({
    lean: async () => booking,
  }));

  const app = express();
  app.use("/bookings", bookingRouter);

  await withServer(app, async (baseUrl) => {
    const response = await fetch(
      `${baseUrl}/bookings/getbooking/${booking._id}`,
      { headers: { Authorization: authorization } }
    );
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(Object.hasOwn(payload.booking, "attendees"), false);
    assert.equal(payload.booking.userName, "Account Holder");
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

test("booking status endpoint retains its existing update behavior", async (t) => {
  const authorization = getAdminAuthorization(t);
  let updatedStatus;
  const booking = {
    _id: "67a123456789012345678903",
    sourceBookingId: "67a123456789012345678901",
    status: "Cancelled",
  };
  t.mock.method(
    AdminBookingModel,
    "findByIdAndUpdate",
    async (id, update, options) => {
      assert.equal(id, booking._id);
      assert.equal(options.runValidators, true);
      updatedStatus = update.status;
      return booking;
    }
  );

  const app = express();
  app.use(express.json());
  app.use("/bookings", bookingRouter);

  await withServer(app, async (baseUrl) => {
    const response = await fetch(
      `${baseUrl}/bookings/status/${booking._id}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: authorization,
        },
        body: JSON.stringify({ status: "Cancelled" }),
      }
    );
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(updatedStatus, "Cancelled");
    assert.equal(payload.booking.status, "Cancelled");
  });
});

test("explicit resend endpoint still sends and records the confirmation email", async (t) => {
  const authorization = getAdminAuthorization(t);
  const previousEmailUser = process.env.EMAIL_USER;
  const previousEmailPass = process.env.EMAIL_PASS;
  const originalCreateTransport = nodemailer.createTransport;
  let emailSendCount = 0;
  process.env.EMAIL_USER = "mailer@example.test";
  process.env.EMAIL_PASS = "test-mailer-password-resend";
  nodemailer.createTransport = () => ({
    sendMail: async () => {
      emailSendCount += 1;
      return { messageId: "test-message-id" };
    },
  });
  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
    if (previousEmailUser === undefined) {
      delete process.env.EMAIL_USER;
    } else {
      process.env.EMAIL_USER = previousEmailUser;
    }
    if (previousEmailPass === undefined) {
      delete process.env.EMAIL_PASS;
    } else {
      process.env.EMAIL_PASS = previousEmailPass;
    }
  });

  const booking = {
    _id: "67a123456789012345678903",
    sourceBookingId: "67a123456789012345678901",
    userName: "Account Holder",
    userEmail: "holder@example.test",
    eventName: "Sample event",
    eventTime: "18:00",
    eventLocation: "Main Hall",
    eventDate: "2026-12-01",
    numberOfTickets: 1,
    totalAmount: 100,
    status: "Confirmed",
    emailSent: false,
    emailDeliveryStatus: "failed",
    attendees: [
      { name: "Attendee One", email: "one@example.test", phone: "555-0101" },
    ],
    async save() {},
  };
  t.mock.method(AdminBookingModel, "findOne", async () => booking);
  t.mock.method(AdminBookingModel, "findOneAndUpdate", async () => {
    booking.emailDeliveryStatus = "sending";
    return booking;
  });

  const app = express();
  app.use(express.json());
  app.use("/bookings", bookingRouter);

  await withServer(app, async (baseUrl) => {
    const response = await fetch(
      `${baseUrl}/bookings/resend-confirmation/${booking.sourceBookingId}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: authorization,
        },
        body: JSON.stringify({ sourceBookingId: booking.sourceBookingId }),
      }
    );
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(payload.emailSent, true);
    assert.equal(booking.emailSent, true);
    assert.equal(emailSendCount, 1);
  });
});
