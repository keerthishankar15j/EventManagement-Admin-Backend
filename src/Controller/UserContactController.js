
const axios = require("axios");
const mongoose = require("mongoose");
const connectDB = require("../database/config");

const {
  sendAdminReplyEmail,
} = require("../Server/EmailServer");

// =====================================================
// FRIEND CONTACT API
// =====================================================

const FRIEND_CONTACT_API_BASE =
  "https://event-userbackend.vercel.app/contact";
const FRIEND_CONTACT_API =
  `${FRIEND_CONTACT_API_BASE}/getcontacts`;

const saveContactReplyStatus = async (id, reply) => {
  const connection = await connectDB();
  const result = await connection.db.collection("contacts").updateOne(
    { _id: new mongoose.Types.ObjectId(id) },
    {
      $set: {
        status: "resolved",
        replied: true,
        adminReply: reply,
        repliedAt: new Date(),
        updatedAt: new Date(),
      },
    }
  );

  return result.matchedCount > 0;
};

// =====================================================
// GET ALL USER MESSAGES
// GET /user-contact/messages
// =====================================================

const getUserMessages = async (req, res) => {
  try {
    console.log(
      "Calling Friend Contact API:",
      FRIEND_CONTACT_API
    );

    const response = await axios.get(FRIEND_CONTACT_API);

    console.log(
      "Friend Contact API Response:",
      response.data
    );

    const contacts =
      response.data?.contacts ||
      response.data?.data ||
      response.data ||
      [];

    return res.status(200).json({
      success: true,
      message: "User messages fetched successfully",
      data: Array.isArray(contacts)
        ? contacts
        : [],
    });

  } catch (error) {
    console.error(
      "USER MESSAGE ERROR:",
      error.message
    );

    if (error.response) {
      console.error(
        "FRIEND API STATUS:",
        error.response.status
      );

      console.error(
        "FRIEND API DATA:",
        error.response.data
      );
    }

    return res.status(500).json({
      success: false,
      message: "Unable to fetch user messages",
      error: error.message,
    });
  }
};

// =====================================================
// GET ALL CONTACT REQUESTS
// GET /user-contact/contacts
// =====================================================

const getContactRequests = async (req, res) => {
  try {
    console.log(
      "Calling Friend Contact API:",
      FRIEND_CONTACT_API
    );

    const response = await axios.get(FRIEND_CONTACT_API);

    console.log(
      "Friend Contact API Response:",
      response.data
    );

    const contacts =
      response.data?.contacts ||
      response.data?.data ||
      response.data ||
      [];

    return res.status(200).json({
      success: true,
      message: "Contact requests fetched successfully",
      data: Array.isArray(contacts)
        ? contacts
        : [],
    });

  } catch (error) {
    console.error(
      "CONTACT REQUEST ERROR:",
      error.message
    );

    if (error.response) {
      console.error(
        "FRIEND API STATUS:",
        error.response.status
      );

      console.error(
        "FRIEND API DATA:",
        error.response.data
      );
    }

    return res.status(500).json({
      success: false,
      message: "Unable to fetch contact requests",
      error: error.message,
    });
  }
};

// =====================================================
// GET SINGLE CONTACT
// GET /user-contact/contacts/:id
// GET /user-contact/messages/:id
// =====================================================

const getSingleContact = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "A valid contact ID is required",
      });
    }

    console.log(
      "Getting single contact:",
      id
    );

    const response = await axios.get(
      `${FRIEND_CONTACT_API_BASE}/getcontact/${id}`
    );

    console.log(
      "Single contact response:",
      response.data
    );

    const contact =
      response.data?.contact ||
      response.data?.data ||
      response.data;

    return res.status(200).json({
      success: true,
      data: contact,
    });

  } catch (error) {
    console.error(
      "SINGLE CONTACT ERROR:",
      error.message
    );

    if (error.response) {
      console.error(
        "FRIEND API STATUS:",
        error.response.status
      );

      console.error(
        "FRIEND API DATA:",
        error.response.data
      );
    }

    return res.status(500).json({
      success: false,
      message: "Unable to fetch contact",
      error: error.message,
    });
  }
};

// =====================================================
// REPLY TO USER
// POST /user-contact/reply/:id
// =====================================================

const replyToUser = async (req, res) => {
  try {
    const { id } = req.params;

    const {
      reply,
      adminReply,
    } = req.body;

    // -------------------------------------------------
    // CHECK ID
    // -------------------------------------------------

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "A valid contact ID is required",
      });
    }

    // -------------------------------------------------
    // GET ADMIN REPLY
    // -------------------------------------------------

    const replyMessage =
      typeof (adminReply || reply) === "string"
        ? (adminReply || reply).trim()
        : "";

    if (!replyMessage) {
      return res.status(400).json({
        success: false,
        message: "Reply message is required",
      });
    }

    console.log(
      "Replying to contact:",
      id
    );

    console.log(
      "Admin reply:",
      replyMessage
    );

    // -------------------------------------------------
    // GET USER CONTACT DETAILS
    // -------------------------------------------------

    const response = await axios.get(
      `${FRIEND_CONTACT_API_BASE}/getcontact/${id}`
    );

    console.log(
      "Contact API response:",
      response.data
    );

    const contact =
      response.data?.contact ||
      response.data?.data ||
      response.data;

    if (!contact) {
      return res.status(404).json({
        success: false,
        message: "Contact not found",
      });
    }

    // -------------------------------------------------
    // GET USER DETAILS
    // -------------------------------------------------

    const userEmail =
      contact.email;

    const userName =
      contact.name ||
      contact.userName ||
      contact.username ||
      "User";

    const originalMessage =
      contact.message ||
      "";

    console.log(
      "User email:",
      userEmail
    );

    console.log(
      "User name:",
      userName
    );

    // -------------------------------------------------
    // CHECK EMAIL
    // -------------------------------------------------

    if (!userEmail) {
      return res.status(400).json({
        success: false,
        message: "User email not found",
      });
    }

    // -------------------------------------------------
    // SEND EMAIL
    // -------------------------------------------------

    const emailSent =
      await sendAdminReplyEmail(
        userEmail,
        userName,
        originalMessage,
        replyMessage
      );

    // -------------------------------------------------
    // EMAIL FAILED
    // -------------------------------------------------

    if (!emailSent || emailSent.success !== true) {
      return res.status(500).json({
        success: false,
        message:
          "Reply email could not be sent",
        error: emailSent?.error || "Email service did not confirm delivery",
      });
    }

    try {
      const updated = await saveContactReplyStatus(
        id,
        replyMessage
      );

      if (!updated) {
        return res.status(502).json({
          success: false,
          emailSent: true,
          message:
            "Reply email was sent, but the message status could not be updated",
        });
      }
    } catch (statusError) {
      console.error(
        "REPLY SENT BUT CONTACT STATUS UPDATE FAILED:",
        statusError.message
      );

      return res.status(502).json({
        success: false,
        emailSent: true,
        message:
          "Reply email was sent, but the message status could not be updated. Refresh the inbox before retrying.",
        error: statusError.message,
      });
    }

    // -------------------------------------------------
    // SUCCESS
    // -------------------------------------------------

    console.log(
      "Admin reply email sent successfully"
    );

    return res.status(200).json({
      success: true,
      message: "Reply sent successfully",
    });

  } catch (error) {
    console.error(
      "REPLY TO USER ERROR:",
      error.message
    );

    if (error.response) {
      console.error(
        "FRIEND API STATUS:",
        error.response.status
      );

      console.error(
        "FRIEND API DATA:",
        error.response.data
      );
    }

    return res.status(500).json({
      success: false,
      message: "Unable to send reply",
      error: error.message,
    });
  }
};

const markContactReplyStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const replyMessage =
      typeof req.body?.reply === "string"
        ? req.body.reply.trim()
        : "";

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "A valid contact ID is required",
      });
    }

    if (!replyMessage) {
      return res.status(400).json({
        success: false,
        message: "The already-sent reply text is required",
      });
    }

    const updated = await saveContactReplyStatus(id, replyMessage);

    if (!updated) {
      return res.status(404).json({
        success: false,
        message: "Contact not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Contact marked as replied. No email was sent.",
    });
  } catch (error) {
    console.error("MARK CONTACT REPLIED ERROR:", error.message);
    return res.status(500).json({
      success: false,
      message: "Unable to update contact status",
      error: error.message,
    });
  }
};

// =====================================================
// EXPORT ALL FUNCTIONS
// =====================================================

module.exports = {
  getUserMessages,
  getContactRequests,
  getSingleContact,
  replyToUser,
  markContactReplyStatus,
};

