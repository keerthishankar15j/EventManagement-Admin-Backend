const express = require("express");

const requireInternalService = require(
  "../middleware/requireInternalService"
);
const {
  sendLoginSuccessEmail,
} = require("../Server/EmailServer");

const router = express.Router();

router.post(
  "/login-success",
  requireInternalService,
  async (req, res) => {
    const email =
      typeof req.body?.email === "string"
        ? req.body.email.trim().toLowerCase()
        : "";
    const name =
      typeof req.body?.name === "string"
        ? req.body.name.trim()
        : "";

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({
        success: false,
        emailSent: false,
        message: "A valid account email is required.",
      });
    }

    const result = await sendLoginSuccessEmail(email, name);

    if (!result.success) {
      return res.status(502).json({
        success: false,
        emailSent: false,
        message: "Login-success email could not be sent.",
        emailError: result.error,
      });
    }

    return res.status(200).json({
      success: true,
      emailSent: true,
      message: "Login-success email sent successfully.",
    });
  }
);

module.exports = router;
