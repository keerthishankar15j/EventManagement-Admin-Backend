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

const toAdminBookingData = (bookingData, emailSent) => {
  const attendees = Array.isArray(bookingData.attendees)
    ? bookingData.attendees
    : [];
  const userName =
    bookingData.userName ||
    (attendees[0] && attendees[0].name) ||
    "User";

  return {
    sourceBookingId: bookingData.sourceBookingId,
    userId: bookingData.userId || null,
    userName,
    userEmail: bookingData.userEmail,
    eventId: bookingData.eventId || null,
    eventName: bookingData.eventName,
    eventDate: bookingData.eventDate || null,
    eventTime: bookingData.eventTime || "",
    eventLocation: bookingData.eventLocation || "",
    eventCategory: bookingData.eventCategory || "Event",
    eventImage: bookingData.eventImage || "",
    ticketPrice: bookingData.ticketPrice ?? 0,
    numberOfTickets: bookingData.numberOfTickets,
    attendees,
    totalAmount: bookingData.totalAmount ?? 0,
    bookingDate:
      bookingData.bookingDate || bookingData.createdAt || new Date(),
    status: bookingData.status || "Confirmed",
    emailSent:
      emailSent === undefined
        ? bookingData.emailSent === true
        : emailSent,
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
// GET SINGLE BOOKING
// =====================================================

router.get(
  "/getbooking/:id",
  requireAdmin,
  async (req, res) => {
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
        booking: booking,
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
        !bookingData.sourceBookingId ||
        !bookingData.userEmail ||
        !bookingData.eventName ||
        !bookingData.numberOfTickets
      ) {
        return res.status(400).json({
          success: false,
          message:
            "Required booking details are missing",
        });
      }

      // =================================================
      // CHECK DUPLICATE BOOKING
      // =================================================

      let existingBooking =
        await AdminBookingModel.findOne({
          sourceBookingId:
            bookingData.sourceBookingId,
        });

      if (
        !existingBooking &&
        mongoose.Types.ObjectId.isValid(bookingData.sourceBookingId)
      ) {
        existingBooking = await AdminBookingModel.findById(
          bookingData.sourceBookingId
        );
      }

      if (existingBooking) {
        existingBooking.set(
          toAdminBookingData(
            bookingData,
            existingBooking.emailSent
          )
        );
        await existingBooking.save();

        console.log(
          "BOOKING ALREADY EXISTS:",
          existingBooking._id
        );

        let emailResult = {
          success: existingBooking.emailSent,
        };

        if (
          bookingData.sendConfirmationEmail !== false &&
          !existingBooking.emailSent &&
          existingBooking.status === "Confirmed"
        ) {
          emailResult =
            await sendBookingConfirmationEmail(
              existingBooking
            );

          if (emailResult.success) {
            existingBooking.emailSent = true;
            await existingBooking.save();
          }
        }

        return res.status(200).json({
          success: true,
          alreadyExists: true,
          message:
            bookingData.sendConfirmationEmail === false ||
            existingBooking.status === "Cancelled"
              ? "Booking synchronized successfully"
              : emailResult.success
                ? "Booking already stored and confirmation email sent"
                : "Booking already stored, but confirmation email could not be sent",
          emailSent: emailResult.success,
          ...(!emailResult.success && {
            emailError: emailResult.error,
          }),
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
          await booking.save();
        } else {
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
        return res.status(502).json({
          success: false,
          emailSent: false,
          message: "Booking confirmation email could not be sent.",
          emailError: emailResult.error,
        });
      }

      booking.emailSent = true;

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