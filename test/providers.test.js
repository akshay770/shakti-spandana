const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { isValidRazorpaySignature } = require("../lib/providers");

test("accepts a valid Razorpay order/payment signature", () => {
  process.env.RAZORPAY_KEY_SECRET = "test-secret";
  const orderId = "order_test_123";
  const paymentId = "pay_test_456";
  const signature = crypto
    .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");

  assert.equal(isValidRazorpaySignature(orderId, paymentId, signature), true);
});

test("rejects malformed or incorrect Razorpay signatures", () => {
  process.env.RAZORPAY_KEY_SECRET = "test-secret";

  assert.equal(isValidRazorpaySignature("order_test_123", "pay_test_456", "bad"), false);
  assert.equal(
    isValidRazorpaySignature("order_test_123", "pay_test_456", "0".repeat(64)),
    false,
  );
});
