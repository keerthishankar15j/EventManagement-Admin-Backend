const express = require("express");

const router = express.Router();

const {
  getUserLoginDetails,
} = require(
  "../Controller/UserActivityController"
);
const requireAdmin = require("../middleware/adminAuth");

const requireAdmin = require("../middleware/adminAuth");

router.use(requireAdmin);

// =====================================================
// GET USER LOGIN DETAILS
// =====================================================

router.get(
  "/users",
  requireAdmin,
  getUserLoginDetails
);

module.exports = router;