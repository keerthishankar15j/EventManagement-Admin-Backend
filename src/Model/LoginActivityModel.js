const mongoose = require("mongoose");

const AIAnalysisSchema = new mongoose.Schema(
  {
    status: {
      type: String,
      enum: [
        "not_requested",
        "pending",
        "completed",
        "unavailable",
        "not_configured",
      ],
      default: "not_requested",
    },
    explanation: {
      type: String,
      maxlength: 2000,
    },
    riskFactors: {
      type: [String],
      default: [],
    },
    recommendedAction: {
      type: String,
      maxlength: 1000,
    },
    securitySuggestions: {
      type: [String],
      default: [],
    },
    analyzedAt: Date,
  },
  {
    _id: false,
  }
);

const LoginActivitySchema = new mongoose.Schema(
  {
    recordType: {
      type: String,
      enum: ["user_snapshot", "login_event"],
      default: "user_snapshot",
      required: true,
    },

    userId: {
      type: String,
      required: function () {
        return this.recordType === "user_snapshot";
      },
    },

    name: {
      type: String,
      required: function () {
        return this.recordType === "user_snapshot";
      },
    },

    email: {
      type: String,
      required: function () {
        return this.recordType === "user_snapshot";
      },
    },

    status: {
      type: String,
      enum: ["Active", "Logged Out"],
      default: function () {
        return this.recordType === "user_snapshot"
          ? "Active"
          : undefined;
      },
      required: function () {
        return this.recordType === "user_snapshot";
      },
    },

    eventId: {
      type: String,
      required: function () {
        return this.recordType === "login_event";
      },
      maxlength: 128,
    },

    userEmail: {
      type: String,
    },

    loginStatus: {
      type: String,
      enum: ["success", "failure"],
      required: function () {
        return this.recordType === "login_event";
      },
    },

    loginMethod: {
      type: String,
      enum: ["password", "google", "unknown"],
      default: function () {
        return this.recordType === "login_event"
          ? "unknown"
          : undefined;
      },
    },

    ipAddress: {
      type: String,
      required: function () {
        return this.recordType === "login_event";
      },
    },

    userAgent: {
      type: String,
      maxlength: 1024,
    },

    browser: {
      type: String,
      required: function () {
        return this.recordType === "login_event";
      },
    },

    device: {
      type: String,
      required: function () {
        return this.recordType === "login_event";
      },
    },

    timestamp: {
      type: Date,
      required: function () {
        return this.recordType === "login_event" &&
          !this.timestamp &&
          !this.occurredAt;
      },
    },

    occurredAt: {
      type: Date,
      required: function () {
        return this.recordType === "login_event";
      },
    },

    receivedAt: {
      type: Date,
      required: function () {
        return this.recordType === "login_event";
      },
    },

    riskScore: {
      type: Number,
      min: 0,
      max: 100,
      default: function () {
        return this.recordType === "login_event" ? 0 : undefined;
      },
    },

    riskLevel: {
      type: String,
      enum: ["low", "medium", "high"],
      default: function () {
        return this.recordType === "login_event" ? "low" : undefined;
      },
    },

    suspicious: {
      type: Boolean,
      default: function () {
        return this.recordType === "login_event" ? false : undefined;
      },
    },

    riskReasons: {
      type: [String],
      default: function () {
        return this.recordType === "login_event" ? [] : undefined;
      },
    },

    aiAnalysis: {
      type: AIAnalysisSchema,
      default: function () {
        return this.recordType === "login_event"
          ? { status: "not_requested" }
          : undefined;
      },
    },

    reviewedStatus: {
      type: String,
      enum: ["Unreviewed", "Reviewed", "Resolved"],
      default: function () {
        return this.recordType === "login_event"
          ? "Unreviewed"
          : undefined;
      },
    },

    reviewedBy: String,
    reviewedAt: Date,
  },
  {
    timestamps: true,
  }
);

LoginActivitySchema.index(
  { eventId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      recordType: "login_event",
    },
  }
);

LoginActivitySchema.index({
  recordType: 1,
  occurredAt: -1,
});

LoginActivitySchema.index({
  recordType: 1,
  timestamp: -1,
});

LoginActivitySchema.index({
  recordType: 1,
  userId: 1,
  timestamp: -1,
});

LoginActivitySchema.index({
  recordType: 1,
  ipAddress: 1,
  timestamp: -1,
});

LoginActivitySchema.index({
  recordType: 1,
  suspicious: 1,
  riskLevel: 1,
  timestamp: -1,
});

module.exports = mongoose.model(
  "LoginActivity",
  LoginActivitySchema
);
