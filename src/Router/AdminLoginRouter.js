const express = require("express");
const requireAdmin = require("../middleware/adminAuth");

const router = express.Router();

router.get("/session", requireAdmin, (req, res) => {
  return res.status(200).json({
    success: true,
    admin: {
      id: req.admin.id,
      email: req.admin.email,
      role: req.admin.role,
    },
  });
});

module.exports = router;
