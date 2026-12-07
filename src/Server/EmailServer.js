const nodemailer = require("nodemailer");
const QRCode = require("qrcode");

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

let transporter;
let transporterCredentialsKey = "";

const getEmailCredentials = () => ({
  user:
    typeof process.env.EMAIL_USER === "string"
      ? process.env.EMAIL_USER.trim()
      : "",
  pass:
    typeof process.env.EMAIL_PASS === "string"
      ? process.env.EMAIL_PASS.replace(/\s+/g, "")
      : "",
});

const getEmailTransporter = (credentials) => {
  const credentialsKey = `${credentials.user}\n${credentials.pass}`;

  if (!transporter || transporterCredentialsKey !== credentialsKey) {
    if (transporter?.close) {
      transporter.close();
    }

    transporter = nodemailer.createTransport({
      service: "gmail",
      auth: credentials,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 20000,
    });
    transporterCredentialsKey = credentialsKey;
  }

  return transporter;
};

const getEmailErrorMessage = (error) => {
  if (error.code === "EAUTH" || error.responseCode === 535) {
    return "Gmail authentication failed. Check EMAIL_USER and set EMAIL_PASS to an App Password generated for that same Google account.";
  }

  return error.message || "Email delivery failed";
};

// =====================================================
// COMMON EMAIL FUNCTION
// =====================================================

const sendEmail = async ({
  to,
  subject,
  html,
  text,
  attachments,
}) => {
  try {
    const credentials = getEmailCredentials();

    if (!credentials.user || !credentials.pass) {
      return {
        success: false,
        error: "Email service is not configured: EMAIL_USER or EMAIL_PASS is missing",
      };
    }

    const info = await getEmailTransporter(credentials).sendMail({
      from: `"Eventora" <${credentials.user}>`,
      to: to,
      subject: subject.replace(/[\r\n]+/g, " ").trim(),
      html: html,
      text,
      attachments,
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
      error.code || error.message
    );

    if (error.code === "EAUTH" || error.responseCode === 535) {
      if (transporter?.close) {
        transporter.close();
      }
      transporter = undefined;
      transporterCredentialsKey = "";
    }

    return {
      success: false,
      error: getEmailErrorMessage(error),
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
          background:#f1eff8;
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
            border:1px solid #e4e0ef;
            box-shadow:0 12px 32px rgba(24,16,56,0.10);
          "
        >

          <!-- HEADER -->

          <div
            style="
              background:#111127;
              padding:30px;
              text-align:center;
            "
          >

            <h1
              style="
                margin:0;
                color:#ffffff;
                font-size:28px;
                letter-spacing:5px;
              "
            >
              EVENTORA
            </h1>

            <p
              style="
                color:#c8c0e8;
                font-size:11px;
                letter-spacing:1.5px;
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
                color:#6246c7;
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
              Hi <strong>${escapeHtml(userName || "Event User")}</strong>,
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
                background:#f3efff;
                border:1px solid #e7e1fb;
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
              background:#111127;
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
      text: [
        `Hi ${userName || "Event User"},`,
        "",
        "You have successfully logged in to your Eventora account.",
        "You can now explore events, book tickets and manage your bookings.",
        "",
        "If this login was not made by you, please secure your account immediately.",
      ].join("\n"),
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
          background:#f1eff8;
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
            border:1px solid #e4e0ef;
            box-shadow:0 12px 32px rgba(24,16,56,0.10);
          "
        >

          <!-- HEADER -->

          <div
            style="
              background:#111127;
              padding:30px;
              text-align:center;
            "
          >

            <h1
              style="
                margin:0;
                color:#ffffff;
                font-size:28px;
                letter-spacing:5px;
              "
            >
              EVENTORA
            </h1>

            <p
              style="
                color:#c8c0e8;
                font-size:11px;
                letter-spacing:1.5px;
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
                color:#6246c7;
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
              Hi <strong>${escapeHtml(userName || "User")}</strong>,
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
                background:#f8f6ff;
                border:1px solid #e7e1fb;
                border-radius:12px;
                border-left:4px solid #7658df;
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
                ${escapeHtml(originalMessage)}
              </p>

            </div>


            <!-- ADMIN REPLY -->

            <div
              style="
                margin-top:20px;
                padding:18px;
                background:#f3efff;
                border:1px solid #e7e1fb;
                border-radius:12px;
                border-left:4px solid #7658df;
              "
            >

              <h4
                style="
                  margin-top:0;
                  color:#6246c7;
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
                ${escapeHtml(adminReply)}
              </p>

            </div>

          </div>


          <!-- FOOTER -->

          <div
            style="
              background:#111127;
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
      text: [
        `Hi ${userName || "User"},`,
        "",
        "The Eventora admin team has replied to your message.",
        "",
        "Your message:",
        originalMessage,
        "",
        "Admin reply:",
        adminReply,
      ].join("\n"),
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
          background:#f1eff8;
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
            border:1px solid #e4e0ef;
            box-shadow:0 12px 32px rgba(24,16,56,0.10);
          "
        >

          <!-- HEADER -->

          <div
            style="
              background:#111127;
              padding:30px;
              text-align:center;
            "
          >

            <h1
              style="
                margin:0;
                color:#ffffff;
                font-size:28px;
                letter-spacing:5px;
              "
            >
              EVENTORA
            </h1>

            <p
              style="
                color:#c8c0e8;
                font-size:11px;
                letter-spacing:1.5px;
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
                color:#6246c7;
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
                background:#f8f6ff;
                border:1px solid #e7e1fb;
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
                background:#f3efff;
                border:1px solid #e7e1fb;
                border-radius:12px;
                border-left:4px solid #7658df;
              "
            >
              <h4
                style="
                  margin-top:0;
                  margin-bottom:8px;
                  color:#6246c7;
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
              background:#111127;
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
    const message =
      typeof adminMessage === "string" && adminMessage.trim()
        ? adminMessage.trim()
        : "No additional message was provided.";
    const safeAdminMessage = escapeHtml(
      message
    );

    const html = `
      <!doctype html>
      <html>
      <body style="margin:0;padding:24px 12px;background:#f1eff8;font-family:Arial,Helvetica,sans-serif;color:#211d35;">
        <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;">
          <tr>
            <td align="center">
              <table role="presentation" cellpadding="0" cellspacing="0" width="620" style="width:100%;max-width:620px;border:1px solid #e4e0ef;border-radius:16px;overflow:hidden;background:#ffffff;">
                <tr>
                  <td align="center" style="padding:28px 24px;background:#111127;">
                    <p style="margin:0;color:#c7bcff;font-size:12px;font-weight:bold;letter-spacing:3px;">EVENTORA</p>
                    <h1 style="margin:10px 0 0;color:#ffffff;font-size:23px;line-height:1.3;">Organizer Request Update</h1>
                  </td>
                </tr>
                <tr>
                  <td style="padding:32px 28px;">
                    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;margin-bottom:22px;">
                      <tr>
                        <td style="padding:13px 16px;border:1px solid #e7e1fb;border-radius:10px;background:#f3efff;color:#6246c7;font-size:14px;font-weight:bold;">
                          Request not approved
                        </td>
                      </tr>
                    </table>

                    <p style="margin:0 0 14px;color:#374151;font-size:15px;line-height:1.75;">Hi <strong>${safeUserName}</strong>,</p>
                    <p style="margin:0;color:#4b5563;font-size:15px;line-height:1.75;">
                      Thank you for submitting your organizer request. After review, we’re unable to approve it at this time.
                    </p>

                    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;margin-top:24px;">
                      <tr>
                        <td style="padding:17px 19px;border:1px solid #e7e1fb;border-radius:11px;background:#f8f6ff;">
                          <p style="margin:0 0 6px;color:#7a7890;font-size:11px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;">Event submitted</p>
                          <p style="margin:0;color:#211d35;font-size:16px;font-weight:bold;line-height:1.5;">${safeEventName}</p>
                        </td>
                      </tr>
                    </table>

                    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;margin-top:18px;">
                      <tr>
                        <td style="padding:18px 20px;border:1px solid #e7e1fb;border-left:4px solid #7658df;border-radius:11px;background:#f3efff;">
                          <p style="margin:0 0 10px;color:#6246c7;font-size:14px;font-weight:bold;">Message from the Eventora review team</p>
                          <p style="margin:0;color:#43396a;font-size:15px;line-height:1.75;white-space:pre-wrap;overflow-wrap:anywhere;">${safeAdminMessage}</p>
                        </td>
                      </tr>
                    </table>

                    <p style="margin:24px 0 0;color:#70778a;font-size:13px;line-height:1.75;">
                      If you have questions or would like to submit a revised request, please contact the Eventora team.
                    </p>
                  </td>
                </tr>
                <tr>
                  <td align="center" style="padding:18px 24px;border-top:1px solid #e4e0ef;background:#f1eff8;">
                    <p style="margin:0;color:#747b8f;font-size:12px;">Eventora Admin Team</p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </body>
      </html>
    `;

    const text = [
      `Hi ${userName || "Organizer"},`,
      "",
      "Thank you for submitting your organizer request. After review, we’re unable to approve it at this time.",
      "",
      `Event submitted: ${eventName || "Your Event"}`,
      "",
      "Message from the Eventora review team:",
      message,
      "",
      "If you have questions or would like to submit a revised request, please contact the Eventora team.",
      "",
      "Eventora Admin Team",
    ].join("\n");

    return await sendEmail({
      to: userEmail,
      subject: "Organizer Request Update - Eventora",
      html,
      text,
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

const sendBookingConfirmationEmail = async (booking) => {
  try {
    if (!booking.userEmail) {
      return {
        success: false,
        error: "Booking email address is missing",
      };
    }

    const bookingId = String(
      booking.sourceBookingId || booking._id
    );
    const safeUserName = escapeHtml(booking.userName || "Event Guest");
    const safeEventName = escapeHtml(booking.eventName || "Your event");
    const safeEventTime = escapeHtml(booking.eventTime || "To be announced");
    const safeEventLocation = escapeHtml(
      booking.eventLocation || "Venue details to be announced"
    );
    const dateValue = booking.eventDate
      ? new Date(booking.eventDate)
      : null;
    const formattedDate =
      dateValue && !Number.isNaN(dateValue.getTime())
        ? dateValue.toLocaleDateString("en-IN", {
            day: "2-digit",
            month: "long",
            year: "numeric",
            timeZone: "Asia/Kolkata",
          })
        : "To be announced";
    const attendees = Array.isArray(booking.attendees)
      ? booking.attendees
      : [];
    const ticketCount = Math.max(
      Number(booking.numberOfTickets) || attendees.length || 1,
      attendees.length,
      1
    );
    const formatCurrency = (amount) => {
      const value = Number(amount);
      return `₹${(Number.isFinite(value) ? value : 0).toLocaleString(
        "en-IN",
        {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        }
      )}`;
    };

    const tickets = await Promise.all(
      Array.from({ length: ticketCount }, async (_, index) => {
        const attendee = attendees[index] || {};
        const attendeeId = attendee._id
          ? String(attendee._id)
          : String(index + 1).padStart(2, "0");
        const ticketId = `EVT-${bookingId}-${attendeeId}`;
        const qrCid =
          `eventora-ticket-${index + 1}-` +
          `${attendeeId.replace(/[^a-zA-Z0-9]/g, "")}@eventora`;
        const qrPayload = JSON.stringify({
          bookingId,
          ticketId,
          attendeeId: attendee._id ? String(attendee._id) : null,
        });
        const qrImage = await QRCode.toBuffer(qrPayload, {
          type: "png",
          errorCorrectionLevel: "Q",
          margin: 2,
          width: 220,
          color: {
            dark: "#251653",
            light: "#FFFFFF",
          },
        });
        const safeAttendeeName = escapeHtml(
          attendee.name || booking.userName || "Event Guest"
        );
        const seatMarkup = attendee.seatNumber
          ? `<p style="margin:8px 0 0;color:#d9d4f4;font-size:13px">
               <strong style="color:#ffffff">Seat:</strong>
               ${escapeHtml(attendee.seatNumber)}
             </p>`
          : "";

        return {
          attachment: {
            filename: `${ticketId}.png`,
            content: qrImage,
            contentType: "image/png",
            cid: qrCid,
          },
          html: `
            <tr>
              <td style="padding:0 0 16px">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
                  style="background:#17152f;border:1px solid #51457c;border-radius:16px">
                  <tr>
                    <td style="padding:20px 20px 14px">
                      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                        <tr>
                          <td style="color:#c7bcff;font-size:11px;font-weight:bold;letter-spacing:2px">
                            EVENTORA &nbsp;•&nbsp; DIGITAL PASS
                          </td>
                          <td align="right" style="color:#ffffff;font-size:11px;font-weight:bold;letter-spacing:1px">
                            ADMIT ONE
                          </td>
                        </tr>
                      </table>
                      <h3 style="margin:18px 0 4px;color:#ffffff;font-size:21px;line-height:1.3">
                        ${safeAttendeeName}
                      </h3>
                      <p style="margin:0;color:#d9d4f4;font-size:13px">
                        Ticket ${index + 1} of ${ticketCount}
                      </p>
                      ${seatMarkup}
                    </td>
                  </tr>
                  <tr>
                    <td style="padding:0 20px">
                      <div style="border-top:1px dashed #71669a;font-size:1px;line-height:1px">&nbsp;</div>
                    </td>
                  </tr>
                  <tr>
                    <td align="center" style="padding:16px 20px 20px">
                      <table role="presentation" cellpadding="0" cellspacing="0"
                        style="background:#ffffff;border-radius:12px">
                        <tr>
                          <td style="padding:10px">
                            <img src="cid:${qrCid}" width="160" height="160"
                              alt="Scannable QR ticket ${escapeHtml(ticketId)}"
                              style="display:block;width:160px;height:160px;border:0">
                          </td>
                        </tr>
                      </table>
                      <p style="margin:12px 0 4px;color:#c7bcff;font-size:10px;font-weight:bold;letter-spacing:1px">
                        UNIQUE TICKET ID
                      </p>
                      <p style="margin:0;color:#ffffff;font-size:12px;line-height:1.5;word-break:break-all">
                        ${escapeHtml(ticketId)}
                      </p>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
          `,
        };
      })
    );

    const safeBookingId = escapeHtml(bookingId);
    const safeTicketCount = escapeHtml(ticketCount);
    const safeTicketPrice = escapeHtml(formatCurrency(booking.ticketPrice));
    const safeTotalAmount = escapeHtml(formatCurrency(booking.totalAmount));
    const subjectEventName = String(booking.eventName || "Event")
      .replace(/[\r\n]+/g, " ")
      .trim();
    const attachments = tickets.map((ticket) => ticket.attachment);
    const ticketCards = tickets.map((ticket) => ticket.html).join("");
    const html = `
      <!doctype html>
      <html lang="en">
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width,initial-scale=1">
          <meta name="color-scheme" content="light">
          <meta name="supported-color-schemes" content="light">
          <title>Booking confirmed - EVENTORA</title>
        </head>
        <body style="margin:0;padding:0;background:#f1eff8;font-family:Arial,Helvetica,sans-serif;color:#211d35">
          <div style="display:none;max-height:0;overflow:hidden;opacity:0">
            Your EVENTORA booking is confirmed. Your digital tickets are inside.
          </div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"
            style="background:#f1eff8">
            <tr>
              <td align="center" style="padding:24px 12px">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"
                  style="max-width:640px;background:#ffffff;border:1px solid #e4e0ef;border-radius:20px;overflow:hidden">
                  <tr>
                    <td align="center" style="padding:27px 22px;background:#111127">
                      <p style="margin:0;color:#ffffff;font-size:24px;font-weight:bold;letter-spacing:5px">
                        EVENTORA
                      </p>
                      <p style="margin:8px 0 0;color:#c8c0e8;font-size:11px;letter-spacing:2px">
                        MOMENTS WORTH SHOWING UP FOR
                      </p>
                    </td>
                  </tr>
                  <tr>
                    <td align="center" style="padding:34px 24px 29px;background:#211844">
                      <p style="margin:0 0 12px;color:#c9b9ff;font-size:10px;font-weight:bold;letter-spacing:2px;line-height:1.6">
                        ✦ &nbsp; YOUR PLACE IN THE UNIVERSE IS RESERVED &nbsp; ✦
                      </p>
                      <h1 style="margin:0;color:#ffffff;font-size:30px;line-height:1.15;letter-spacing:1px">
                        BOOKING CONFIRMED
                      </h1>
                      <p style="margin:16px 0 0;color:#e5e0f2;font-size:14px;line-height:1.7">
                        Hi ${safeUserName}, thank you for booking with us.
                        Your next great experience is waiting.
                      </p>
                    </td>
                  </tr>
                  <tr>
                    <td style="padding:26px 22px 8px">
                      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
                        style="background:#f8f6ff;border:1px solid #e7e1fb;border-radius:14px">
                        <tr>
                          <td style="padding:20px">
                            <p style="margin:0 0 14px;color:#6246c7;font-size:11px;font-weight:bold;letter-spacing:1.5px">
                              EVENT DETAILS
                            </p>
                            <p style="margin:0 0 12px;color:#211d35;font-size:18px;font-weight:bold;line-height:1.4">
                              ${safeEventName}
                            </p>
                            <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                              <tr>
                                <td style="padding:6px 0;color:#77718a;font-size:12px;width:96px">DATE</td>
                                <td style="padding:6px 0;color:#28233d;font-size:13px;font-weight:bold">${escapeHtml(formattedDate)}</td>
                              </tr>
                              <tr>
                                <td style="padding:6px 0;color:#77718a;font-size:12px">TIME</td>
                                <td style="padding:6px 0;color:#28233d;font-size:13px;font-weight:bold">${safeEventTime}</td>
                              </tr>
                              <tr>
                                <td style="padding:6px 0;color:#77718a;font-size:12px">VENUE</td>
                                <td style="padding:6px 0;color:#28233d;font-size:13px;font-weight:bold">${safeEventLocation}</td>
                              </tr>
                              <tr>
                                <td style="padding:6px 0;color:#77718a;font-size:12px">BOOKING ID</td>
                                <td style="padding:6px 0;color:#28233d;font-size:12px;font-weight:bold;word-break:break-all">${safeBookingId}</td>
                              </tr>
                              <tr>
                                <td style="padding:6px 0;color:#77718a;font-size:12px">TICKETS</td>
                                <td style="padding:6px 0;color:#28233d;font-size:13px;font-weight:bold">${safeTicketCount}</td>
                              </tr>
                              <tr>
                                <td style="padding:6px 0;color:#77718a;font-size:12px">TOTAL AMOUNT</td>
                                <td style="padding:6px 0;color:#6246c7;font-size:14px;font-weight:bold">${safeTotalAmount}</td>
                              </tr>
                            </table>
                            <p style="margin:10px 0 0;color:#77718a;font-size:11px">
                              Ticket price: ${safeTicketPrice}
                            </p>
                          </td>
                        </tr>
                      </table>
                    </td>
                  </tr>
                  <tr>
                    <td style="padding:22px 22px 6px">
                      <h2 style="margin:0;color:#211d35;font-size:20px;line-height:1.3">
                        Your digital ticket${ticketCount === 1 ? "" : "s"}
                      </h2>
                      <p style="margin:7px 0 17px;color:#77718a;font-size:13px;line-height:1.6">
                        Each pass is unique and belongs to the attendee shown on it.
                      </p>
                      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                        ${ticketCards}
                      </table>
                    </td>
                  </tr>
                  <tr>
                    <td style="padding:10px 22px 26px">
                      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
                        style="background:#f3efff;border-left:4px solid #7658df;border-radius:8px">
                        <tr>
                          <td style="padding:14px 16px;color:#43396a;font-size:12px;line-height:1.7">
                            <strong>At the entrance:</strong> Open this email and present each attendee’s QR code for scanning.
                            Keep your digital tickets accessible on your phone.
                          </td>
                        </tr>
                      </table>
                    </td>
                  </tr>
                  <tr>
                    <td align="center" style="padding:22px 20px;background:#111127">
                      <p style="margin:0;color:#ffffff;font-size:13px;font-weight:bold">
                        Thank you for booking with EVENTORA
                      </p>
                      <p style="margin:8px 0 0;color:#c8c0e8;font-size:11px;line-height:1.6">
                        Need help? Reply to this email and our team will be happy to assist.
                      </p>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
          </table>
        </body>
      </html>
    `;
    const text = [
      "EVENTORA - BOOKING CONFIRMED",
      `Hi ${booking.userName || "Event Guest"}, thank you for booking.`,
      "",
      `Event: ${booking.eventName || "Your event"}`,
      `Date: ${formattedDate}`,
      `Time: ${booking.eventTime || "To be announced"}`,
      `Venue: ${booking.eventLocation || "Venue details to be announced"}`,
      `Booking ID: ${bookingId}`,
      `Tickets: ${ticketCount}`,
      `Total paid: ${formatCurrency(booking.totalAmount)}`,
      "",
      "Digital tickets:",
      ...tickets.map((ticket, index) => {
        const attendee = attendees[index] || {};
        const attendeeId = attendee._id
          ? String(attendee._id)
          : String(index + 1).padStart(2, "0");
        return `${attendee.name || booking.userName || "Event Guest"} - EVT-${bookingId}-${attendeeId}`;
      }),
      "",
      "Present each attendee's QR code at the event entrance.",
      "Need help? Reply to this email.",
    ].join("\n");

    return await sendEmail({
      to: booking.userEmail,
      subject: `Booking Confirmed - ${subjectEventName}`,
      html,
      text,
      attachments,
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