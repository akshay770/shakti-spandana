const crypto = require("node:crypto");
const Razorpay = require("razorpay");

// Keys come only from the environment (RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET).
function razorpayKeys() {
  return {
    keyId: process.env.RAZORPAY_KEY_ID || "",
    keySecret: process.env.RAZORPAY_KEY_SECRET || "",
  };
}

function razorpayConfigured() {
  const { keyId, keySecret } = razorpayKeys();
  return Boolean(keyId && keySecret);
}

// Whether Razorpay accepted the keys: null until checked, or when Razorpay could not be reached.
let keysAccepted = null;

async function checkRazorpayKeys() {
  keysAccepted = null;
  if (!razorpayConfigured()) return null;
  const { keyId, keySecret } = razorpayKeys();
  try {
    await new Razorpay({ key_id: keyId, key_secret: keySecret }).orders.all({ count: 1 });
    keysAccepted = true;
  } catch (cause) {
    if (cause && cause.statusCode === 401) keysAccepted = false;
  }
  return keysAccepted;
}

function razorpayKeysRejected() {
  return keysAccepted === false;
}

// Customers are sent to Razorpay only when keys are set and Razorpay has not turned them down.
function razorpayReady() {
  return razorpayConfigured() && !razorpayKeysRejected();
}

function getRazorpay() {
  if (!razorpayConfigured()) {
    const error = new Error("Online payment is not set up yet. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET on the server.");
    error.status = 503;
    throw error;
  }

  const { keyId, keySecret } = razorpayKeys();
  return new Razorpay({ key_id: keyId, key_secret: keySecret });
}

async function createRazorpayOrder(amountPaise, receipt, customerName, email, phone, currency = "INR") {
  const razorpay = getRazorpay();
  return razorpay.orders.create({
    amount: amountPaise,
    currency,
    receipt,
    notes: {
      customer_name: customerName,
      customer_email: email,
      customer_phone: phone,
    },
  });
}

function isValidRazorpaySignature(orderId, paymentId, signature) {
  const secret = razorpayKeys().keySecret;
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

async function fetchRazorpayPayments(orderId) {
  return (await getRazorpay().orders.fetchPayments(orderId)).items;
}

async function confirmRazorpayPayment(paymentId, orderId, amountPaise, currency = "INR") {
  const razorpay = getRazorpay();
  let payment = await razorpay.payments.fetch(paymentId);

  // The currency is checked for the landing page's dollar orders. Rupee orders are checked as before.
  const wrongCurrency = currency !== "INR" && payment.currency !== currency;
  if (payment.order_id !== orderId || payment.amount !== amountPaise || wrongCurrency) {
    const error = new Error("Payment does not match this order.");
    error.status = 400;
    throw error;
  }

  if (payment.status === "authorized") {
    payment = await razorpay.payments.capture(paymentId, amountPaise, currency);
  }

  if (payment.status !== "captured") {
    const error = new Error("Razorpay has not captured this payment yet.");
    error.status = 409;
    throw error;
  }
  return payment;
}

const delhiveryUrls = { live: "https://track.delhivery.com", test: "https://staging-express.delhivery.com" };

// Details saved in Admin > Settings win over the ones in .env.
let savedDelhivery = null;

function setDelhivery(details) {
  savedDelhivery = details && details.token && details.pickupName ? details : null;
}

function delhiveryDetails() {
  if (savedDelhivery) return { ...savedDelhivery, baseUrl: delhiveryUrls[savedDelhivery.mode] };
  const baseUrl = (process.env.DELHIVERY_BASE_URL || delhiveryUrls.test).replace(/\/+$/, "");
  return {
    token: process.env.DELHIVERY_API_TOKEN || "",
    pickupName: process.env.DELHIVERY_PICKUP_NAME || "",
    mode: baseUrl === delhiveryUrls.live ? "live" : "test",
    baseUrl,
  };
}

function delhiveryConfigured() {
  const { token, pickupName } = delhiveryDetails();
  return Boolean(token && pickupName);
}

function delhiveryError(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

// Returns true, false, or null when Delhivery's answer does not say.
async function delhiveryDeliversTo(pin, { token, baseUrl } = delhiveryDetails(), timeout = 5000) {
  const response = await fetch(`${baseUrl}/c/api/pin-codes/json/?filter_codes=${encodeURIComponent(pin)}`, {
    headers: { Authorization: `Token ${token}` },
    signal: AbortSignal.timeout(timeout),
  });
  if (response.status === 401 || response.status === 403) throw delhiveryError("Delhivery did not accept the API token.", 401);
  if (!response.ok) throw delhiveryError("Delhivery could not check the PIN code.", 503);
  const { delivery_codes: codes } = await response.json();
  if (!Array.isArray(codes)) return null;
  return codes.some((code) => code && code.postal_code && code.postal_code.pre_paid !== "N");
}

// Finds out which account a token belongs to: "live" or "test".
async function findDelhiveryMode(token) {
  for (const mode of ["live", "test"]) {
    try {
      await delhiveryDeliversTo("110001", { token, baseUrl: delhiveryUrls[mode] }, 15000);
      return mode;
    } catch (error) {
      if (error.status !== 401) throw delhiveryError("Could not reach Delhivery to check the token. Please try again.", 503);
    }
  }
  throw delhiveryError("Delhivery did not accept this API token. Copy it again from Delhivery One > Settings > API Setup.", 400);
}

// Delhivery rejects these characters inside shipment data.
const delhiveryText = (value) => String(value).replace(/[&#%;\\]/g, " ").replace(/\s+/g, " ").trim();
const delhiveryPhone = (value) => String(value).replace(/\D/g, "").slice(-10);

async function createDelhiveryShipment(order, address, items) {
  if (!delhiveryConfigured()) {
    return { status: "needs_setup", message: "Connect Delhivery in Admin > Settings first." };
  }

  const details = delhiveryDetails();
  const shipment = {
    name: delhiveryText(order.customer_name),
    add: delhiveryText(address.address),
    pin: address.pincode,
    city: delhiveryText(address.city),
    state: delhiveryText(address.state),
    country: "India",
    phone: delhiveryPhone(order.phone),
    order: order.id,
    products_desc: delhiveryText(items.map((item) => item.name).join(", ")).slice(0, 250),
    payment_mode: "Pre-paid",
    total_amount: (order.amount_paise / 100).toFixed(2),
    quantity: String(items.reduce((total, item) => total + item.quantity, 0)),
    weight: String(items.reduce((total, item) => total + item.weight_grams * item.quantity, 0)),
    shipping_mode: "Surface",
  };
  const requestBody = new URLSearchParams({
    format: "json",
    data: JSON.stringify({
      shipments: [shipment],
      // Delhivery looks up the address by this name, so it must match Delhivery One exactly.
      pickup_location: { name: details.pickupName },
    }),
  });
  let response;
  let result;
  try {
    response = await fetch(`${details.baseUrl}/api/cmu/create.json`, {
      method: "POST",
      headers: {
        Authorization: `Token ${details.token}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: requestBody,
      signal: AbortSignal.timeout(15000),
    });
    if (response.status === 401) throw delhiveryError("Delhivery did not accept the API token. Update it in Settings.", 502);
    result = await response.json();
  } catch (error) {
    if (error.status) throw error;
    // The shipment may exist even though the reply was lost.
    throw delhiveryError("Delhivery did not reply properly. Look for this order in Delhivery One before sending it again.", 502);
  }

  const parcel = (result.packages && result.packages[0]) || {};
  if (!response.ok || result.success === false || !parcel.waybill || parcel.status === "Fail") {
    const reason = [parcel.remarks, result.rmk].flat().filter((text) => typeof text === "string" && text.trim())[0];
    throw delhiveryError(`Delhivery did not create the shipment${reason ? `: ${reason.trim().slice(0, 300)}` : "."}`, 502);
  }

  return { status: "created", tracking: String(parcel.waybill), message: "Shipment created." };
}

module.exports = {
  createDelhiveryShipment,
  createRazorpayOrder,
  confirmRazorpayPayment,
  delhiveryConfigured,
  delhiveryDeliversTo,
  delhiveryDetails,
  fetchRazorpayPayments,
  findDelhiveryMode,
  isValidRazorpaySignature,
  checkRazorpayKeys,
  razorpayConfigured,
  razorpayKeys,
  razorpayKeysRejected,
  razorpayReady,
  setDelhivery,
};
