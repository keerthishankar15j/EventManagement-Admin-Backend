const nodemailer = require("nodemailer");

const escapeHtml = (value) =>
  String(value || "").replace(/[&<>"']/g, (character) => {
    const entities = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character];
  });

// =====================================================
// GMAIL TRANSPORTER
// =====================================================

const transporter = nodemailer.createTransport({
  service: "gmail",

  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
});

// =====================================================
// COMMON EMAIL FUNCTION
// =====================================================

const sendEmail = async ({
  to,
  subject,
  html,
}) => {
  try {
    const info = await transporter.sendMail({
      from: `"Eventora" <${process.env.EMAIL_USER}>`,
      to: to,
      subject: subject,
      html: html,
    });

    console.log("EMAIL SENT SUCCESSFULLY");
    console.log("To:", to);
    console.log("Message ID:", info.messageId);

    return {
      success: true,
      messageId: info.messageId,
    };

  } catch (error) {

    console.error(
      "EMAIL SEND ERROR:",
      error.message
    );

    return {
      success: false,
      error: error.message,
    };
  }
};


// =====================================================
// 1. LOGIN SUCCESS EMAIL
// =====================================================

const sendLoginSuccessEmail = async (
  userEmail,
  userName
) => {
  try {

    const html = `
      <!DOCTYPE html>

      <html>
      <body
        style="
          margin:0;
          padding:0;
          background:#f7f5f0;
          font-family:Arial,sans-serif;
        "
      >

        <div
          style="
            max-width:600px;
            margin:40px auto;
            background:#ffffff;
            border-radius:16px;
            overflow:hidden;
            box-shadow:0 8px 30px rgba(0,0,0,0.08);
          "
        >

          <!-- HEADER -->

          <div
            style="
              background:#0b1020;
              padding:30px;
              text-align:center;
            "
          >

            <h1
              style="
                margin:0;
                color:#ffffff;
                font-size:28px;
              "
            >
              EVENTORA
            </h1>

            <p
              style="
                color:#cccccc;
                margin:8px 0 0;
              "
            >
              Welcome Back
            </p>

          </div>


          <!-- CONTENT -->

          <div style="padding:30px;">

            <h2
              style="
                color:#0b1020;
                margin-top:0;
              "
            >
              Login Successful 🎉
            </h2>

            <p
              style="
                color:#555;
                font-size:15px;
                line-height:1.6;
              "
            >
              Hi <strong>${userName}</strong>,
            </p>

            <p
              style="
                color:#555;
                font-size:15px;
                line-height:1.6;
              "
            >
              You have successfully logged in to your
              Eventora account.
            </p>

            <div
              style="
                margin-top:25px;
                padding:20px;
                background:#f1edff;
                border-radius:12px;
              "
            >

              <p
                style="
                  margin:0;
                  color:#555;
                  line-height:1.6;
                "
              >
                You can now explore events, book tickets,
                manage your bookings and discover exciting
                experiences on Eventora.
              </p>

            </div>

            <p
              style="
                margin-top:25px;
                color:#777;
                font-size:13px;
              "
            >
              If this login was not made by you, please
              secure your account immediately.
            </p>

          </div>


          <!-- FOOTER -->

          <div
            style="
              background:#0b1020;
              padding:18px;
              text-align:center;
            "
          >

            <p
              style="
                margin:0;
                color:#ffffff;
                font-size:13px;
              "
            >
              Welcome to Eventora.
            </p>

          </div>

        </div>

      </body>
      </html>
    `;

    return await sendEmail({
      to: userEmail,
      subject: "Login Successful - Welcome to Eventora",
      html: html,
    });

  } catch (error) {

    console.error(
      "LOGIN EMAIL ERROR:",
      error.message
    );

    return {
      success: false,
      error: error.message,
    };
  }
};


// =====================================================
// 2. ADMIN MESSAGE REPLY EMAIL
// =====================================================

const sendAdminReplyEmail = async (
  userEmail,
  userName,
  originalMessage,
  adminReply
) => {
  try {

    const html = `
      <!DOCTYPE html>

      <html>
      <body
        style="
          margin:0;
          padding:0;
          background:#f7f5f0;
          font-family:Arial,sans-serif;
        "
      >

        <div
          style="
            max-width:650px;
            margin:40px auto;
            background:#ffffff;
            border-radius:16px;
            overflow:hidden;
            box-shadow:0 8px 30px rgba(0,0,0,0.08);
          "
        >

          <!-- HEADER -->

          <div
            style="
              background:#0b1020;
              padding:30px;
              text-align:center;
            "
          >

            <h1
              style="
                margin:0;
                color:#ffffff;
                font-size:28px;
              "
            >
              EVENTORA
            </h1>

            <p
              style="
                color:#cccccc;
                margin:8px 0 0;
              "
            >
              Message Response
            </p>

          </div>


          <!-- CONTENT -->

          <div style="padding:30px;">

            <h2
              style="
                color:#0b1020;
                margin-top:0;
              "
            >
              Admin Replied to Your Message
            </h2>

            <p
              style="
                color:#555;
                font-size:15px;
              "
            >
              Hi <strong>${userName}</strong>,
            </p>

            <p
              style="
                color:#555;
                font-size:15px;
                line-height:1.6;
              "
            >
              The Eventora admin team has replied to
              your message.
            </p>


            <!-- ORIGINAL MESSAGE -->

            <div
              style="
                margin-top:20px;
                padding:18px;
                background:#f7f7f7;
                border-radius:12px;
                border-left:4px solid #999;
              "
            >

              <h4
                style="
                  margin-top:0;
                  color:#555;
                "
              >
                Your Message
              </h4>

              <p
                style="
                  margin-bottom:0;
                  color:#555;
                  line-height:1.6;
                "
              >
                ${originalMessage}
              </p>

            </div>


            <!-- ADMIN REPLY -->

            <div
              style="
                margin-top:20px;
                padding:18px;
                background:#f1edff;
                border-radius:12px;
                border-left:4px solid #6c3bff;
              "
            >

              <h4
                style="
                  margin-top:0;
                  color:#6c3bff;
                "
              >
                Admin Reply
              </h4>

              <p
                style="
                  margin-bottom:0;
                  color:#444;
                  line-height:1.6;
                "
              >
                ${adminReply}
              </p>

            </div>

          </div>


          <!-- FOOTER -->

          <div
            style="
              background:#0b1020;
              padding:18px;
              text-align:center;
            "
          >

            <p
              style="
                margin:0;
                color:#ffffff;
                font-size:13px;
              "
            >
              Eventora Admin Team
            </p>

          </div>

        </div>

      </body>
      </html>
    `;

    return await sendEmail({
      to: userEmail,
      subject: "Reply from Eventora Admin",
      html: html,
    });

  } catch (error) {

    console.error(
      "ADMIN REPLY EMAIL ERROR:",
      error.message
    );

    return {
      success: false,
      error: error.message,
    };
  }
};


// =====================================================
// 3. ORGANIZER REQUEST ACCEPTED EMAIL
// =====================================================

const sendOrganizerAcceptedEmail = async (
  userEmail,
  userName,
  eventName,
  adminMessage
) => {
  try {

    console.log("=================================");
    console.log("ORGANIZER ACCEPTED EMAIL");
    console.log("User Email:", userEmail);
    console.log("User Name:", userName);
    console.log("Event Name:", eventName);
    console.log("Admin Message:", adminMessage);
    console.log("=================================");


    // =====================================================
    // CHECK USER EMAIL
    // =====================================================

    if (!userEmail) {

      console.error(
        "ORGANIZER EMAIL ERROR: User email is missing"
      );

      return {
        success: false,
        error: "User email is missing",
      };
    }


    // =====================================================
    // ORGANIZER EMAIL HTML
    // =====================================================

    const html = `
      <!DOCTYPE html>

      <html>
      <body
        style="
          margin:0;
          padding:0;
          background:#f7f5f0;
          font-family:Arial,sans-serif;
        "
      >

        <div
          style="
            max-width:650px;
            margin:40px auto;
            background:#ffffff;
            border-radius:16px;
            overflow:hidden;
            box-shadow:0 8px 30px rgba(0,0,0,0.08);
          "
        >

          <!-- HEADER -->

          <div
            style="
              background:#0b1020;
              padding:30px;
              text-align:center;
            "
          >

            <h1
              style="
                margin:0;
                color:#ffffff;
                font-size:28px;
              "
            >
              EVENTORA
            </h1>

            <p
              style="
                color:#cccccc;
                margin:8px 0 0;
              "
            >
              Organizer Request
            </p>

          </div>


          <!-- CONTENT -->

          <div style="padding:30px;">

            <h2
              style="
                color:#198754;
                margin-top:0;
              "
            >
              Organizer Request Accepted 🎉
            </h2>

            <p
              style="
                color:#555;
                font-size:15px;
              "
            >
              Hi <strong>${escapeHtml(userName || "Organizer")}</strong>,
            </p>

            <p
              style="
                color:#555;
                font-size:15px;
                line-height:1.6;
              "
            >
              Your organizer request has been accepted
              by the Eventora admin team.
            </p>


            <!-- EVENT -->

            <div
              style="
                margin-top:25px;
                padding:20px;
                background:#e8f8ef;
                border-radius:12px;
              "
            >

              <p
                style="
                  margin:0;
                  color:#333;
                  font-size:15px;
                "
              >
                <strong>Event:</strong>
                ${escapeHtml(eventName || "Your Event")}
              </p>

            </div>

            ${adminMessage ? `
            <div
              style="
                margin-top:20px;
                padding:18px;
                background:#f1edff;
                border-radius:12px;
                border-left:4px solid #6c3bff;
              "
            >
              <h4
                style="
                  margin-top:0;
                  margin-bottom:8px;
                  color:#6c3bff;
                "
              >
                Message from the Eventora Admin Team
              </h4>
              <p
                style="
                  margin:0;
                  color:#444;
                  line-height:1.6;
                  white-space:pre-wrap;
                "
              >
                ${escapeHtml(adminMessage)}
              </p>
            </div>
            ` : ""}


            <p
              style="
                margin-top:25px;
                color:#555;
                line-height:1.6;
              "
            >
              You can now continue managing your event
              through your organizer account.
            </p>

          </div>


          <!-- FOOTER -->

          <div
            style="
              background:#0b1020;
              padding:18px;
              text-align:center;
            "
          >

            <p
              style="
                margin:0;
                color:#ffffff;
                font-size:13px;
              "
            >
              Eventora Admin Team
            </p>

          </div>

        </div>

      </body>
      </html>
    `;


    // =====================================================
    // SEND ORGANIZER EMAIL
    // =====================================================

    const result = await sendEmail({
      to: userEmail,
      subject: "Organizer Request Accepted - Eventora",
      html: html,
    });


    // =====================================================
    // LOG RESULT
    // =====================================================

    console.log(
      "ORGANIZER EMAIL RESULT:",
      result
    );


    return result;

  } catch (error) {

    console.error(
      "ORGANIZER EMAIL ERROR:",
      error.message
    );

    return {
      success: false,
      error: error.message,
    };
  }
};

const sendOrganizerRejectedEmail = async (
  userEmail,
  userName,
  eventName,
  adminMessage
) => {
  try {
    if (!userEmail) {
      return {
        success: false,
        error: "User email is missing",
      };
    }

    const safeUserName = escapeHtml(userName || "Organizer");
    const safeEventName = escapeHtml(eventName || "Your Event");
    const safeAdminMessage = escapeHtml(
      adminMessage?.trim() || "No additional message was provided."
    );

    const html = `
      <!DOCTYPE html>
      <html>
      <body style="margin:0;padding:24px 12px;background:#f3f5f9;font-family:Arial,sans-serif;color:#202938;">
        <div style="max-width:620px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e5e9f0;">
          <div style="padding:28px 32px;background:#111827;text-align:center;">
            <p style="margin:0;color:#a5b4fc;font-size:12px;font-weight:bold;letter-spacing:3px;">EVENTORA</p>
            <h1 style="margin:10px 0 0;color:#ffffff;font-size:23px;">Organizer Request Update</h1>
          </div>

          <div style="padding:32px;">
            <div style="margin-bottom:22px;padding:14px 16px;background:#fff1f2;border:1px solid #fecdd3;border-radius:10px;">
              <p style="margin:0;color:#be123c;font-size:15px;font-weight:bold;">Request not approved</p>
            </div>

            <p style="margin:0 0 14px;color:#374151;font-size:15px;line-height:1.7;">
              Hi <strong>${safeUserName}</strong>,
            </p>
            <p style="margin:0;color:#4b5563;font-size:15px;line-height:1.7;">
              Thank you for submitting your organizer request. After review, we’re unable to approve it at this time.
            </p>

            <div style="margin-top:24px;padding:18px 20px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;">
              <p style="margin:0 0 6px;color:#64748b;font-size:12px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;">Event submitted</p>
              <p style="margin:0;color:#1f2937;font-size:16px;font-weight:bold;">${safeEventName}</p>
            </div>

            <div style="margin-top:20px;padding:20px;background:#fffaf0;border:1px solid #fde68a;border-left:4px solid #f59e0b;border-radius:10px;">
              <p style="margin:0 0 10px;color:#92400e;font-size:14px;font-weight:bold;">Message from the Eventora review team</p>
              <p style="margin:0;color:#4b5563;font-size:14px;line-height:1.7;white-space:pre-wrap;">${safeAdminMessage}</p>
            </div>

            <p style="margin:24px 0 0;color:#6b7280;font-size:13px;line-height:1.7;">
              If you have questions or would like to submit a revised request, please contact the Eventora team.
            </p>
          </div>

          <div style="padding:18px 24px;background:#f8fafc;border-top:1px solid #e5e9f0;text-align:center;">
            <p style="margin:0;color:#64748b;font-size:12px;">Eventora Admin Team</p>
          </div>
        </div>
      </body>
      </html>
    `;

    return await sendEmail({
      to: userEmail,
      subject: `Organizer Request Update - ${eventName || "Eventora"}`,
      html,
    });
  } catch (error) {
    console.error("ORGANIZER REJECTION EMAIL ERROR:", error.message);
    return {
      success: false,
      error: error.message,
    };
  }
};


// =====================================================
// 4. BOOKING CONFIRMATION EMAIL
// =====================================================

const sendBookingConfirmationEmail = async (
  userEmail,
  userName,
  eventName,
  eventDate,
  eventTime,
  eventLocation,
  numberOfTickets,
  ticketPrice,
  totalAmount,
  bookingId
) => {
  try {

    let formattedDate = "N/A";

    if (eventDate) {
      formattedDate = new Date(
        eventDate
      ).toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "long",
        year: "numeric",
      });
    }

    const html = `
      <!DOCTYPE html>

      <html>
      <body
        style="
          margin:0;
          padding:0;
          background:#f7f5f0;
          font-family:Arial,sans-serif;
        "
      >

        <div
          style="
            max-width:650px;
            margin:40px auto;
            background:#ffffff;
            border-radius:16px;
            overflow:hidden;
            box-shadow:0 8px 30px rgba(0,0,0,0.08);
          "
        >

          <!-- HEADER -->

          <div
            style="
              background:#0b1020;
              padding:30px;
              text-align:center;
            "
          >

            <h1
              style="
                margin:0;
                color:#ffffff;
                font-size:28px;
              "
            >
              EVENTORA
            </h1>

            <p
              style="
                color:#cccccc;
                margin:8px 0 0;
              "
            >
              Booking Confirmation
            </p>

          </div>


          <!-- CONTENT -->

          <div style="padding:30px;">

            <h2
              style="
                color:#198754;
                margin-top:0;
              "
            >
              Booking Confirmed! 🎉
            </h2>

            <p
              style="
                color:#555;
                font-size:15px;
              "
            >
              Hi <strong>${userName}</strong>,
            </p>

            <p
              style="
                color:#555;
                line-height:1.6;
              "
            >
              Your event booking has been successfully
              confirmed.
            </p>


            <!-- EVENT DETAILS -->

            <div
              style="
                margin-top:20px;
                padding:20px;
                background:#f1edff;
                border-radius:12px;
              "
            >

              <h3
                style="
                  margin-top:0;
                  color:#6c3bff;
                "
              >
                Event Details
              </h3>

              <p>
                <strong>Event:</strong>
                ${eventName}
              </p>

              <p>
                <strong>Date:</strong>
                ${formattedDate}
              </p>

              <p>
                <strong>Time:</strong>
                ${eventTime || "N/A"}
              </p>

              <p>
                <strong>Location:</strong>
                ${eventLocation || "N/A"}
              </p>

            </div>


            <!-- TICKET DETAILS -->

            <div
              style="
                margin-top:20px;
                padding:20px;
                border:1px solid #eeeeee;
                border-radius:12px;
              "
            >

              <h3
                style="
                  margin-top:0;
                  color:#6c3bff;
                "
              >
                Ticket Details
              </h3>

              <p>
                <strong>Tickets:</strong>
                ${numberOfTickets}
              </p>

              <p>
                <strong>Ticket Price:</strong>
                ₹${ticketPrice}
              </p>

              <p>
                <strong>Total Amount:</strong>
                ₹${totalAmount}
              </p>

            </div>


            <!-- BOOKING ID -->

            <div
              style="
                margin-top:20px;
                padding:15px;
                background:#f7f5f0;
                border-radius:10px;
              "
            >

              <p
                style="
                  margin:0;
                  font-size:13px;
                  color:#555;
                "
              >
                <strong>Booking ID:</strong>
                ${bookingId}
              </p>

            </div>

          </div>


          <!-- FOOTER -->

          <div
            style="
              background:#0b1020;
              padding:18px;
              text-align:center;
            "
          >

            <p
              style="
                margin:0;
                color:#ffffff;
                font-size:13px;
              "
            >
              Thank you for booking with Eventora.
            </p>

          </div>

        </div>

      </body>
      </html>
    `;

    return await sendEmail({
      to: userEmail,
      subject: `Booking Confirmed - ${eventName}`,
      html: html,
    });

  } catch (error) {

    console.error(
      "BOOKING EMAIL ERROR:",
      error.message
    );

    return {
      success: false,
      error: error.message,
    };
  }
};


// =====================================================
// EXPORT ALL EMAIL FUNCTIONS
// =====================================================

module.exports = {
  sendLoginSuccessEmail,
  sendAdminReplyEmail,
  sendOrganizerAcceptedEmail,
  sendOrganizerRejectedEmail,
  sendBookingConfirmationEmail,
};