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

function formatDateTime(startsAt) {
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: process.env.APP_TIME_ZONE || "Asia/Kolkata",
  }).format(new Date(`${startsAt}:00`));
}

function bookingEmailContent(booking) {
  const isConfirmed = booking.status === "confirmed";
  const dateTime = formatDateTime(booking.starts_at);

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
          ...(booking.days > 1
            ? [`Package: ${booking.days} days of distance Reiki, every day at the same time`, `Starts: ${dateTime}`]
            : [`Date and time: ${dateTime}`]),
          `Duration: ${booking.duration_minutes} minutes${booking.days > 1 ? " each day" : ""}`,
          ...(booking.addon_starts_at
            ? [
                "",
                `Add-on: ${booking.addon_service_name}`,
                `Starts: ${formatDateTime(booking.addon_starts_at)}, then every day at the same time for ${booking.addon_days} days`,
                `Duration: ${booking.addon_duration_minutes} minutes each day`,
                "",
              ]
            : []),
          `Booking reference: ${booking.order_id}`,
          "",
          "We look forward to seeing you.",
          "Shakti Spandana",
        ].join("\n")
      : [
          `Hello ${booking.customer_name},`,
          "",
          `We received your payment for ${booking.service_name}${booking.addon_service_name ? ` and ${booking.addon_service_name}` : ""}, but the selected time needs manual confirmation.`,
          `Healer: ${booking.healer_name || "Shakti Spandana"}`,
          `Requested date and time: ${dateTime}`,
          `Booking reference: ${booking.order_id}`,
          "",
          "We will contact you shortly to confirm the session or arrange the next steps.",
          "Shakti Spandana",
        ].join("\n"),
  };
}

function workshopEmailContent(workshop) {
  const isConfirmed = workshop.status === "confirmed";
  const dateTime = new Intl.DateTimeFormat("en-IN", {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: process.env.APP_TIME_ZONE || "Asia/Kolkata",
  }).format(new Date(`${workshop.starts_at}:00`));
  const details = [
    `Workshop: ${workshop.workshop_title}`,
    `Date and time: ${dateTime}`,
    `Venue: ${workshop.venue}`,
    `Seats: ${workshop.seats}`,
    `Booking reference: ${workshop.order_id}`,
  ];
  return {
    subject: isConfirmed
      ? "Your workshop seat is confirmed - Shakti Spandana"
      : "Your workshop booking update - Shakti Spandana",
    text: [
      `Hello ${workshop.customer_name},`,
      "",
      isConfirmed
        ? "Your workshop seat is confirmed."
        : "We received your payment, but your seats need manual confirmation. We will contact you shortly.",
      ...details,
      "",
      "Shakti Spandana",
    ].join("\n"),
  };
}

function levelOneEmailContent(order) {
  const siteUrl = (process.env.SITE_URL || "https://reikishakthi.com").replace(/\/+$/, "");
  return {
    subject: "Your Reiki Level 1 purchase - Shakti Spandana",
    text: [
      `Hello ${order.customer_name},`,
      "",
      `We received your payment for ${order.level_one_name}. Thank you.`,
      "",
      "To choose your session time, message us on WhatsApp at +91 85230 83576 with your booking reference.",
      `Booking reference: ${order.id}`,
      "",
      "After your session, do all 26 hand postures every day for 21 days, 3 minutes each. This is a required part of Level 1.",
      ...(order.guide_book_token
        ? ["", "Your Reiki Level 1 guide book (PDF, for your personal use):", `${siteUrl}/guide-book/${order.guide_book_token}`]
        : []),
      "",
      "Shakti Spandana",
    ].join("\n"),
  };
}

async function sendLevelOneEmail(order) {
  return sendBookingEmail(order, levelOneEmailContent(order));
}

async function sendWorkshopEmail(workshop) {
  return sendBookingEmail(workshop, workshopEmailContent(workshop));
}

async function sendBookingEmail(booking, content = bookingEmailContent(booking)) {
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

  await transporter.sendMail({
    from: process.env.SMTP_FROM,
    to: booking.email,
    ...content,
  });
}

module.exports = { bookingEmailContent, levelOneEmailContent, sendBookingEmail, sendLevelOneEmail, sendWorkshopEmail, smtpConfigured, workshopEmailContent };
