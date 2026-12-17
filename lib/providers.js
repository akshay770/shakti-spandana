const crypto = require("node:crypto");
const Razorpay = require("razorpay");

function razorpayConfigured() {
  return Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
}

function getRazorpay() {
  if (!razorpayConfigured()) {
    const error = new Error("Razorpay is not configured. Add the test API keys to .env.");
    error.status = 503;
    throw error;
  }

  return new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET,
  });
}

async function createRazorpayOrder(amountPaise, receipt, customerName, email, phone) {
  const razorpay = getRazorpay();
  return razorpay.orders.create({
    amount: amountPaise,
    currency: "INR",
    receipt,
    notes: {
      customer_name: customerName,
      customer_email: email,
      customer_phone: phone,
    },
  });
}

function isValidRazorpaySignature(orderId, paymentId, signature) {
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!secret || typeof signature !== "string" || !/^[a-f0-9]{64}$/i.test(signature)) return false;

  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${orderId}|${paymentId}`)
    .digest();
  let received;
  try {
    received = Buffer.from(signature, "hex");
  } catch {
    return false;
  }
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

async function confirmRazorpayPayment(paymentId, orderId, amountPaise) {
  const razorpay = getRazorpay();
  let payment = await razorpay.payments.fetch(paymentId);

  if (payment.order_id !== orderId || payment.amount !== amountPaise) {
    const error = new Error("Payment does not match this order.");
    error.status = 400;
    throw error;
  }

  if (payment.status === "authorized") {
    payment = await razorpay.payments.capture(paymentId, amountPaise, "INR");
  }

  if (payment.status !== "captured") {
    const error = new Error("Razorpay has not captured this payment yet.");
    error.status = 409;
    throw error;
  }
  return payment;
}

function delhiveryConfigured() {
  return Boolean(
    process.env.DELHIVERY_API_TOKEN &&
      process.env.DELHIVERY_PICKUP_NAME &&
      process.env.DELHIVERY_PICKUP_ADDRESS &&
      process.env.DELHIVERY_PICKUP_CITY &&
      process.env.DELHIVERY_PICKUP_STATE &&
      process.env.DELHIVERY_PICKUP_PIN &&
      process.env.DELHIVERY_PICKUP_PHONE &&
      process.env.DELHIVERY_SELLER_NAME,
  );
}

async function createDelhiveryShipment(order, address, items) {
  if (!delhiveryConfigured()) {
    return {
      status: "needs_setup",
      message: "Add Delhivery token, pickup location, and seller name to .env.",
    };
  }

  const shipment = {
    name: order.customer_name,
    add: address.address,
    pin: address.pincode,
    city: address.city,
    state: address.state,
    country: "India",
    phone: order.phone,
    order: order.id,
    products_desc: items.map((item) => item.name).join(", ").slice(0, 250),
    payment_mode: "Pre-paid",
    total_amount: (order.amount_paise / 100).toFixed(2),
    quantity: String(items.reduce((total, item) => total + item.quantity, 0)),
    weight: String(items.reduce((total, item) => total + item.weight_grams * item.quantity, 0)),
    shipping_mode: "Surface",
    seller_name: process.env.DELHIVERY_SELLER_NAME,
    seller_add: process.env.DELHIVERY_PICKUP_ADDRESS,
  };
  const requestBody = new URLSearchParams({
    format: "json",
    data: JSON.stringify({
      shipments: [shipment],
      pickup_location: {
        name: process.env.DELHIVERY_PICKUP_NAME,
        add: process.env.DELHIVERY_PICKUP_ADDRESS,
        city: process.env.DELHIVERY_PICKUP_CITY,
        state: process.env.DELHIVERY_PICKUP_STATE,
        pin: process.env.DELHIVERY_PICKUP_PIN,
        country: "India",
        phone: process.env.DELHIVERY_PICKUP_PHONE,
      },
    }),
  });
  const baseUrl = (process.env.DELHIVERY_BASE_URL || "https://staging-express.delhivery.com")
    .replace(/\/+$/, "");
  const response = await fetch(`${baseUrl}/api/cmu/create.json`, {
    method: "POST",
    headers: {
      Authorization: `Token ${process.env.DELHIVERY_API_TOKEN}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: requestBody,
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json();

  if (!response.ok || result.success === false) {
    const error = new Error("Delhivery could not create the shipment.");
    error.status = 502;
    error.providerStatus = response.status;
    error.providerResponse = result;
    throw error;
  }

  const waybill = result.packages && result.packages[0] && result.packages[0].waybill;
  if (!waybill) {
    const error = new Error("Delhivery accepted the request without returning a waybill.");
    error.status = 502;
    error.providerResponse = result;
    throw error;
  }

  return { status: "created", tracking: String(waybill), message: "Shipment created." };
}

module.exports = {
  createDelhiveryShipment,
  createRazorpayOrder,
  confirmRazorpayPayment,
  delhiveryConfigured,
  isValidRazorpaySignature,
  razorpayConfigured,
};
