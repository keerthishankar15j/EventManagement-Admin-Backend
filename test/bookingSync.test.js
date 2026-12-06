const assert = require("node:assert/strict");
const http = require("node:http");
const test = require("node:test");
const express = require("express");

const AdminBookingModel = require("../src/Model/AdminBookingModel");
const bookingRouter = require("../src/Router/BookingRouter");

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
        sendConfirmationEmail: false,
      }),
    });
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(payload.success, true);
    assert.equal(payload.emailSent, false);
    assert.equal(payload.emailError, undefined);
  });
});
