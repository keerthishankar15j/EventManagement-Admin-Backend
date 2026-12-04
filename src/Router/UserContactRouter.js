
const express = require("express");

const router = express.Router();

const {
  getUserMessages,
  getContactRequests,
  getSingleContact,
  replyToUser,
  markContactReplyStatus,
} = require("../Controller/UserContactController");
const requireAdmin = require("../middleware/adminAuth");

router.use(requireAdmin);

// =====================================================
// GET ALL USER MESSAGES
// GET /user-contact/messages
// =====================================================

router.get(
  "/messages",
  requireAdmin,
  getUserMessages
);

// =====================================================
// GET ALL CONTACT REQUESTS
// GET /user-contact/contacts
// =====================================================

router.get(
  "/contacts",
  requireAdmin,
  getContactRequests
);

// =====================================================
// GET SINGLE MESSAGE
// GET /user-contact/messages/:id
// =====================================================

router.get(
  "/messages/:id",
  requireAdmin,
  getSingleContact
);

// =====================================================
// GET SINGLE CONTACT
// GET /user-contact/contacts/:id
// =====================================================

router.get(
  "/contacts/:id",
  requireAdmin,
  getSingleContact
);

// =====================================================
// REPLY TO USER
// POST /user-contact/reply/:id
// =====================================================

router.post(
  "/reply/:id",
  requireAdmin,
  replyToUser
);

router.put(
  "/reply/:id/status",
  requireAdmin,
  markContactReplyStatus
);

module.exports = router;

