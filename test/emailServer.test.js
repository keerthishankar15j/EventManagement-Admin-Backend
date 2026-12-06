const assert = require("node:assert/strict");
const test = require("node:test");
const nodemailer = require("nodemailer");

test("email senders normalize Gmail credentials and report actionable auth errors", async (t) => {
  const previousEmailUser = process.env.EMAIL_USER;
  const previousEmailPass = process.env.EMAIL_PASS;
  const originalCreateTransport = nodemailer.createTransport;
  let transportConfig;

  process.env.EMAIL_USER = "  sender@gmail.com  ";
  process.env.EMAIL_PASS = " abcd efgh ijkl mnop ";
  nodemailer.createTransport = (config) => {
    transportConfig = config;
    return {
      sendMail: async () => {
        const error = new Error("535-5.7.8 Username and Password not accepted");
        error.code = "EAUTH";
        error.responseCode = 535;
        throw error;
      },
    };
  };

  const emailServerPath = require.resolve("../src/Server/EmailServer");
  delete require.cache[emailServerPath];
  const { sendOrganizerAcceptedEmail } = require(emailServerPath);

  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
    delete require.cache[emailServerPath];
    if (previousEmailUser === undefined) {
      delete process.env.EMAIL_USER;
    } else {
      process.env.EMAIL_USER = previousEmailUser;
    }
    if (previousEmailPass === undefined) {
      delete process.env.EMAIL_PASS;
    } else {
      process.env.EMAIL_PASS = previousEmailPass;
    }
  });

  const result = await sendOrganizerAcceptedEmail(
    "organizer@example.com",
    "Organizer",
    "Sample event"
  );

  assert.equal(transportConfig.auth.user, "sender@gmail.com");
  assert.equal(transportConfig.auth.pass, "abcdefghijklmnop");
  assert.equal(result.success, false);
  assert.match(result.error, /EMAIL_PASS to an App Password/);
  assert.doesNotMatch(result.error, /535-5\.7\.8/);
});
