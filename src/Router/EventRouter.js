const express = require("express");
const multer = require("multer");
const path = require("path");
const fs = require("fs");

const eventModel = require("../Model/EventModel");
const AdminBookingModel = require("../Model/AdminBookingModel");
const requireAdmin = require("../middleware/adminAuth");
const {
  addCalculatedStatus,
  filterEventsByCalculatedStatus,
} = require("../Utils/eventStatus");
const {
  getConfirmedBookedTicketCounts,
  getTicketStatistics,
  isValidCapacity,
  isValidTicketPrice,
} = require("../Controller/TicketStatisticsController");

const router = express.Router();

const parseTicketFields = (tickets, ticketPrice) => {
  if (
    (typeof tickets !== "string" && typeof tickets !== "number") ||
    (typeof tickets === "string" && !tickets.trim()) ||
    (typeof ticketPrice !== "string" && typeof ticketPrice !== "number") ||
    (typeof ticketPrice === "string" && !ticketPrice.trim())
  ) {
    return null;
  }

  const capacity = Number(tickets);
  const price = Number(ticketPrice);
  if (!isValidCapacity(capacity) || !isValidTicketPrice(price)) {
    return null;
  }
  return { capacity, price };
};

router.get("/ticket-statistics", requireAdmin, getTicketStatistics);

// =====================================================
// MULTER CONFIGURATION
// =====================================================

const upload = multer({
  storage: multer.memoryStorage(),

  limits: {
    fileSize: 5 * 1024 * 1024,
  },

  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith("image/")) {
      cb(null, true);
    } else {
      cb(new Error("Only image files are allowed"));
    }
  },
});

// =====================================================
// CREATE EVENT
// =====================================================

router.post("/create", requireAdmin, upload.single("image"), async (req, res) => {
  try {
    const {
      name,
      organizer,
      date,
      time,
      location,
      description,
      category,
      tickets,
      ticketPrice,
    } = req.body;

    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "Image is required",
      });
    }

    const ticketFields = parseTicketFields(tickets, ticketPrice);
    if (!ticketFields) {
      return res.status(400).json({
        success: false,
        message:
          "tickets must be a positive integer and ticketPrice must be a non-negative amount.",
      });
    }

    // Convert uploaded image to Base64
    const imageBase64 = `data:${req.file.mimetype};base64,${req.file.buffer.toString(
      "base64"
    )}`;

    const newEvent = new eventModel({
      name,
      organizer,
      date,
      time,
      location,
      description,
      category,
      tickets: ticketFields.capacity,
      ticketPrice: ticketFields.price,
      image: imageBase64,
    });

    await newEvent.save();

    res.status(201).json({
      success: true,
      message: "Event created successfully",
      data: {
        ...newEvent.toObject(),
        calculatedStatus: addCalculatedStatus(
          newEvent.toObject()
        ).calculatedStatus,
        image: undefined,
        imageUrl: `https://${req.get("host")}/events/image/${newEvent._id}`,
      },
    });
  } catch (error) {
    console.error("CREATE EVENT ERROR:", error);

    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

// =====================================================
// GET ALL EVENTS
// =====================================================

router.get("/getevents", async (req, res) => {
  try {
    const events = await eventModel
      .find()
      .select("-image -__v")
      .sort({ createdAt: -1 });

    const filteredEvents = filterEventsByCalculatedStatus(
      events,
      req.query.calculatedStatus
    );
    if (filteredEvents === null) {
      return res.status(400).json({
        success: false,
        message:
          "calculatedStatus must be All, Upcoming, Ongoing, or Completed.",
      });
    }

    const baseUrl = `https://${req.get("host")}`;

    const updatedEvents = filteredEvents.map((event) => ({
      ...event,
      imageUrl: `${baseUrl}/events/image/${event._id}`,
    }));

    res.status(200).json({
      success: true,
      data: updatedEvents,
    });
  } catch (error) {
    console.error("GET EVENTS ERROR:", error);

    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

// =====================================================
// GET EVENT IMAGE
// =====================================================

router.get("/image/:id", async (req, res) => {
  try {
    const event = await eventModel
      .findById(req.params.id)
      .select("image");

    if (!event) {
      return res.status(404).json({
        success: false,
        message: "Event not found",
      });
    }

    if (!event.image) {
      return res.status(404).json({
        success: false,
        message: "Image not found",
      });
    }

    const image = event.image;

    console.log("IMAGE TYPE:", typeof image);
    console.log("IMAGE VALUE:", image);

    // =====================================================
    // CASE 1: BASE64 DATA URL
    // =====================================================

    if (
      typeof image === "string" &&
      image.startsWith("data:image/")
    ) {
      const commaIndex = image.indexOf(",");

      if (commaIndex === -1) {
        return res.status(500).json({
          success: false,
          message: "Invalid Base64 image",
        });
      }

      const header = image.substring(0, commaIndex);
      const base64Data = image.substring(commaIndex + 1);

      const mimeType = header
        .split(";")[0]
        .replace("data:", "");

      const imageBuffer = Buffer.from(base64Data, "base64");

      res.setHeader("Content-Type", mimeType);
      res.setHeader("Content-Length", imageBuffer.length);
      res.setHeader("Cache-Control", "public, max-age=86400");

      return res.send(imageBuffer);
    }

    // =====================================================
    // CASE 2: OLD UPLOADS PATH
    // Example:
    // uploads/1788679151224-263672933.webp
    // =====================================================

    if (
      typeof image === "string" &&
      image.startsWith("uploads/")
    ) {
      const filePath = path.join(process.cwd(), image);

      console.log("IMAGE FILE PATH:", filePath);

      if (!fs.existsSync(filePath)) {
        console.log("IMAGE FILE NOT FOUND:", filePath);

        return res.status(404).json({
          success: false,
          message: "Image file not found on server",
          path: image,
        });
      }

      const extension = path
        .extname(filePath)
        .toLowerCase();

      let contentType = "application/octet-stream";

      if (
        extension === ".jpg" ||
        extension === ".jpeg"
      ) {
        contentType = "image/jpeg";
      } else if (extension === ".png") {
        contentType = "image/png";
      } else if (extension === ".webp") {
        contentType = "image/webp";
      } else if (extension === ".gif") {
        contentType = "image/gif";
      }

      res.setHeader("Content-Type", contentType);
      res.setHeader("Cache-Control", "public, max-age=86400");

      return res.sendFile(path.resolve(filePath));
    }

    // =====================================================
    // CASE 3: FULL IMAGE URL
    // =====================================================

    if (
      typeof image === "string" &&
      (
        image.startsWith("http://") ||
        image.startsWith("https://")
      )
    ) {
      return res.redirect(
        image.replace("http://", "https://")
      );
    }

    // =====================================================
    // CASE 4: RAW BASE64
    // =====================================================

    if (
      typeof image === "string" &&
      image.length > 100
    ) {
      try {
        const imageBuffer = Buffer.from(image, "base64");

        if (imageBuffer.length > 0) {
          let contentType = "image/jpeg";

          // JPEG
          if (
            imageBuffer[0] === 0xff &&
            imageBuffer[1] === 0xd8 &&
            imageBuffer[2] === 0xff
          ) {
            contentType = "image/jpeg";
          }

          // PNG
          else if (
            imageBuffer[0] === 0x89 &&
            imageBuffer[1] === 0x50 &&
            imageBuffer[2] === 0x4e &&
            imageBuffer[3] === 0x47
          ) {
            contentType = "image/png";
          }

          // WEBP
          else if (
            imageBuffer.toString("ascii", 0, 4) === "RIFF" &&
            imageBuffer.toString("ascii", 8, 12) === "WEBP"
          ) {
            contentType = "image/webp";
          }

          res.setHeader("Content-Type", contentType);
          res.setHeader(
            "Content-Length",
            imageBuffer.length
          );

          return res.send(imageBuffer);
        }
      } catch (error) {
        console.log("BASE64 ERROR:", error.message);
      }
    }

    // =====================================================
    // UNKNOWN FORMAT
    // =====================================================

    return res.status(500).json({
      success: false,
      message: "Unsupported image format",
      imageType: typeof image,
      imageStart: String(image).substring(0, 100),
    });
  } catch (error) {
    console.error("GET IMAGE ERROR:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

// =====================================================
// GET SINGLE EVENT
// =====================================================

router.get("/get/:id", async (req, res) => {
  try {
    const event = await eventModel.findById(req.params.id);

    if (!event) {
      return res.status(404).json({
        success: false,
        message: "Event not found",
      });
    }

    const eventData = addCalculatedStatus(event.toObject());

    eventData.imageUrl = `https://${req.get("host")}/events/image/${event._id}`;

    delete eventData.image;

    res.status(200).json({
      success: true,
      data: eventData,
    });
  } catch (error) {
    console.error("GET SINGLE EVENT ERROR:", error);

    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

// =====================================================
// UPDATE EVENT
// =====================================================

router.put("/update/:id", requireAdmin, upload.single("image"), async (req, res) => {
  try {
    const event = await eventModel.findById(req.params.id);

    if (!event) {
      return res.status(404).json({
        success: false,
        message: "Event not found",
      });
    }

    for (const field of [
      "name",
      "organizer",
      "date",
      "time",
      "location",
      "description",
      "category",
    ]) {
      if (req.body[field] !== undefined) {
        event[field] = req.body[field];
      }
    }

    if (
      req.body.tickets !== undefined ||
      req.body.ticketPrice !== undefined
    ) {
      const ticketFields = parseTicketFields(
        req.body.tickets === undefined ? event.tickets : req.body.tickets,
        req.body.ticketPrice === undefined
          ? event.ticketPrice
          : req.body.ticketPrice
      );
      if (!ticketFields) {
        return res.status(400).json({
          success: false,
          message:
            "tickets must be a positive integer and ticketPrice must be a non-negative amount.",
        });
      }

      if (req.body.tickets !== undefined) {
        let bookedByEvent;
        try {
          bookedByEvent = await getConfirmedBookedTicketCounts(
            event._id,
            { BookingModel: AdminBookingModel }
          );
        } catch (error) {
          console.error(
            "EVENT CAPACITY VALIDATION ERROR:",
            error.name,
            error.code
          );
          return res.status(503).json({
            success: false,
            message: "Unable to validate existing ticket bookings.",
          });
        }

        const bookedTickets = bookedByEvent.has(String(event._id))
          ? bookedByEvent.get(String(event._id))
          : 0;
        if (!Number.isSafeInteger(bookedTickets) || bookedTickets < 0) {
          return res.status(503).json({
            success: false,
            message: "Unable to validate existing ticket bookings.",
          });
        }
        if (ticketFields.capacity < bookedTickets) {
          return res.status(409).json({
            success: false,
            message:
              "Ticket capacity cannot be reduced below confirmed bookings.",
            data: {
              totalTickets: event.tickets,
              bookedTickets,
            },
          });
        }
      }

      event.tickets = ticketFields.capacity;
      event.ticketPrice = ticketFields.price;
    }

    // New image uploaded
    if (req.file) {
      event.image = `data:${req.file.mimetype};base64,${req.file.buffer.toString(
        "base64"
      )}`;
    }

    await event.save();

    res.status(200).json({
      success: true,
      message: "Event updated successfully",
      data: {
        ...event.toObject(),
        calculatedStatus: addCalculatedStatus(
          event.toObject()
        ).calculatedStatus,
        image: undefined,
        imageUrl: `https://${req.get("host")}/events/image/${event._id}`,
      },
    });
  } catch (error) {
    console.error("UPDATE EVENT ERROR:", error);

    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

// =====================================================
// DELETE EVENT
// =====================================================

router.delete("/delete/:id", requireAdmin, async (req, res) => {
  try {
    const event = await eventModel.findByIdAndDelete(req.params.id);

    if (!event) {
      return res.status(404).json({
        success: false,
        message: "Event not found",
      });
    }

    res.status(200).json({
      success: true,
      message: "Event deleted successfully",
    });
  } catch (error) {
    console.error("DELETE EVENT ERROR:", error);

    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

// =====================================================
// MULTER ERROR HANDLER
// =====================================================

router.use((error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    return res.status(400).json({
      success: false,
      message: error.message,
    });
  }

  if (error) {
    return res.status(400).json({
      success: false,
      message: error.message,
    });
  }

  next();
});

module.exports = router;