const express = require("express");
const mongoose = require("mongoose");

const AdminBookingModel = require(
  "../Model/AdminBookingModel"
);
const requireAdmin = require("../middleware/adminAuth");
const requireInternalService = require(
  "../middleware/requireInternalService"
);
const {
  sendBookingConfirmationEmail,
} = require("../Server/EmailServer");

const router = express.Router();

const toAdminBookingData = (bookingData, emailSent, existingBooking) => {
  const existingData = existingBooking
    ? typeof existingBooking.toObject === "function"
      ? existingBooking.toObject()
      : existingBooking
    : {};
  const incomingAttendees = Array.isArray(bookingData.attendees)
    ? bookingData.attendees
    : undefined;
  const attendees =
    incomingAttendees && incomingAttendees.length > 0
      ? incomingAttendees
      : Array.isArray(existingData.attendees) &&
          existingData.attendees.length > 0
        ? existingData.attendees
        : incomingAttendees || [];
  const bookedBy =
    bookingData.bookedBy ||
    bookingData.bookingPerson ||
    existingData.bookedBy ||
    {};
  const userName =
    bookingData.userName ||
    bookedBy.name ||
    existingData.userName ||
    "User";
  const userEmail =
    bookingData.userEmail ||
    bookedBy.email ||
    existingData.userEmail;
  const resolvedEmailSent =
    emailSent === undefined
      ? bookingData.emailSent === true ||
        existingData.emailSent === true
      : emailSent;
  const confirmationEmailStatus = resolvedEmailSent
    ? "sent"
    : ["unknown", "pending", "failed"].includes(
        bookingData.confirmationEmailStatus
      )
      ? bookingData.confirmationEmailStatus
      : existingData.confirmationEmailStatus || "pending";

  return {
    sourceBookingId:
      bookingData.sourceBookingId ||
      bookingData.bookingId ||
      existingData.sourceBookingId,
    bookingId: String(
      bookingData.bookingId ||
        bookingData.sourceBookingId ||
        existingData.bookingId ||
        existingData.sourceBookingId ||
        ""
    ),
    userId:
      bookingData.userId ||
      bookedBy.userId ||
      bookedBy.id ||
      existingData.userId ||
      null,
    userName,
    userEmail,
    userPhone:
      bookingData.userPhone ||
      bookedBy.phone ||
      existingData.userPhone ||
      "",
    bookedBy: {
      userId: String(
        bookingData.userId ||
          bookedBy.userId ||
          bookedBy.id ||
          existingData.bookedBy?.userId ||
          existingData.userId ||
          ""
      ),
      name: userName,
      email: userEmail || "",
      phone:
        bookingData.userPhone ||
        bookedBy.phone ||
        existingData.userPhone ||
        "",
    },
    eventId: bookingData.eventId || existingData.eventId || null,
    eventName: bookingData.eventName || existingData.eventName,
    eventDate:
      bookingData.eventDate || existingData.eventDate || null,
    eventTime:
      bookingData.eventTime || existingData.eventTime || "",
    eventLocation:
      bookingData.eventLocation || existingData.eventLocation || "",
    eventCategory:
      bookingData.eventCategory ||
      existingData.eventCategory ||
      "Event",
    eventImage:
      bookingData.eventImage || existingData.eventImage || "",
    ticketPrice: bookingData.ticketPrice ?? existingData.ticketPrice ?? 0,
    numberOfTickets:
      bookingData.numberOfTickets ||
      bookingData.ticketQuantity ||
      existingData.numberOfTickets ||
      existingData.ticketQuantity,
    ticketQuantity:
      bookingData.ticketQuantity ||
      bookingData.numberOfTickets ||
      existingData.ticketQuantity ||
      existingData.numberOfTickets,
    attendees,
    totalAmount: bookingData.totalAmount ?? existingData.totalAmount ?? 0,
    paymentStatus:
      bookingData.paymentStatus ||
      existingData.paymentStatus ||
      "Unknown",
    bookingDate:
      bookingData.bookingDate ||
      bookingData.createdAt ||
      existingData.bookingDate ||
      new Date(),
    status:
      bookingData.status ||
      bookingData.bookingStatus ||
      existingData.status ||
      "Confirmed",
    emailSent: resolvedEmailSent,
    confirmationEmailStatus,
  };
};

const escapeRegex = (value) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const parsePagination = (query) => {
  const pageText = query.page === undefined ? "1" : String(query.page);
  const limitText =
    query.limit === undefined ? "20" : String(query.limit);

  if (!/^[1-9]\d*$/.test(pageText) || !/^[1-9]\d*$/.test(limitText)) {
    return null;
  }

  const page = Number(pageText);
  const limit = Number(limitText);
  const skip = (page - 1) * limit;
  if (
    !Number.isSafeInteger(page) ||
    !Number.isSafeInteger(limit) ||
    !Number.isSafeInteger(skip) ||
    limit > 100
  ) {
    return null;
  }

  return {
    page,
    limit,
    skip,
  };
};

const toBookingResponse = (booking) => {
  const data =
    booking && typeof booking.toObject === "function"
      ? booking.toObject()
      : booking;
  const attendees = Array.isArray(data.attendees) ? data.attendees : [];
  const userName =
    data.userName ||
    data.bookedBy?.name ||
    "";
  const userEmail =
    data.userEmail ||
    data.bookedBy?.email ||
    "";
  const userPhone =
    data.userPhone ||
    data.bookedBy?.phone ||
    "";
  const emailSent = data.emailSent === true;
  const bookedBy = data.bookedBy || {};
  const ticketQuantity =
    data.ticketQuantity || data.numberOfTickets || attendees.length || 0;
  const attendeeInformationStatus =
    attendees.length === 0
      ? "missing"
      : attendees.length < ticketQuantity
        ? "partial"
        : "available";

  return {
    ...data,
    bookingId: String(
      data.bookingId || data.sourceBookingId || data._id || ""
    ),
    bookedBy: {
      userId: bookedBy.userId || (data.userId ? String(data.userId) : ""),
      name: bookedBy.name || userName,
      email: bookedBy.email || userEmail,
      phone: bookedBy.phone || userPhone,
    },
    attendees,
    attendeeInformationAvailable: attendees.length > 0,
    attendeeCount: attendees.length,
    attendeeInformationStatus,
    attendeeInformationComplete:
      ticketQuantity > 0 && attendees.length >= ticketQuantity,
    ticketQuantity,
    paymentStatus: data.paymentStatus || "Unknown",
    bookingStatus: data.status || "Unknown",
    bookingDate: data.bookingDate || data.createdAt || null,
    confirmationEmailStatus: emailSent
      ? "sent"
      : data.confirmationEmailStatus || "unknown",
  };
};

// =====================================================
// TEST
// =====================================================

router.get("/test", requireAdmin, (req, res) => {
  return res.status(200).json({
    success: true,
    message: "Booking route is working!",
  });
});

// =====================================================
// GET ALL BOOKINGS
// =====================================================

router.get("/getbookings", requireAdmin, async (req, res) => {
  try {
    console.log(
      "GET /bookings/getbookings"
    );

    const bookings =
      await AdminBookingModel
        .find({})
        .sort({ createdAt: -1 })
        .lean();

    return res.status(200).json({
      success: true,
      count: bookings.length,
      bookings: bookings,
    });

  } catch (error) {
    console.error(
      "GET BOOKINGS ERROR:",
      error
    );

    return res.status(500).json({
      success: false,
      message:
        "Failed to fetch bookings",
      error:
        error.message,
    });
  }
});

// =====================================================
// SEARCH BOOKINGS WITH FILTERS AND PAGINATION
// =====================================================

router.get("/search", requireAdmin, async (req, res) => {
  try {
    const pagination = parsePagination(req.query);
    if (!pagination) {
      return res.status(400).json({
        success: false,
        message: "page and limit must be positive integers; limit cannot exceed 100.",
      });
    }

    const filter = {};
    if (req.query.eventId !== undefined) {
      if (!mongoose.Types.ObjectId.isValid(req.query.eventId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid eventId.",
        });
      }
      filter.eventId = new mongoose.Types.ObjectId(req.query.eventId);
    }

    const bookingStatus = req.query.bookingStatus || req.query.status;
    if (bookingStatus !== undefined) {
      if (!["Confirmed", "Cancelled"].includes(bookingStatus)) {
        return res.status(400).json({
          success: false,
          message: "bookingStatus must be Confirmed or Cancelled.",
        });
      }
      filter.status = bookingStatus;
    }

    if (req.query.paymentStatus !== undefined) {
      const paymentStatus = String(req.query.paymentStatus).trim();
      if (!paymentStatus || paymentStatus.length > 50) {
        return res.status(400).json({
          success: false,
          message: "paymentStatus must be between 1 and 50 characters.",
        });
      }
      filter.paymentStatus = paymentStatus;
    }

    if (req.query.bookingId !== undefined) {
      const bookingId = String(req.query.bookingId).trim();
      if (!mongoose.Types.ObjectId.isValid(bookingId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid bookingId.",
        });
      }
      filter.$or = [
        { bookingId },
        { sourceBookingId: new mongoose.Types.ObjectId(bookingId) },
      ];
    }

    const customerName = req.query.customerName || req.query.name;
    if (customerName !== undefined) {
      const value = String(customerName).trim();
      if (!value || value.length > 100) {
        return res.status(400).json({
          success: false,
          message: "customerName must be between 1 and 100 characters.",
        });
      }
      filter.userName = { $regex: escapeRegex(value), $options: "i" };
    }

    if (req.query.email !== undefined) {
      const value = String(req.query.email).trim();
      if (!value || value.length > 254) {
        return res.status(400).json({
          success: false,
          message: "email must be between 1 and 254 characters.",
        });
      }
      filter.userEmail = { $regex: escapeRegex(value), $options: "i" };
    }

    if (req.query.q !== undefined) {
      const value = String(req.query.q).trim();
      if (!value || value.length > 254) {
        return res.status(400).json({
          success: false,
          message: "q must be between 1 and 254 characters.",
        });
      }
      const searchConditions = [
        { bookingId: { $regex: escapeRegex(value), $options: "i" } },
        { userName: { $regex: escapeRegex(value), $options: "i" } },
        { userEmail: { $regex: escapeRegex(value), $options: "i" } },
      ];
      if (mongoose.Types.ObjectId.isValid(value)) {
        searchConditions.push({
          sourceBookingId: new mongoose.Types.ObjectId(value),
        });
      }
      filter.$and = [
        ...(filter.$and || []),
        { $or: searchConditions },
      ];
    }

    const [bookings, total] = await Promise.all([
      AdminBookingModel.find(filter)
        .sort({ bookingDate: -1, createdAt: -1 })
        .skip(pagination.skip)
        .limit(pagination.limit)
        .lean(),
      AdminBookingModel.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      page: pagination.page,
      limit: pagination.limit,
      total,
      totalPages: Math.ceil(total / pagination.limit),
      bookings: bookings.map(toBookingResponse),
    });
  } catch (error) {
    console.error("BOOKING SEARCH ERROR:", error.name, error.code);
    return res.status(500).json({
      success: false,
      message: "Failed to search bookings.",
    });
  }
});

// =====================================================
// BOOKINGS GROUPED BY EVENT
// =====================================================

router.get("/by-event", requireAdmin, async (req, res) => {
  try {
    const pagination = parsePagination(req.query);
    if (!pagination) {
      return res.status(400).json({
        success: false,
        message: "page and limit must be positive integers; limit cannot exceed 100.",
      });
    }

    const match = {
      eventId: { $exists: true, $ne: null },
    };
    if (req.query.eventId !== undefined) {
      if (!mongoose.Types.ObjectId.isValid(req.query.eventId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid eventId.",
        });
      }
      const eventObjectId = new mongoose.Types.ObjectId(req.query.eventId);
      match.eventId = {
        $in: [eventObjectId, String(eventObjectId)],
      };
    }

    const groupedResults = await AdminBookingModel.aggregate([
      { $match: match },
      {
        $group: {
          _id: "$eventId",
          name: { $first: "$eventName" },
          date: { $first: "$eventDate" },
          time: { $first: "$eventTime" },
          location: { $first: "$eventLocation" },
          category: { $first: "$eventCategory" },
          image: { $first: "$eventImage" },
          totalBookingRecords: { $sum: 1 },
          totalTickets: {
            $sum: {
              $ifNull: ["$numberOfTickets", "$ticketQuantity"],
            },
          },
        },
      },
      { $sort: { name: 1, _id: 1 } },
      {
        $facet: {
          metadata: [{ $count: "totalEvents" }],
          events: [
            { $skip: pagination.skip },
            { $limit: pagination.limit },
          ],
        },
      },
    ]);

    const grouped = groupedResults[0] || { metadata: [], events: [] };
    const eventGroups = grouped.events || [];
    const eventIds = eventGroups.map((event) => event._id);
    const bookings = eventIds.length
      ? await AdminBookingModel.find({ eventId: { $in: eventIds } })
          .sort({ bookingDate: -1, createdAt: -1 })
          .lean()
      : [];
    const bookingsByEvent = new Map();
    for (const booking of bookings) {
      const eventKey = String(booking.eventId);
      const eventBookings = bookingsByEvent.get(eventKey) || [];
      eventBookings.push(toBookingResponse(booking));
      bookingsByEvent.set(eventKey, eventBookings);
    }

    const totalEvents = grouped.metadata?.[0]?.totalEvents || 0;
    return res.status(200).json({
      success: true,
      page: pagination.page,
      limit: pagination.limit,
      totalEvents,
      totalPages: Math.ceil(totalEvents / pagination.limit),
      events: eventGroups.map((event) => ({
        eventId: String(event._id),
        eventDetails: {
          name: event.name || "",
          date: event.date || null,
          time: event.time || "",
          location: event.location || "",
          category: event.category || "Event",
          image: event.image || "",
        },
        totalBookingRecords: event.totalBookingRecords,
        totalTickets: event.totalTickets || 0,
        bookings: bookingsByEvent.get(String(event._id)) || [],
      })),
    });
  } catch (error) {
    console.error("EVENT BOOKINGS ERROR:", error.name, error.code);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch event bookings.",
    });
  }
});

// =====================================================
// GET BOOKING BY SOURCE BOOKING ID
// =====================================================

router.get(
  "/by-booking-id/:bookingId",
  requireAdmin,
  async (req, res) => {
    const { bookingId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(bookingId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid bookingId.",
      });
    }

    try {
      const objectId = new mongoose.Types.ObjectId(bookingId);
      const booking = await AdminBookingModel.findOne({
        $or: [
          { bookingId },
          { sourceBookingId: objectId },
          { _id: objectId },
        ],
      }).lean();

      if (!booking) {
        return res.status(404).json({
          success: false,
          message: "Booking not found.",
        });
      }

      return res.status(200).json({
        success: true,
        booking: toBookingResponse(booking),
      });
    } catch (error) {
      console.error("GET BOOKING BY BOOKING ID ERROR:", error.name, error.code);
      return res.status(500).json({
        success: false,
        message: "Failed to fetch booking.",
      });
    }
  }
);

// =====================================================
// GET SINGLE BOOKING
// =====================================================

router.get(
  "/getbooking/:id",
  requireAdmin,
  async (req, res) => {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid booking ID.",
      });
    }

    try {
      const booking =
        await AdminBookingModel.findById(
          req.params.id
        );

      if (!booking) {
        return res.status(404).json({
          success: false,
          message:
            "Booking not found",
        });
      }

      return res.status(200).json({
        success: true,
        booking: toBookingResponse(booking),
      });

    } catch (error) {
      console.error(
        "GET SINGLE BOOKING ERROR:",
        error
      );

      return res.status(500).json({
        success: false,
        message:
          "Failed to fetch booking",
        error:
          error.message,
      });
    }
  }
);

// =====================================================
// GET CONFIRMED BOOKINGS
// =====================================================

router.get(
  "/confirmed",
  requireAdmin,
  async (req, res) => {
    try {
      const bookings =
        await AdminBookingModel
          .find({
            status: "Confirmed",
          })
          .sort({
            createdAt: -1,
          })
          .lean();

      return res.status(200).json({
        success: true,
        count: bookings.length,
        bookings: bookings,
      });

    } catch (error) {
      console.error(
        "CONFIRMED BOOKINGS ERROR:",
        error
      );

      return res.status(500).json({
        success: false,
        message:
          "Failed to fetch confirmed bookings",
        error:
          error.message,
      });
    }
  }
);

// =====================================================
// GET CANCELLED BOOKINGS
// =====================================================

router.get(
  "/cancelled",
  requireAdmin,
  async (req, res) => {
    try {
      const bookings =
        await AdminBookingModel
          .find({
            status: "Cancelled",
          })
          .sort({
            createdAt: -1,
          })
          .lean();

      return res.status(200).json({
        success: true,
        count: bookings.length,
        bookings: bookings,
      });

    } catch (error) {
      console.error(
        "CANCELLED BOOKINGS ERROR:",
        error
      );

      return res.status(500).json({
        success: false,
        message:
          "Failed to fetch cancelled bookings",
        error:
          error.message,
      });
    }
  }
);

// =====================================================
// STORE BOOKING
// =====================================================

router.post(
  "/store",
  requireInternalService,
  async (req, res) => {
    try {
      const bookingData = req.body;

      if (
        !bookingData ||
        typeof bookingData !== "object" ||
        Array.isArray(bookingData)
      ) {
        return res.status(400).json({
          success: false,
          message: "Booking data must be an object.",
        });
      }

      console.log(
        "===================================="
      );

      console.log(
        "STORE BOOKING REQUEST"
      );

      console.log(
        bookingData
      );

      console.log(
        "===================================="
      );

      // =================================================
      // REQUIRED VALIDATION
      // =================================================

      if (
        (!bookingData.sourceBookingId && !bookingData.bookingId) ||
        !(
          bookingData.userEmail ||
          bookingData.bookedBy?.email ||
          bookingData.bookingPerson?.email
        ) ||
        !bookingData.eventName ||
        !(bookingData.numberOfTickets || bookingData.ticketQuantity)
      ) {
        return res.status(400).json({
          success: false,
          message:
            "Required booking details are missing",
        });
      }

      const sourceBookingId =
        bookingData.sourceBookingId || bookingData.bookingId;
      if (!mongoose.Types.ObjectId.isValid(sourceBookingId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid booking ID.",
        });
      }

      if (
        bookingData.eventId !== undefined &&
        bookingData.eventId !== null &&
        bookingData.eventId !== "" &&
        !mongoose.Types.ObjectId.isValid(bookingData.eventId)
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid eventId.",
        });
      }

      if (
        bookingData.attendees !== undefined &&
        (!Array.isArray(bookingData.attendees) ||
          bookingData.attendees.some(
            (attendee) =>
              !attendee ||
              typeof attendee !== "object" ||
              Array.isArray(attendee) ||
              (attendee.name !== undefined &&
                typeof attendee.name !== "string") ||
              (attendee.email !== undefined &&
                typeof attendee.email !== "string") ||
              (attendee.phone !== undefined &&
                typeof attendee.phone !== "string")
          ))
      ) {
        return res.status(400).json({
          success: false,
          message: "Attendees must be an array of attendee objects with string contact fields.",
        });
      }

      // =================================================
      // CHECK DUPLICATE BOOKING
      // =================================================

      let existingBooking =
        await AdminBookingModel.findOne({
          sourceBookingId:
            sourceBookingId,
        });

      if (
        !existingBooking &&
        mongoose.Types.ObjectId.isValid(sourceBookingId)
      ) {
        existingBooking = await AdminBookingModel.findById(
          sourceBookingId
        );
      }

      if (existingBooking) {
        existingBooking.set(
          toAdminBookingData(
            bookingData,
            existingBooking.emailSent,
            existingBooking
          )
        );
        await existingBooking.save();

        console.log(
          "BOOKING ALREADY EXISTS:",
          existingBooking._id
        );

        return res.status(200).json({
          success: true,
          alreadyExists: true,
          message: "Booking synchronized successfully",
          emailSent: existingBooking.emailSent === true,
          booking:
            existingBooking,
        });
      }

      const finalBookingData =
        toAdminBookingData(bookingData);

      console.log(
        "FINAL BOOKING DATA:"
      );

      console.log(
        finalBookingData
      );

      // =================================================
      // SAVE TO ADMIN MONGODB
      // =================================================

      const booking =
        await AdminBookingModel.create(
          finalBookingData
        );

      console.log(
        "BOOKING STORED SUCCESSFULLY:"
      );

      console.log(
        booking._id
      );

      let emailResult = {
        success: booking.emailSent,
      };

      if (
        bookingData.sendConfirmationEmail !== false &&
        !booking.emailSent &&
        booking.status === "Confirmed"
      ) {
        emailResult =
          await sendBookingConfirmationEmail(
            booking
          );

        if (emailResult.success) {
          booking.emailSent = true;
          booking.confirmationEmailStatus = "sent";
          await booking.save();
        } else {
          booking.confirmationEmailStatus = "failed";
          await booking.save();
          console.error(
            "BOOKING CONFIRMATION EMAIL NOT SENT:",
            emailResult.error
          );
        }
      }

      // =================================================
      // SUCCESS RESPONSE
      // =================================================

      return res.status(201).json({
        success: true,
        alreadyExists: false,
        message:
          bookingData.sendConfirmationEmail === false ||
          booking.status === "Cancelled"
            ? "Booking synchronized successfully"
            : emailResult.success
              ? "Booking stored and confirmation email sent"
              : "Booking stored, but confirmation email could not be sent",
        emailSent: emailResult.success,
        ...(!emailResult.success && {
          emailError: emailResult.error,
        }),
        booking:
          booking,
      });

    } catch (error) {
      console.error(
        "STORE BOOKING ERROR:",
        error
      );

      // =================================================
      // DUPLICATE KEY
      // =================================================

      if (
        error.code === 11000
      ) {
        return res.status(200).json({
          success: true,
          alreadyExists: true,
          message:
            "Booking already stored",
        });
      }

      // =================================================
      // VALIDATION ERROR
      // =================================================

      if (
        error.name ===
        "ValidationError"
      ) {
        return res.status(400).json({
          success: false,
          message:
            "Booking validation failed",
          error:
            error.message,
        });
      }

      // =================================================
      // OTHER ERROR
      // =================================================

      return res.status(500).json({
        success: false,
        message:
          "Failed to store booking",
        error:
          error.message,
      });
    }
  }
);

// =====================================================
// RESEND BOOKING CONFIRMATION
// =====================================================

router.post(
  "/resend-confirmation/:sourceBookingId",
  requireAdmin,
  async (req, res) => {
    try {
      const { sourceBookingId } = req.params;

      if (!mongoose.Types.ObjectId.isValid(sourceBookingId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid booking ID.",
        });
      }

      const requestBooking = req.body || {};
      const requestSourceId =
        requestBooking.sourceBookingId || requestBooking._id;

      if (
        requestSourceId &&
        String(requestSourceId) !== sourceBookingId &&
        String(requestBooking._id || "") !== sourceBookingId
      ) {
        return res.status(400).json({
          success: false,
          message: "Booking ID does not match the request.",
        });
      }

      let booking = await AdminBookingModel.findOne({
        sourceBookingId,
      });

      if (!booking) {
        booking = await AdminBookingModel.findById(sourceBookingId);
      }

      if (!booking) {
        if (
          !requestBooking.userEmail ||
          !requestBooking.eventName ||
          !requestBooking.numberOfTickets
        ) {
          return res.status(404).json({
            success: false,
            message: "Booking is not available in the Admin backend.",
          });
        }

        booking = await AdminBookingModel.create(
          toAdminBookingData(
            {
              ...requestBooking,
              sourceBookingId,
            },
            false
          )
        );
      }

      if (booking.status !== "Confirmed") {
        return res.status(400).json({
          success: false,
          message: "Cancelled bookings cannot receive confirmation emails.",
          emailSent: false,
        });
      }

      if (booking.emailSent) {
        return res.status(200).json({
          success: true,
          alreadySent: true,
          emailSent: true,
          message: "Confirmation email was already sent.",
        });
      }

      const emailResult =
        await sendBookingConfirmationEmail(booking);

      if (!emailResult.success) {
        booking.confirmationEmailStatus = "failed";
        try {
          await booking.save();
        } catch (error) {
          console.error(
            "BOOKING EMAIL FAILURE STATUS SAVE FAILED:",
            error.message
          );
        }

        return res.status(502).json({
          success: false,
          emailSent: false,
          message: "Booking confirmation email could not be sent.",
          emailError: emailResult.error,
        });
      }

      booking.emailSent = true;
      booking.confirmationEmailStatus = "sent";

      try {
        await booking.save();
      } catch (error) {
        console.error(
          "BOOKING EMAIL SENT BUT STATUS SAVE FAILED:",
          error.message
        );

        return res.status(500).json({
          success: false,
          emailSent: true,
          message:
            "Email was sent, but its delivery status could not be saved.",
        });
      }

      return res.status(200).json({
        success: true,
        emailSent: true,
        message: "Booking confirmation email sent successfully.",
      });
    } catch (error) {
      console.error(
        "RESEND BOOKING CONFIRMATION ERROR:",
        error
      );

      return res.status(500).json({
        success: false,
        message: "Unable to resend booking confirmation email.",
      });
    }
  }
);

// =====================================================
// UPDATE BOOKING STATUS
// =====================================================

router.patch(
  "/status/:id",
  requireAdmin,
  async (req, res) => {
    try {
      const { status } =
        req.body;

      if (
        ![
          "Confirmed",
          "Cancelled",
        ].includes(status)
      ) {
        return res.status(400).json({
          success: false,
          message:
            "Status must be Confirmed or Cancelled",
        });
      }

      const booking =
        await AdminBookingModel.findByIdAndUpdate(
          req.params.id,
          {
            status:
              status,
          },
          {
            new: true,
            runValidators: true,
          }
        );

      if (!booking) {
        return res.status(404).json({
          success: false,
          message:
            "Booking not found",
        });
      }

      return res.status(200).json({
        success: true,
        message:
          "Booking status updated successfully",
        booking:
          booking,
      });

    } catch (error) {
      console.error(
        "UPDATE BOOKING STATUS ERROR:",
        error
      );

      return res.status(500).json({
        success: false,
        message:
          "Failed to update booking status",
        error:
          error.message,
      });
    }
  }
);

// =====================================================
// DELETE BOOKING
// =====================================================

router.delete(
  "/delete/:id",
  requireAdmin,
  async (req, res) => {
    try {
      const booking =
        await AdminBookingModel.findByIdAndDelete(
          req.params.id
        );

      if (!booking) {
        return res.status(404).json({
          success: false,
          message:
            "Booking not found",
        });
      }

      return res.status(200).json({
        success: true,
        message:
          "Booking deleted successfully",
      });

    } catch (error) {
      console.error(
        "DELETE BOOKING ERROR:",
        error
      );

      return res.status(500).json({
        success: false,
        message:
          "Failed to delete booking",
        error:
          error.message,
      });
    }
  }
);

// =====================================================
// EXPORT
// =====================================================

module.exports = router;