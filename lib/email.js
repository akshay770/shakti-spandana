const nodemailer = require("nodemailer");

function smtpConfigured() {
  const port = Number(process.env.SMTP_PORT || 587);
  const hasUser = Boolean(process.env.SMTP_USER);
  const hasPassword = Boolean(process.env.SMTP_PASS);
  return Boolean(
    process.env.SMTP_HOST &&
      process.env.SMTP_FROM &&
      Number.isInteger(port) &&
      port > 0 &&
      port <= 65535 &&
      hasUser === hasPassword,
  );
}

function bookingEmailContent(booking) {
  const isConfirmed = booking.status === "confirmed";
  const dateTime = new Intl.DateTimeFormat("en-IN", {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: process.env.APP_TIME_ZONE || "Asia/Kolkata",
  }).format(new Date(`${booking.starts_at}:00`));

  return {
    subject: isConfirmed
      ? "Your Reiki session is confirmed - Shakti Spandana"
      : "Your Reiki session booking update - Shakti Spandana",
    text: isConfirmed
      ? [
          `Hello ${booking.customer_name},`,
          "",
          "Your Reiki session is confirmed.",
          `Session: ${booking.service_name}`,
          `Healer: ${booking.healer_name || "Shakti Spandana"}`,
          `Date and time: ${dateTime}`,
          `Duration: ${booking.duration_minutes} minutes`,
          `Booking reference: ${booking.order_id}`,
          "",
          "We look forward to seeing you.",
          "Shakti Spandana",
        ].join("\n")
      : [
          `Hello ${booking.customer_name},`,
          "",
          `We received your payment for ${booking.service_name}, but the selected time needs manual confirmation.`,
          `Healer: ${booking.healer_name || "Shakti Spandana"}`,
          `Requested date and time: ${dateTime}`,
          `Booking reference: ${booking.order_id}`,
          "",
          "We will contact you shortly to confirm the session or arrange the next steps.",
          "Shakti Spandana",
        ].join("\n"),
  };
}

async function sendBookingEmail(booking) {
  if (!smtpConfigured()) {
    throw new Error("SMTP is not configured. Set SMTP_HOST and SMTP_FROM, plus valid SMTP credentials if required.");
  }

  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER;
  const password = process.env.SMTP_PASS;
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: /^(true|1)$/i.test(process.env.SMTP_SECURE || ""),
    ...(user ? { auth: { user, pass: password } } : {}),
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
  const content = bookingEmailContent(booking);

  await transporter.sendMail({
    from: process.env.SMTP_FROM,
    to: booking.email,
    ...content,
  });
}

module.exports = { bookingEmailContent, sendBookingEmail, smtpConfigured };
