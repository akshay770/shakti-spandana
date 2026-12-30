const test = require("node:test");
const assert = require("node:assert/strict");
const { bookingEmailContent, levelOneEmailContent, smtpConfigured } = require("../lib/email");

test("requires SMTP host and sender, with credentials supplied as a pair", () => {
  const original = {
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_FROM: process.env.SMTP_FROM,
    SMTP_PORT: process.env.SMTP_PORT,
    SMTP_USER: process.env.SMTP_USER,
    SMTP_PASS: process.env.SMTP_PASS,
  };
  try {
    process.env.SMTP_HOST = "smtp.example.test";
    process.env.SMTP_FROM = "Reiki <hello@example.test>";
    process.env.SMTP_PORT = "587";
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    assert.equal(smtpConfigured(), true);

    process.env.SMTP_USER = "user";
    assert.equal(smtpConfigured(), false);
    process.env.SMTP_PASS = "pass";
    assert.equal(smtpConfigured(), true);
    process.env.SMTP_PORT = "invalid";
    assert.equal(smtpConfigured(), false);
  } finally {
    Object.entries(original).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  }
});

test("creates confirmation and manual-review email content", () => {
  const booking = {
    customer_name: "Shree",
    service_name: "First Reiki Session",
    starts_at: "2027-01-15T10:00",
    duration_minutes: 60,
    order_id: "booking-reference",
    status: "confirmed",
  };
  const confirmation = bookingEmailContent(booking);
  assert.match(confirmation.subject, /confirmed/);
  assert.match(confirmation.text, /First Reiki Session/);
  assert.match(confirmation.text, /booking-reference/);

  const review = bookingEmailContent({ ...booking, status: "review" });
  assert.match(review.subject, /update/);
  assert.match(review.text, /needs manual confirmation/);
});

test("lists an add-on package in the confirmation", () => {
  const text = bookingEmailContent({
    customer_name: "Shree",
    service_name: "Reiki & Chakra Balance",
    starts_at: "2027-01-15T12:00",
    duration_minutes: 75,
    days: 1,
    addon_service_name: "7 Days Reiki Healing Package",
    addon_starts_at: "2027-01-16T07:00",
    addon_days: 7,
    addon_duration_minutes: 30,
    order_id: "booking-reference",
    status: "confirmed",
  }).text;
  assert.match(text, /Add-on: 7 Days Reiki Healing Package/);
  assert.match(text, /16 January 2027/);
  assert.match(text, /for 7 days/);
});

test("the Level 1 email includes the guide book link only when it was bought", () => {
  const order = { id: "order-1", customer_name: "Shree", level_one_name: "Reiki Level 1 Initiation" };
  assert.match(levelOneEmailContent(order).text, /Booking reference: order-1/);
  assert.doesNotMatch(levelOneEmailContent(order).text, /guide-book/);
  assert.match(levelOneEmailContent({ ...order, guide_book_token: "abc" }).text, /https:\/\/reikishakthi\.com\/guide-book\/abc/);
});
