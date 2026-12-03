const express = require("express");

const router = express.Router();

const {
  getUserLoginDetails,
} = require(
  "../Controller/UserActivityController"
);
const requireAdmin = require("../middleware/adminAuth");

// =====================================================
// GET USER LOGIN DETAILS
// =====================================================

router.get(
  "/users",
  requireAdmin,
  getUserLoginDetails
);

module.exports = router;