const mongoose = require("mongoose");

// =====================================================
// ATTENDEE SCHEMA
// =====================================================

const AttendeeSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      trim: true,
    },

    email: {
      type: String,
      trim: true,
      lowercase: true,
    },

    phone: {
      type: String,
      trim: true,
    },

    seatNumber: {
      type: String,
      default: "",
      trim: true,
    },
  },
  {
    _id: true,
    strict: false,
  }
);

const BookedBySchema = new mongoose.Schema(
  {
    userId: {
      type: String,
      default: "",
      trim: true,
    },
    name: {
      type: String,
      default: "",
      trim: true,
    },
    email: {
      type: String,
      default: "",
      trim: true,
      lowercase: true,
    },
    phone: {
      type: String,
      default: "",
      trim: true,
    },
  },
  {
    _id: false,
  }
);

// =====================================================
// ADMIN BOOKING SCHEMA
// =====================================================

const AdminBookingSchema = new mongoose.Schema(
  {
    // =================================================
    // USER BOOKING ID
    // =================================================

    sourceBookingId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      unique: true,
      index: true,
    },

    bookingId: {
      type: String,
      trim: true,
      index: true,
    },

    // =================================================
    // USER DETAILS
    // =================================================

    userId: {
      type: mongoose.Schema.Types.ObjectId,
      required: false,
    },

    userName: {
      type: String,
      required: true,
      trim: true,
    },

    userEmail: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },

    userPhone: {
      type: String,
      default: "",
      trim: true,
    },

    bookedBy: {
      type: BookedBySchema,
      default: undefined,
    },

    // =================================================
    // EVENT DETAILS
    // =================================================

    eventId: {
      type: mongoose.Schema.Types.ObjectId,
      required: false,
    },

    eventName: {
      type: String,
      required: true,
      trim: true,
    },

    eventDate: {
      type: Date,
      required: false,
    },

    eventTime: {
      type: String,
      default: "",
      trim: true,
    },

    eventLocation: {
      type: String,
      default: "",
      trim: true,
    },

    eventCategory: {
      type: String,
      default: "Event",
      trim: true,
    },

    eventImage: {
      type: String,
      default: "",
      trim: true,
    },

    // =================================================
    // TICKET DETAILS
    // =================================================

    ticketPrice: {
      type: Number,
      default: 0,
      min: 0,
    },

    numberOfTickets: {
      type: Number,
      required: true,
      min: 1,
      max: 4,
    },

    ticketQuantity: {
      type: Number,
      min: 1,
      max: 4,
    },

    // =================================================
    // ATTENDEES
    // =================================================

    attendees: {
      type: [AttendeeSchema],
      default: [],
    },

    // =================================================
    // TOTAL AMOUNT
    // =================================================

    totalAmount: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },

    paymentStatus: {
      type: String,
      default: "Unknown",
      trim: true,
    },

    // =================================================
    // BOOKING DATE
    // =================================================

    bookingDate: {
      type: Date,
      default: Date.now,
    },

    // =================================================
    // BOOKING STATUS
    // =================================================

    status: {
      type: String,

      enum: [
        "Confirmed",
        "Cancelled",
      ],

      default: "Confirmed",
    },

    // =================================================
    // EMAIL STATUS
    // =================================================

    emailSent: {
      type: Boolean,
      default: false,
    },

    confirmationEmailStatus: {
      type: String,
      enum: ["unknown", "pending", "sent", "failed"],
      default: "pending",
    },
  },

  {
    timestamps: true,
  }
);

AdminBookingSchema.index({ eventId: 1, bookingDate: -1 });
AdminBookingSchema.index({ userName: 1 });
AdminBookingSchema.index({ userEmail: 1 });
AdminBookingSchema.index({ paymentStatus: 1, status: 1 });

// =====================================================
// EXPORT
// =====================================================

module.exports =
  mongoose.models.AdminBooking ||
  mongoose.model(
    "AdminBooking",
    AdminBookingSchema
  );