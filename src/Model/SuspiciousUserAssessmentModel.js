const mongoose = require("mongoose");

const DetectionReasonSchema = new mongoose.Schema(
  {
    code: {
      type: String,
      required: true,
    },
    description: {
      type: String,
      required: true,
      maxlength: 500,
    },
    points: {
      type: Number,
      required: true,
      min: 0,
      max: 100,
    },
  },
  {
    _id: false,
  }
);

const SuspiciousUserAssessmentSchema = new mongoose.Schema(
  {
    identityKey: {
      type: String,
      required: true,
      maxlength: 263,
    },
    userId: {
      type: String,
      default: null,
      maxlength: 128,
    },
    userEmail: {
      type: String,
      default: null,
      maxlength: 254,
    },
    riskScore: {
      type: Number,
      required: true,
      min: 0,
      max: 100,
    },
    riskCategory: {
      type: String,
      required: true,
      enum: ["low", "suspicious", "high"],
    },
    detectionReasons: {
      type: [DetectionReasonSchema],
      default: [],
    },
    relatedEventIds: {
      type: [String],
      default: [],
    },
    lastEvaluatedAt: {
      type: Date,
      required: true,
    },
  },
  {
    timestamps: true,
    collection: "suspicious_user_assessments",
  }
);

SuspiciousUserAssessmentSchema.index(
  { identityKey: 1 },
  { unique: true }
);
SuspiciousUserAssessmentSchema.index({
  riskCategory: 1,
  riskScore: -1,
  lastEvaluatedAt: -1,
});
SuspiciousUserAssessmentSchema.index(
  { userEmail: 1 },
  { collation: { locale: "en", strength: 2 } }
);

module.exports = mongoose.model(
  "SuspiciousUserAssessment",
  SuspiciousUserAssessmentSchema
);
