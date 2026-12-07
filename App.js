const express = require("express");
const cors = require("cors");
const path = require("path");
const mongoose = require("mongoose");

require("dotenv").config();

// =====================================================
// ROUTERS
// =====================================================

const eventRoutes = require(
  "./src/Router/EventRouter"
);

const loginActivityRoutes = require(
  "./src/Router/UserActivityRouter"
);

const userContactRoutes = require(
  "./src/Router/UserContactRouter"
);
const createSecurityEventRouter = require(
  "./src/Router/SecurityEventRouter"
);

const OrganizationRouter = require(
  "./src/Router/OrganizationRouter"
);
const emailRoutes = require(
  "./src/Router/EmailRouter"
);
const createChatbotRouter = require(
  "./src/Router/ChatbotRouter"
);

// =====================================================
// BOOKING ROUTER
// =====================================================

const bookingRoutes = require(
  "./src/Router/BookingRouter"
);

// =====================================================
// APP
// =====================================================

const app = express();
app.set("trust proxy", 1);

// =====================================================
// CORS
// =====================================================

const allowedOrigins = [
  "http://localhost:5173",
  "http://localhost:5174",

  "https://event-admin-one.vercel.app",

  "https://event-user-one.vercel.app",

  "https://eventuser-two.vercel.app",
];

app.use(
  cors({
    origin: function (
      origin,
      callback
    ) {
      // Allow Postman / server-to-server requests
      if (!origin) {
        return callback(null, true);
      }

      if (
        allowedOrigins.includes(origin)
      ) {
        return callback(null, true);
      }

      console.log(
        "Blocked CORS origin:",
        origin
      );

      // Do not crash server
      return callback(null, false);
    },

    methods: [
      "GET",
      "POST",
      "PUT",
      "PATCH",
      "DELETE",
      "OPTIONS",
    ],

    allowedHeaders: [
      "Content-Type",
      "Authorization",
    ],

    credentials: false,
  })
);

// =====================================================
// BODY PARSER
// =====================================================

app.use(
  "/security/login-events",
  express.raw({
    type: "application/json",
    limit: "16kb",
    inflate: false,
  })
);

app.use(
  "/security/login-events",
  (error, req, res, next) => {
    if (error.status === 413 && error.type === "entity.too.large") {
      return res.status(413).json({
        success: false,
        message: "Login event payload exceeds the 16 KB limit.",
      });
    }
    if (error.status === 415 && error.type === "encoding.unsupported") {
      return res.status(415).json({
        success: false,
        message: "Compressed login event payloads are not supported.",
      });
    }

    console.error(
      "LOGIN EVENT BODY PARSER ERROR:",
      error.name,
      error.code
    );
    const status =
      Number.isInteger(error.status) &&
      error.status >= 400 &&
      error.status < 500
        ? error.status
        : 500;
    return res.status(status).json({
      success: false,
      message:
        status < 500
          ? "Invalid login event request."
          : "Unable to process login event request.",
    });
  }
);

app.use(
  express.json({
    limit: "10mb",
  })
);

app.use(
  express.urlencoded({
    extended: true,
    limit: "10mb",
  })
);

// =====================================================
// MONGODB CONNECTION
// =====================================================

let isConnected = false;

const connectDB = async () => {
  // Already connected
  if (
    isConnected &&
    mongoose.connection.readyState === 1
  ) {
    return;
  }

  // Check Mongo URI
  if (!process.env.MONGO_URI) {
    throw new Error(
      "MONGO_URI is missing in Vercel Environment Variables"
    );
  }

  try {
    await mongoose.connect(
      process.env.MONGO_URI
    );

    isConnected = true;

    console.log(
      "MongoDB connected successfully"
    );

  } catch (error) {
    isConnected = false;

    console.error(
      "MongoDB connection failed:",
      error.name,
      error.code
    );

    throw error;
  }
};

app.use(
  "/security",
  createSecurityEventRouter({
    connectDB,
  })
);

app.use(
  "/chatbot",
  createChatbotRouter({
    connectDB,
  })
);

// =====================================================
// UPLOADS
// =====================================================

const uploadFolder = path.join(
  __dirname,
  "uploads"
);

app.use(
  "/uploads",
  express.static(uploadFolder)
);

// =====================================================
// ROOT TEST
// =====================================================

app.get(
  "/",
  async (req, res) => {
    try {
      await connectDB();

      return res.status(200).json({
        success: true,
        message:
          "Eventora Admin API is working!",
        database: "Connected",
      });

    } catch (error) {
      console.error(
        "ROOT ERROR:",
        error.message
      );

      const missingDatabaseConfiguration =
        error.message ===
        "MONGO_URI is missing in Vercel Environment Variables";

      return res.status(
        missingDatabaseConfiguration ? 503 : 500
      ).json({
        success: false,
        message:
          missingDatabaseConfiguration
            ? "Database is not configured"
            : "Database connection failed",
      });
    }
  }
);

// =====================================================
// BOOKING ROUTES
// =====================================================

app.use(
  "/bookings",
  async (
    req,
    res,
    next
  ) => {
    try {
      await connectDB();

      console.log(
        `BOOKING REQUEST: ${req.method} ${req.originalUrl}`
      );

      next();

    } catch (error) {
      console.error(
        "BOOKING DATABASE ERROR:",
        error.message
      );

      return res.status(500).json({
        success: false,
        message: "Booking database connection failed",
      });
    }
  }
);

// =====================================================
// BOOKING ROUTER
// =====================================================

app.use(
  "/bookings",
  bookingRoutes
);

// =====================================================
// EVENT ROUTES
// =====================================================

app.use(
  "/events",
  async (
    req,
    res,
    next
  ) => {
    try {
      await connectDB();

      next();

    } catch (error) {
      console.error(
        "EVENT DATABASE ERROR:",
        error.message
      );

      return res.status(500).json({
        success: false,
        message: "Database connection failed",
      });
    }
  }
);

app.use(
  "/events",
  eventRoutes
);

// =====================================================
// LOGIN ACTIVITY
// =====================================================

app.use(
  "/login-activity",
  async (
    req,
    res,
    next
  ) => {
    try {
      await connectDB();

      next();

    } catch (error) {
      console.error(
        "LOGIN ACTIVITY DATABASE ERROR:",
        error.name,
        error.code
      );

      return res.status(500).json({
        success: false,
        message:
          "Database connection failed",
      });
    }
  }
);

app.use(
  "/login-activity",
  loginActivityRoutes
);

// =====================================================
// USER CONTACT
// =====================================================

app.use(
  "/user-contact",
  userContactRoutes
);

// =====================================================
// ORGANIZATION
// =====================================================

app.use(
  "/organization",
  OrganizationRouter
);

app.use(
  "/emails",
  emailRoutes
);

// =====================================================
// 404
// =====================================================

app.use(
  (req, res) => {
    return res.status(404).json({
      success: false,
      message: "Route not found",
      path: req.originalUrl,
    });
  }
);

// =====================================================
// GLOBAL ERROR
// =====================================================

app.use(
  (
    error,
    req,
    res,
    next
  ) => {
    console.error(
      "GLOBAL ERROR:",
      error
    );

    return res.status(500).json({
      success: false,
      message:
        error.message ||
        "Internal Server Error",
    });
  }
);

// =====================================================
// VERCEL
// =====================================================

module.exports = app;