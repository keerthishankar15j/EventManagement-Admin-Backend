const express = require("express");

const router = express.Router();

const {
  getOrganizationRequests,
  getSingleOrganizationRequest,
  updateOrganizationRequestStatus,
} = require("../Controller/OrganizationController");
const requireAdmin = require("../middleware/adminAuth");

const requireAdmin = require("../middleware/adminAuth");

router.use(requireAdmin);

// =====================================================
// GET ALL ORGANIZER REQUESTS
// GET /organization/requests
// =====================================================
router.get(
  "/test",
  (req, res) => {
    res.json({
      success: true,
      message: "Organization route is working"
    });
  }
);



router.get(
  "/requests",
  requireAdmin,
  getOrganizationRequests
);

// =====================================================
// GET SINGLE ORGANIZER REQUEST
// GET /organization/requests/:id
// =====================================================

router.get(
  "/requests/:id",
  requireAdmin,
  getSingleOrganizationRequest
);

// =====================================================
// APPROVE / REJECT ORGANIZER REQUEST
// PUT /organization/requests/:id/status
// =====================================================

router.put(
  "/requests/:id/status",
  requireAdmin,
  updateOrganizationRequestStatus
);

module.exports = router;