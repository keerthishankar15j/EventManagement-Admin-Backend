const express = require("express");
const { adminLogin } = require("../Controller/LoginController");
const requireAdmin = require("../middleware/adminAuth");

const router = express.Router();

router.post("/login", adminLogin);
router.get("/session", requireAdmin, (req, res) => {
  return res.status(200).json({
    success: true,
    admin: {
      _id: req.admin.id,
      email: req.admin.email,
      role: req.admin.role,
    },
  });
});

module.exports = router;
