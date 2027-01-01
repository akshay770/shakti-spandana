require("dotenv").config();

const appTimeZone = process.env.APP_TIME_ZONE || "Asia/Kolkata";
new Intl.DateTimeFormat("en-IN", { timeZone: appTimeZone }).format(new Date());
process.env.TZ = appTimeZone;

const crypto = require("node:crypto");
const fs = require("node:fs");
const fsPromises = require("node:fs/promises");
const path = require("node:path");
const compression = require("compression");
const express = require("express");
const helmet = require("helmet");
const { ipKeyGenerator, rateLimit } = require("express-rate-limit");
const multer = require("multer");
const sharp = require("sharp");
const { visitorAddress, visitorCountry } = require("./lib/country");
const { sendBookingEmail, sendLevelOneEmail, sendWorkshopEmail } = require("./lib/email");
const { sendMetaEvent, visitDetails } = require("./lib/meta");
const db = require("./lib/store");
const { ALL_TIMES, PACKAGE_TIMES, addDays, availableSlots } = require("./lib/booking-schedule");
const {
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
} = require("./lib/providers");

const app = express();
const root = __dirname;
const publicDirectory = path.join(root, "public");
// Tests point this at a temporary folder so they never touch real uploads.
const uploadsDirectory = process.env.UPLOADS_DIR ? path.resolve(process.env.UPLOADS_DIR) : path.join(root, "data", "uploads");
const bookingHoldMinutes = 15;
const flatShippingPaise = 9900;
// The paid PDF. It stays outside public/ and uploads/ and is only sent for a paid order.
const guideBookFile = process.env.GUIDE_BOOK_FILE ? path.resolve(process.env.GUIDE_BOOK_FILE) : path.join(root, "data", "guide-book.pdf");
const guideBookPricePaise = 29900;
// The owner's own test purchase, the least Razorpay accepts. The link for it is made in Admin.
const testPurchasePaise = 100;
const testPurchaseMinutes = 30;
// Everyone sees rupees unless LANDING_DOLLARS=true. Then visitors outside India pay in US dollars. These are in cents.
const landingDollars = process.env.LANDING_DOLLARS === "true";
const levelOneDollarCents = 1900;
const guideBookDollarCents = 400;
// The offer price on the Level 1 landing page. The main site keeps charging the price set in Admin.
const levelOneOfferPaise = 199900;
const levelOneOfferMs = 5 * 60 * 1000;
// A purchase started in the last seconds may arrive a little late.
const levelOneOfferGraceMs = 20 * 1000;
// The Reiki Level 1 landing page for ads has its own address and its own folder; the main site does not show it.
const landingDirectory = path.join(root, "landing");
const landingHost = (process.env.LANDING_HOST || "app.reikishakthi.com").toLowerCase();
const siteUrl = (process.env.SITE_URL || "https://reikishakthi.com").replace(/\/+$/, "");
const allowedCategories = new Set(["crystals", "books", "reiki"]);
const allowedImageTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);

fs.mkdirSync(uploadsDirectory, { recursive: true });

const imageUpload = multer({
  storage: multer.memoryStorage(),
  // The healer form sends one part per ticked session and time, so parts leaves room for many sessions.
  limits: { fileSize: 5 * 1024 * 1024, files: 1, parts: 100 },
  fileFilter(_req, file, callback) {
    if (!allowedImageTypes.has(file.mimetype)) {
      return callback(httpError(400, "Upload a JPG, PNG, WebP, or AVIF image."));
    }
    return callback(null, true);
  },
});

const guideBookUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 1, parts: 5 },
}).single("guideBook");

app.disable("x-powered-by");
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        // Meta Pixel loads from connect.facebook.net and reports to www.facebook.com.
        connectSrc: ["'self'", "https://*.razorpay.com", "https://www.facebook.com", "https://connect.facebook.net"],
        fontSrc: ["'self'"],
        formAction: ["'self'", "https://api.razorpay.com"],
        frameAncestors: ["'none'"],
        frameSrc: ["https://api.razorpay.com", "https://*.razorpay.com"],
        imgSrc: ["'self'", "data:", "blob:", "https://www.facebook.com"],
        objectSrc: ["'none'"],
        scriptSrc: ["'self'", "https://checkout.razorpay.com", "https://connect.facebook.net"],
        // Razorpay Checkout injects inline styles into its payment frame.
        styleSrc: ["'self'", "'unsafe-inline'"],
        styleSrcAttr: ["'unsafe-inline'"],
      },
    },
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    // Banks open their approval page in a pop-up from the Razorpay frame.
    crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
  }),
);
app.post(
  "/api/payments/webhook",
  express.raw({ type: "application/json", limit: "64kb" }),
  async (req, res) => {
    const secret = webhookSecret();
    if (!secret) throw httpError(503, "Set RAZORPAY_WEBHOOK_SECRET to enable webhooks.");
    if (!Buffer.isBuffer(req.body)) throw httpError(400, "Expected a JSON webhook payload.");
    const suppliedSignature = req.get("x-razorpay-signature") || "";
    if (!/^[a-f0-9]{64}$/i.test(suppliedSignature)) {
      throw httpError(400, "Webhook signature is missing or invalid.");
    }
    const expectedSignature = crypto
      .createHmac("sha256", secret)
      .update(req.body)
      .digest();
    const receivedSignature = Buffer.from(suppliedSignature, "hex");
    if (!crypto.timingSafeEqual(expectedSignature, receivedSignature)) {
      throw httpError(400, "Webhook signature could not be verified.");
    }

    let event;
    try {
      event = JSON.parse(req.body.toString("utf8"));
    } catch {
      throw httpError(400, "Webhook payload is not valid JSON.");
    }
    if (event.event === "payment.captured") {
      const payment = event.payload && event.payload.payment && event.payload.payment.entity;
      if (!payment || !payment.order_id || !payment.id) {
        throw httpError(400, "Captured payment details are missing from the webhook.");
      }
      await processCapturedPayment(payment.order_id, payment.id);
    }
    res.json({ received: true });
  },
);
app.use(express.json({ limit: "64kb" }));

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function requireText(value, label, maxLength = 200) {
  if (typeof value !== "string") throw httpError(400, `${label} is required.`);
  const text = value.trim();
  if (!text || text.length > maxLength) {
    throw httpError(400, `${label} must be between 1 and ${maxLength} characters.`);
  }
  return text;
}

function optionalText(value, label, maxLength = 200) {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string" || value.trim().length > maxLength) {
    throw httpError(400, `${label} must be at most ${maxLength} characters.`);
  }
  return value.trim();
}

function parsePrice(value) {
  const price = Number(value);
  if (!Number.isFinite(price) || price < 0 || price > 10000000) {
    throw httpError(400, "Enter a valid price in rupees.");
  }
  return Math.round(price * 100);
}

function parsePositiveInteger(value, label, max = 100000) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > max) {
    throw httpError(400, `${label} must be between 1 and ${max}.`);
  }
  return number;
}

function parseActive(value) {
  if (value === undefined) return 1;
  if (value === true || value === 1 || value === "1" || value === "true" || value === "on") return 1;
  if (value === false || value === 0 || value === "0" || value === "false") return 0;
  throw httpError(400, "Active must be true or false.");
}

function parseRemoveImage(value) {
  if (value === undefined || value === false || value === 0 || value === "0" || value === "false") return false;
  if (value === true || value === 1 || value === "1" || value === "true" || value === "on") return true;
  throw httpError(400, "Remove image must be true or false.");
}

async function saveUploadedImage(file) {
  if (!file) return null;
  let image;
  try {
    image = await sharp(file.buffer, { limitInputPixels: 25_000_000 })
      .rotate()
      .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
  } catch {
    throw httpError(400, "The image could not be processed. Upload a valid image under 5 MB.");
  }
  const filename = `${crypto.randomUUID()}.webp`;
  await fsPromises.writeFile(path.join(uploadsDirectory, filename), image, { flag: "wx" });
  return `/uploads/${filename}`;
}

async function removeUploadedImageIfUnused(imagePath) {
  if (typeof imagePath !== "string" || !/^\/uploads\/[a-f0-9-]+\.webp$/i.test(imagePath)) return;
  const referenced = db.prepare(`
    SELECT 1 FROM products WHERE image_path = ?
    UNION ALL
    SELECT 1 FROM services WHERE image_path = ?
    UNION ALL
    SELECT 1 FROM healers WHERE image_path = ?
    UNION ALL
    SELECT 1 FROM workshops WHERE image_path = ?
    UNION ALL
    SELECT 1 FROM gallery_photos WHERE image_path = ?
    UNION ALL
    SELECT 1 FROM settings WHERE value = ?
    LIMIT 1
  `).get(imagePath, imagePath, imagePath, imagePath, imagePath, imagePath);
  if (referenced) return;

  try {
    await fsPromises.unlink(path.join(uploadsDirectory, path.basename(imagePath)));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

function parseCustomer(input) {
  const name = requireText(input && input.name, "Name", 100);
  const email = requireText(input && input.email, "Email", 254).toLowerCase();
  const phone = requireText(input && input.phone, "Phone", 20).replace(/[\s()-]/g, "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw httpError(400, "Enter a valid email address.");
  if (!/^\+?[0-9]{10,15}$/.test(phone)) throw httpError(400, "Enter a valid phone number.");
  return { name, email, phone };
}

function parseAddress(input) {
  if (!input || typeof input !== "object") throw httpError(400, "A delivery address is required.");
  const address = {
    address: requireText(input.address, "Street address", 250),
    city: requireText(input.city, "City", 100),
    state: requireText(input.state, "State", 100),
    pincode: requireText(input.pincode, "PIN code", 6),
  };
  if (!/^[0-9]{6}$/.test(address.pincode)) throw httpError(400, "Enter a valid 6-digit Indian PIN code.");
  return address;
}

function parseItems(input) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 20) {
    throw httpError(400, "Choose between 1 and 20 products.");
  }
  const quantities = new Map();
  for (const item of input) {
    const id = parsePositiveInteger(item && item.productId, "Product");
    const quantity = parsePositiveInteger(item && item.quantity, "Quantity", 10);
    quantities.set(id, (quantities.get(id) || 0) + quantity);
  }

  if ([...quantities.values()].some((quantity) => quantity > 10)) {
    throw httpError(400, "A product quantity cannot exceed 10.");
  }

  const rows = [];
  for (const [id, quantity] of quantities) {
    const product = db.prepare(`
      SELECT id, name, category, price_paise, stock, weight_grams
      FROM products WHERE id = ? AND active = 1
    `).get(id);
    if (!product) throw httpError(400, "A selected product is no longer available.");
    if (product.stock < quantity) throw httpError(409, `${product.name} does not have enough stock.`);
    rows.push({ ...product, quantity });
  }
  return rows;
}

function parseBooking(input) {
  if (!input) return null;
  const serviceId = parsePositiveInteger(input.serviceId, "Session");
  const startsAt = requireText(input.startsAt, "Session time", 16);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(startsAt)) {
    throw httpError(400, "Choose a valid session date and time.");
  }
  const date = startsAt.slice(0, 10);
  const time = startsAt.slice(11);
  const timestamp = new Date(`${startsAt}:00`);
  const [year, month, day] = date.split("-").map(Number);
  const now = new Date();
  const latest = new Date(now.getTime() + 60 * 24 * 60 * 60 * 1000);
  if (
    Number.isNaN(timestamp.getTime()) ||
    timestamp.getFullYear() !== year ||
    timestamp.getMonth() + 1 !== month ||
    timestamp.getDate() !== day ||
    timestamp <= now ||
    timestamp > latest
  ) {
    throw httpError(400, "Choose a future session time within the next 60 days.");
  }
  if (!ALL_TIMES.includes(time)) throw httpError(400, "Choose one of the listed session times.");

  const service = db.prepare(`
    SELECT id, name, duration_minutes, price_paise, days, addon_service_id
    FROM services WHERE id = ? AND active = 1
  `).get(serviceId);
  if (!service) throw httpError(400, "This Reiki session is no longer available.");
  return { ...service, startsAt, date, timestamp };
}

function healerServiceIds(healer) {
  return healer.service_ids ? healer.service_ids.split(",").map(Number) : [];
}

function healerOffers(healer, serviceId) {
  const serviceIds = healerServiceIds(healer);
  return !serviceIds.length || serviceIds.includes(serviceId);
}

function healerTimes(healer) {
  return healer.slot_times ? healer.slot_times.split(",") : [];
}

function parseManualBooking(input) {
  const booking = parseBooking(input);
  const healerId = parsePositiveInteger(input.healerId, "Healer");
  const healer = db.prepare("SELECT id, name, service_ids, slot_times FROM healers WHERE id = ? AND active = 1").get(healerId);
  if (!healer) throw httpError(400, "Choose an available healer.");
  if (!healerOffers(healer, booking.id)) throw httpError(400, "This healer does not offer this session. Choose another healer.");
  return {
    ...booking,
    healerId,
    healerName: healer.name,
    healerTimes: healerTimes(healer),
    addon: parseAddon(booking, input.addon, healer),
  };
}

// The session's add-on package, if the customer ticked it: it starts the day after the session, with the same healer.
function parseAddon(booking, input, healer) {
  if (!input) return null;
  const time = requireText(input.time, "Package time", 5);
  if (!PACKAGE_TIMES.includes(time)) throw httpError(400, "Choose one of the listed package times.");
  const addon = booking.addon_service_id && db.prepare(`
    SELECT id, name, duration_minutes, price_paise, days
    FROM services WHERE id = ? AND active = 1 AND days > 1
  `).get(booking.addon_service_id);
  if (!addon) throw httpError(400, "This add-on package is no longer available.");
  if (!healerOffers(healer, addon.id)) {
    throw httpError(400, "This healer does not offer the add-on package. Choose another healer.");
  }
  const date = addDays(booking.date, 1);
  return { ...addon, date, startsAt: `${date}T${time}` };
}

// The Level 1 initiation is found by its name in Admin, for example "Reiki Level 1 Initiation".
function levelOneService() {
  return db.prepare("SELECT * FROM services WHERE active = 1 AND days = 1 ORDER BY id").all()
    .find((service) => /\blevel\s*1\b/i.test(service.name));
}

// The offer price lasts five minutes each time the page is opened. The page sends the signed opening time along with its
// later requests, so the price charged follows the countdown that the visitor sees.
function signOpening(openedAt) {
  return `${openedAt}.${crypto.createHmac("sha256", process.env.SESSION_SECRET).update(`level-1-offer:${openedAt}`).digest("base64url")}`;
}

function levelOneOpening(req) {
  if (!process.env.SESSION_SECRET) return null;
  const token = req.get("X-Level-One-Opening") || "";
  const expected = Buffer.from(signOpening(token.split(".")[0]));
  const received = Buffer.from(token);
  return expected.length === received.length && crypto.timingSafeEqual(expected, received) ? token : null;
}

function guideBookReady() {
  return fs.existsSync(guideBookFile);
}

// Whether this browser opened the test purchase link from Admin. The link ends after 30 minutes or one paid purchase.
function isTestPurchase(req) {
  const saved = savedSetting("test_purchase") ? JSON.parse(savedSetting("test_purchase")) : null;
  const cookie = (req.headers.cookie || "").split(";").map((part) => part.trim()).find((part) => part.startsWith("test_purchase="));
  return Boolean(cookie) && matchesTestPurchase(saved, cookie.slice("test_purchase=".length));
}

function matchesTestPurchase(saved, token) {
  if (!saved || !saved.token || Date.now() >= saved.expiresAt) return false;
  const expected = Buffer.from(saved.token);
  const received = Buffer.from(token);
  return expected.length === received.length && crypto.timingSafeEqual(expected, received);
}

// What this visitor pays on the landing page, in paise or cents. Rupees, except abroad when dollars are turned on.
// There is no regular price in dollars to strike through.
function levelOnePrices(req, service, opening, graceMs = 0) {
  if (isTestPurchase(req)) return { currency: "INR", offerPrice: testPurchasePaise, regularPrice: null, guideBookPrice: 0, test: true };
  if (landingDollars && (visitorCountry(req) || "IN") !== "IN") {
    return { currency: "USD", offerPrice: levelOneDollarCents, regularPrice: null, guideBookPrice: guideBookDollarCents };
  }
  const offerEnd = opening ? parseInt(opening, 10) + levelOneOfferMs : 0;
  const reduced = service.price_paise > levelOneOfferPaise && Date.now() < offerEnd + graceMs;
  return {
    currency: "INR",
    offerPrice: reduced ? levelOneOfferPaise : service.price_paise,
    regularPrice: reduced ? service.price_paise : null,
    offerEndsAt: reduced ? offerEnd : null,
    guideBookPrice: guideBookPricePaise,
  };
}

// A purchase from the landing page: the Level 1 session, with the guide book if ticked. The time is agreed afterwards.
function parseLevelOne(input, req, customer) {
  if (!input) return null;
  const service = levelOneService();
  if (!service) throw httpError(400, "Reiki Level 1 is not available right now.");
  const guideBook = input.guideBook === true;
  if (guideBook && !guideBookReady()) throw httpError(409, "The guide book is not available right now. Untick it to continue.");
  const prices = levelOnePrices(req, service, levelOneOpening(req));
  if (input.currency && input.currency !== prices.currency) {
    throw httpError(409, "The price for your location has changed. Please reload the page to see it.");
  }
  if (prices.currency !== "INR" && !customer.phone.startsWith("+")) {
    throw httpError(400, "Start your phone number with + and your country code, for example +1.");
  }
  const guideBookPrice = guideBook ? prices.guideBookPrice : 0;
  let price = prices.offerPrice + guideBookPrice;
  if (input.price !== undefined && input.price !== price) {
    price = levelOnePrices(req, service, levelOneOpening(req), levelOneOfferGraceMs).offerPrice + guideBookPrice;
  }
  // Nobody is charged another price than the page showed.
  if (input.price !== undefined && input.price !== price) {
    throw httpError(409, "The price has changed. Please reload the page to see it.");
  }
  return { name: service.name, guideBook, guideBookPrice, ad: parseAdName(input.ad), currency: prices.currency, price, test: Boolean(prices.test) };
}

// Which ad brought the customer, from the landing page address. Only a short plain name is kept.
function parseAdName(value) {
  return typeof value === "string" && /^[a-z0-9-]{1,40}$/.test(value) ? value : null;
}

function guideBookPath(orderId) {
  const order = db.prepare("SELECT guide_book_token FROM orders WHERE id = ? AND status IN ('paid', 'paid_review')").get(orderId);
  return order && order.guide_book_token ? `/guide-book/${order.guide_book_token}` : null;
}

function bookingPricePaise(booking) {
  return booking ? booking.price_paise + (booking.addon ? booking.addon.price_paise : 0) : 0;
}

// A package booking takes its time on every one of its days, so it is returned as if it started on this date.
function activeHealerBookingsOn(date) {
  const cutoff = new Date(Date.now() - bookingHoldMinutes * 60 * 1000).toISOString();
  const held = "(b.status IN ('confirmed', 'review') OR (b.status = 'pending' AND o.created_at >= ?))";
  return db.prepare(`
    SELECT b.order_id, b.healer_id, b.starts_at, b.duration_minutes
    FROM bookings b
    JOIN orders o ON o.id = b.order_id
    WHERE substr(b.starts_at, 1, 10) <= ?
      AND date(substr(b.starts_at, 1, 10), '+' || (b.days - 1) || ' days') >= ?
      AND ${held}
    UNION ALL
    SELECT b.order_id, b.healer_id, b.addon_starts_at, b.addon_duration_minutes
    FROM bookings b
    JOIN orders o ON o.id = b.order_id
    WHERE b.addon_starts_at IS NOT NULL
      AND substr(b.addon_starts_at, 1, 10) <= ?
      AND date(substr(b.addon_starts_at, 1, 10), '+' || (b.addon_days - 1) || ' days') >= ?
      AND ${held}
  `).all(date, date, cutoff, date, date, cutoff).map((booking) => ({ ...booking, starts_at: `${date}${booking.starts_at.slice(10)}` }));
}

// The times still open on the start date, and for a package on each of its days.
function openTimes({ date, days, durationMinutes, healerId, healerTimes, excludeOrderId, now = Date.now() }) {
  let times = null;
  for (let index = 0; index < Math.max(days, 1) && (!times || times.length); index += 1) {
    const day = addDays(date, index);
    const slots = availableSlots({
      date: day,
      durationMinutes,
      healerId,
      healerTimes,
      isPackage: days > 1,
      now: index === 0 ? now : 0,
      bookings: activeHealerBookingsOn(day).filter((other) => other.order_id !== excludeOrderId),
    });
    times = times ? times.filter((time) => slots.includes(time)) : slots;
  }
  return times;
}

function ensureManualBookingAvailable(booking, excludeOrderId) {
  if (!openTimes({
    date: booking.date,
    days: booking.days,
    durationMinutes: booking.duration_minutes,
    healerId: booking.healerId,
    healerTimes: booking.healerTimes,
    excludeOrderId,
  }).includes(booking.startsAt.slice(11))) {
    throw httpError(409, "That healer is no longer available at this time. Choose another healer or date.");
  }
  const { addon } = booking;
  if (addon && !openTimes({
    date: addon.date,
    days: addon.days,
    durationMinutes: addon.duration_minutes,
    healerId: booking.healerId,
    healerTimes: booking.healerTimes,
    excludeOrderId,
  }).includes(addon.startsAt.slice(11))) {
    throw httpError(409, "That healer is no longer available at this package time. Choose another time.");
  }
}

// Checked again once a payment arrives, in case the time was taken while the customer paid.
function paidBookingAvailable(booking, orderId) {
  const healer = db.prepare("SELECT slot_times FROM healers WHERE id = ?").get(booking.healer_id);
  const isOpen = (startsAt, days, durationMinutes) => openTimes({
    date: startsAt.slice(0, 10),
    days,
    durationMinutes,
    healerId: booking.healer_id,
    healerTimes: healer ? healerTimes(healer) : [],
    excludeOrderId: orderId,
    now: 0,
  }).includes(startsAt.slice(11));
  return isOpen(booking.starts_at, booking.days, booking.duration_minutes) &&
    (!booking.addon_starts_at || isOpen(booking.addon_starts_at, booking.addon_days, booking.addon_duration_minutes));
}

function savedSetting(key) {
  return db.prepare("SELECT value FROM settings WHERE key = ?").get(key)?.value || "";
}

function webhookSecret() {
  return process.env.RAZORPAY_WEBHOOK_SECRET || "";
}

function saveSettings(values) {
  const save = db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);
  for (const [key, value] of Object.entries(values)) save.run(key, value);
}

// Never includes the secrets themselves.
function razorpayStatus() {
  const { keyId } = razorpayKeys();
  const configured = razorpayConfigured();
  return {
    configured,
    keyId: configured ? keyId : "",
    testMode: configured && keyId.startsWith("rzp_test_"),
    rejected: razorpayKeysRejected(),
  };
}

// Keys used to be saved from Admin; they now come only from the environment, so old copies are removed.
db.prepare("DELETE FROM settings WHERE key IN ('razorpay_key_id', 'razorpay_key_secret')").run();

// Never includes the API token itself.
function delhiveryStatus() {
  const { pickupName, mode } = delhiveryDetails();
  return { configured: delhiveryConfigured(), pickupName, mode };
}

if (savedSetting("delhivery")) setDelhivery(JSON.parse(savedSetting("delhivery")));

// Checked before payment so nobody pays for an order that cannot be delivered.
async function ensureDeliverable(address) {
  if (!address || !delhiveryConfigured()) return;
  let served = null;
  try {
    served = await delhiveryDeliversTo(address.pincode);
  } catch (error) {
    console.error(`Delhivery PIN code check failed: ${error.message}`);
  }
  if (served === false) throw httpError(400, "Sorry, we cannot deliver to this PIN code. Check it, or contact us for help.");
}

function publicHealer(healer) {
  return {
    id: healer.id,
    name: healer.name,
    title: healer.title,
    bio: healer.bio,
    imagePath: healer.image_path,
    serviceIds: healerServiceIds(healer),
  };
}

function publicProduct(product) {
  return {
    id: product.id,
    name: product.name,
    category: product.category,
    description: product.description,
    pricePaise: product.price_paise,
    stock: product.stock,
    size: product.size,
    imagePath: product.image_path,
  };
}

// Local "YYYY-MM-DDTHH:MM" for now, comparable with stored start times.
function localNow() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

// Seats held by paid, waiting-for-review and recently started orders.
function workshopSeatsTaken(workshopId, excludeOrderId = "") {
  const cutoff = new Date(Date.now() - bookingHoldMinutes * 60 * 1000).toISOString();
  return db.prepare(`
    SELECT COALESCE(SUM(w.seats), 0) AS seats
    FROM workshop_bookings w
    JOIN orders o ON o.id = w.order_id
    WHERE w.workshop_id = ? AND w.order_id != ?
      AND (w.status IN ('confirmed', 'review') OR (w.status = 'pending' AND o.created_at >= ?))
  `).get(workshopId, excludeOrderId, cutoff).seats;
}

function publicWorkshop(workshop) {
  return {
    id: workshop.id,
    title: workshop.title,
    description: workshop.description,
    venue: workshop.venue,
    startsAt: workshop.starts_at,
    pricePaise: workshop.price_paise,
    seatsLeft: Math.max(workshop.seats - workshopSeatsTaken(workshop.id), 0),
    imagePath: workshop.image_path,
  };
}

function parseWorkshopBooking(input) {
  if (!input) return null;
  const workshopId = parsePositiveInteger(input.workshopId, "Workshop");
  const seats = parsePositiveInteger(input.seats, "Seats", 10);
  const workshop = db.prepare("SELECT * FROM workshops WHERE id = ? AND active = 1 AND deleted = 0").get(workshopId);
  if (!workshop || workshop.starts_at <= localNow()) throw httpError(400, "This workshop is no longer open for booking.");
  return { workshop, seats, pricePaise: workshop.price_paise * seats };
}

function ensureWorkshopSeats({ workshop, seats }, excludeOrderId) {
  const left = workshop.seats - workshopSeatsTaken(workshop.id, excludeOrderId);
  if (left < seats) {
    throw httpError(409, left > 0 ? `Only ${left} seat${left > 1 ? "s are" : " is"} left for this workshop.` : "This workshop is full.");
  }
}

function addWorkshopBooking(orderId, { workshop, seats }, status, createdAt) {
  db.prepare(`
    INSERT INTO workshop_bookings (order_id, workshop_id, workshop_title, venue, starts_at, seats, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(orderId, workshop.id, workshop.title, workshop.venue, workshop.starts_at, seats, status, createdAt);
}

function publicService(service) {
  return {
    id: service.id,
    name: service.name,
    description: service.description,
    durationMinutes: service.duration_minutes,
    days: service.days,
    pricePaise: service.price_paise,
    imagePath: service.image_path,
    addonServiceId: service.addon_service_id || null,
  };
}

function makeAdminCookie() {
  const expiresAt = Date.now() + 8 * 60 * 60 * 1000;
  const payload = Buffer.from(String(expiresAt)).toString("base64url");
  const signature = crypto
    .createHmac("sha256", process.env.SESSION_SECRET)
    .update(payload)
    .digest("base64url");
  return `${payload}.${signature}`;
}

function isAdminRequest(req) {
  if (!process.env.SESSION_SECRET) return false;
  const cookie = (req.headers.cookie || "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("rwsh_admin="));
  if (!cookie) return false;
  const token = decodeURIComponent(cookie.slice("rwsh_admin=".length));
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return false;
  const expected = crypto
    .createHmac("sha256", process.env.SESSION_SECRET)
    .update(payload)
    .digest();
  let received;
  try {
    received = Buffer.from(signature, "base64url");
  } catch {
    return false;
  }
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) return false;
  const expiresAt = Number(Buffer.from(payload, "base64url").toString("utf8"));
  return Number.isFinite(expiresAt) && expiresAt > Date.now();
}

function requireAdmin(req, res, next) {
  if (!isAdminRequest(req)) return res.status(401).json({ error: "Please sign in as an admin." });
  return next();
}

function setAdminCookie(res, token) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `rwsh_admin=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${secure}`,
  );
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
});
const mainCheckoutLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-8",
  legacyHeaders: false,
});

// The landing page has its own limit, counted for each visitor. By connection address, everyone behind the
// reverse proxy would share one limit, which a busy ad could use up.
const landingCheckoutLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(visitorAddress(req) || ""),
  validate: { xForwardedForHeader: false },
});
const checkoutLimiter = (req, res, next) =>
  (req.hostname === landingHost ? landingCheckoutLimiter : mainCheckoutLimiter)(req, res, next);

const compressLanding = compression();
const landingFiles = express.static(landingDirectory, {
  maxAge: "1h",
  setHeaders(res, filePath) {
    if (filePath.endsWith(".html")) res.setHeader("Cache-Control", "no-cache");
  },
});
// What the landing page shares with the main site. Any other address there goes to the main site.
const landingShared = /^\/(api\/(?!admin)|images\/|fonts\/|uploads\/|icons\/|guide-book\/|site\.js$|site-config\.js$|favicon\.ico$)/;
app.use((req, res, next) => {
  if (req.hostname !== landingHost) return next();
  const respond = () => landingFiles(req, res, (error) => {
    if (error || landingShared.test(req.path)) return next(error);
    return res.redirect(302, siteUrl + req.path);
  });
  return req.path.startsWith("/api/") ? respond() : compressLanding(req, res, respond);
});

app.get("/logo.png", (req, res) => {
  res.sendFile(path.join(root, "Shakti Spandana Spiritual Lotus Emblem.png"));
});
app.get("/favicon.ico", (req, res) => {
  res.sendFile(path.join(root, "icons", "favicon.ico"));
});
app.use("/icons", express.static(path.join(root, "icons"), { maxAge: "1d" }));
app.use("/uploads", express.static(uploadsDirectory, { maxAge: "1h", index: false }));
app.use(express.static(publicDirectory, {
  maxAge: "1h",
  setHeaders(res, filePath) {
    // Pages must always be fresh so a new release shows without a hard refresh.
    if (filePath.endsWith(".html")) res.setHeader("Cache-Control", "no-cache");
  },
}));
app.get("/admin", (req, res) => {
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.sendFile(path.join(publicDirectory, "admin.html"));
});

// Public settings every page reads: the WhatsApp number and the Meta Pixel ID, both from the environment.
function siteConfig() {
  const whatsappNumber = (process.env.WHATSAPP_NUMBER || "").replace(/\D/g, "");
  const pixelId = (process.env.META_PIXEL_ID || "").trim();
  return {
    whatsappNumber: /^[0-9]{10,15}$/.test(whatsappNumber) ? whatsappNumber : "",
    pixelId: /^[0-9]{5,20}$/.test(pixelId) ? pixelId : "",
  };
}
app.get("/site-config.js", (req, res) => {
  res.type("application/javascript").setHeader("Cache-Control", "no-cache");
  res.send(`window.shaktiSite = ${JSON.stringify(siteConfig())};\n`);
});

const policyPages = ["privacy", "terms", "refund", "shipping", "contact", "disclaimer"];
for (const page of policyPages) {
  app.get(`/${page}`, (req, res) => res.sendFile(path.join(publicDirectory, "pages", `${page}.html`)));
}

app.get("/api/level-1", (req, res) => {
  const service = levelOneService();
  let opening = levelOneOpening(req);
  if (!opening && process.env.SESSION_SECRET) opening = signOpening(Date.now());
  const prices = service ? levelOnePrices(req, service, opening) : null;
  res.setHeader("Cache-Control", "private, no-store");
  res.json({
    service: service ? publicService(service) : null,
    healers: db.prepare("SELECT * FROM healers WHERE active = 1 ORDER BY id").all().map(publicHealer),
    ...prices,
    guideBookPrice: prices && guideBookReady() ? prices.guideBookPrice : null,
    onlinePaymentReady: razorpayReady(),
    opening,
    now: Date.now(), // The countdown follows this clock, not the visitor's.
  });
});

// Opens the landing page for the test purchase. The cookie keeps the secret out of the page's address.
app.get("/api/test-purchase/:token", (req, res) => {
  const saved = savedSetting("test_purchase") ? JSON.parse(savedSetting("test_purchase")) : null;
  res.setHeader("Cache-Control", "private, no-store");
  if (req.hostname !== landingHost || !matchesTestPurchase(saved, req.params.token)) {
    return res.status(404).type("text").send("This test link has ended or was already used. Make a new one in Admin, under Settings.");
  }
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `test_purchase=${saved.token}; HttpOnly; SameSite=Lax; Path=/api; Max-Age=${testPurchaseMinutes * 60}${secure}`);
  return res.redirect(302, "/#book");
});

// The token is random and is given out only after payment.
app.get("/guide-book/:token", (req, res) => {
  const order = db.prepare("SELECT 1 FROM orders WHERE guide_book_token = ? AND status IN ('paid', 'paid_review')").get(req.params.token);
  if (!order || !guideBookReady()) return res.status(404).type("text").send("This guide book link is not valid. Please contact us for help.");
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  return res.download(guideBookFile, "Reiki-Level-1-Guide-Book.pdf");
});

app.get("/api/health", (req, res) => res.json({ status: "ok" }));

app.get("/api/catalog", (req, res) => {
  const products = db.prepare("SELECT * FROM products WHERE active = 1 ORDER BY id").all();
  const services = db.prepare("SELECT * FROM services WHERE active = 1 ORDER BY id").all();
  const workshops = db.prepare("SELECT * FROM workshops WHERE active = 1 AND deleted = 0 AND starts_at > ? ORDER BY starts_at")
    .all(localNow());
  const gallery = db.prepare("SELECT id, image_path, caption FROM gallery_photos ORDER BY id DESC").all();
  res.json({
    products: products.map(publicProduct),
    services: services.map(publicService),
    workshops: workshops.map(publicWorkshop),
    gallery: gallery.map((photo) => ({ id: photo.id, imagePath: photo.image_path, caption: photo.caption })),
    onlinePaymentReady: razorpayReady(),
    shippingFeePaise: flatShippingPaise,
  });
});

app.get("/api/healers", (req, res) => {
  const healers = db.prepare("SELECT * FROM healers WHERE active = 1 ORDER BY id").all();
  res.json({ healers: healers.map(publicHealer) });
});

app.get("/api/availability", (req, res) => {
  const date = typeof req.query.date === "string" ? req.query.date : "";
  const serviceId = Number(req.query.serviceId);
  const healerId = Number(req.query.healerId);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isInteger(serviceId) || serviceId < 1 ||
      !Number.isInteger(healerId) || healerId < 1) {
    return res.status(400).json({ error: "Choose a valid date, session, and healer." });
  }
  const service = db.prepare("SELECT duration_minutes, days FROM services WHERE id = ? AND active = 1")
    .get(serviceId);
  if (!service) return res.status(404).json({ error: "This Reiki session is not available." });
  const healer = db.prepare("SELECT id, service_ids, slot_times FROM healers WHERE id = ? AND active = 1").get(healerId);
  if (!healer) return res.status(404).json({ error: "This healer is not available." });
  if (!healerOffers(healer, serviceId)) return res.status(400).json({ error: "This healer does not offer this session." });
  return res.json({
    slots: openTimes({
      date,
      days: service.days,
      durationMinutes: service.duration_minutes,
      healerId,
      healerTimes: healerTimes(healer),
    }),
  });
});

app.post("/api/admin/login", loginLimiter, (req, res) => {
  const password = req.body && req.body.password;
  if (!process.env.ADMIN_PASSWORD || !process.env.SESSION_SECRET) {
    return res.status(503).json({ error: "Set ADMIN_PASSWORD and SESSION_SECRET in .env to enable admin sign-in." });
  }
  if (typeof password !== "string") return res.status(400).json({ error: "Enter the admin password." });
  const expected = crypto.createHash("sha256").update(process.env.ADMIN_PASSWORD).digest();
  const received = crypto.createHash("sha256").update(password).digest();
  if (!crypto.timingSafeEqual(expected, received)) {
    return res.status(401).json({ error: "Incorrect admin password." });
  }
  setAdminCookie(res, makeAdminCookie());
  return res.json({ authenticated: true });
});

app.post("/api/admin/logout", requireAdmin, (req, res) => {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `rwsh_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`);
  res.json({ authenticated: false });
});

app.get("/api/admin/me", (req, res) => res.json({ authenticated: isAdminRequest(req) }));

app.get("/api/admin/settings", requireAdmin, (req, res) => {
  res.json({
    razorpay: razorpayStatus(),
    delhivery: delhiveryStatus(),
    guideBook: guideBookStatus(),
    meta: metaStatus(),
  });
});

// Never includes the access token itself.
function metaStatus() {
  return { pixelId: siteConfig().pixelId, connected: Boolean(savedSetting("meta_token")), lastSentAt: savedSetting("meta_last_sent"), problem: metaProblem };
}

app.put("/api/admin/meta", requireAdmin, async (req, res) => {
  const { pixelId } = siteConfig();
  if (!pixelId) throw httpError(400, "Set META_PIXEL_ID on the server first.");
  const token = requireText(req.body && req.body.token, "Access token", 1000);
  if (/\s/.test(token)) throw httpError(400, "The access token cannot contain spaces.");
  try {
    // Shows in Events Manager under its own name, so it never counts as a purchase.
    await sendMetaEvent({ token, pixelId }, {
      event_name: "ServerConnected",
      event_time: Math.floor(Date.now() / 1000),
      event_id: crypto.randomUUID(),
      event_source_url: `https://${landingHost}/`,
      user_data: visitDetails(req, visitorAddress(req)),
    });
  } catch (error) {
    console.error(`Meta connection check failed: ${error.message}`);
    throw httpError(400, error.refused ? `Meta did not accept this token: ${error.message}` : "Meta could not be reached. Please try again in a few minutes.");
  }
  saveSettings({ meta_token: token });
  metaProblem = "";
  sendMetaPurchases();
  res.json({ meta: metaStatus() });
});

app.post("/api/admin/test-purchase", requireAdmin, (req, res) => {
  const token = crypto.randomBytes(24).toString("base64url");
  saveSettings({ test_purchase: JSON.stringify({ token, expiresAt: Date.now() + testPurchaseMinutes * 60 * 1000 }) });
  res.status(201).json({ url: `https://${landingHost}/api/test-purchase/${token}`, minutes: testPurchaseMinutes });
});

function guideBookStatus() {
  if (!guideBookReady()) return { ready: false };
  const { size, mtime } = fs.statSync(guideBookFile);
  return { ready: true, size, updatedAt: mtime.toISOString() };
}

// Saves the guide book sold on the Level 1 landing page. Earlier buyers' links then give the new file.
app.put("/api/admin/guide-book", requireAdmin, (req, res, next) => {
  guideBookUpload(req, res, (error) => {
    if (error) {
      return next(httpError(400, error.code === "LIMIT_FILE_SIZE" ? "The PDF must be 25 MB or smaller." : "The file could not be read. Please try again."));
    }
    return next();
  });
}, (req, res) => {
  if (!req.file || req.file.buffer.subarray(0, 5).toString("latin1") !== "%PDF-") throw httpError(400, "Choose the guide book as a PDF file.");
  // Written beside the old file first, so nobody downloads half a book.
  const temporary = `${guideBookFile}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(temporary, req.file.buffer);
    fs.renameSync(temporary, guideBookFile);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
  res.json({ guideBook: guideBookStatus() });
});

app.put("/api/admin/delhivery", requireAdmin, async (req, res) => {
  const pickupName = requireText(req.body && req.body.pickupName, "Pickup location name", 100);
  // A blank token means "keep the saved one".
  const token = optionalText(req.body.token, "API token", 200) || delhiveryDetails().token;
  if (!token) throw httpError(400, "Enter the API token.");
  if (/\s/.test(token)) throw httpError(400, "The API token cannot contain spaces.");
  const details = { token, pickupName, mode: await findDelhiveryMode(token) };
  saveSettings({ delhivery: JSON.stringify(details) });
  setDelhivery(details);
  res.json({ delhivery: delhiveryStatus() });
});

app.get("/api/admin/products", requireAdmin, (req, res) => {
  const products = db.prepare("SELECT * FROM products WHERE deleted = 0 ORDER BY id DESC").all();
  res.json({ products });
});

function handleImageUpload(req, res, next) {
  imageUpload.single("image")(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError) {
      const message = {
        LIMIT_FILE_SIZE: "Image files must be 5 MB or smaller.",
        LIMIT_FILE_COUNT: "Upload one image at a time.",
        LIMIT_UNEXPECTED_FILE: "Upload one image at a time.",
        LIMIT_PART_COUNT: "This form has too many fields to save at once. Untick some options and try again.",
        LIMIT_FIELD_COUNT: "This form has too many fields to save at once. Untick some options and try again.",
      }[error.code] || "The form could not be read. Please try again.";
      return next(httpError(400, message));
    }
    return next(error);
  });
}

function normalizeProduct(input) {
  const name = requireText(input && input.name, "Product name", 100);
  const category = requireText(input && input.category, "Category", 20).toLowerCase();
  if (!allowedCategories.has(category)) {
    throw httpError(400, "Choose crystals, books, or Reiki products.");
  }
  const stock = Number(input.stock);
  if (!Number.isInteger(stock) || stock < 0 || stock > 10000) {
    throw httpError(400, "Stock must be between 0 and 10000.");
  }
  return {
    name,
    category,
    description: requireText(input.description, "Description", 1000),
    pricePaise: parsePrice(input.price),
    stock,
    weightGrams: parsePositiveInteger(input.weightGrams, "Shipping weight", 100000),
    size: optionalText(input.size, "Size", 60),
    active: parseActive(input.active),
  };
}

app.post("/api/admin/products", requireAdmin, handleImageUpload, async (req, res) => {
  const product = normalizeProduct(req.body);
  const imagePath = await saveUploadedImage(req.file);
  let result;
  try {
    result = db.prepare(`
      INSERT INTO products (name, category, description, price_paise, stock, weight_grams, size, active, image_path, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      product.name, product.category, product.description, product.pricePaise,
      product.stock, product.weightGrams, product.size, product.active, imagePath, new Date().toISOString(),
    );
  } catch (error) {
    if (imagePath) await removeUploadedImageIfUnused(imagePath);
    throw error;
  }
  const created = db.prepare("SELECT * FROM products WHERE id = ?").get(result.lastInsertRowid);
  res.status(201).json({ product: created });
});

app.put("/api/admin/products/:id", requireAdmin, handleImageUpload, async (req, res) => {
  const id = parsePositiveInteger(req.params.id, "Product");
  const product = normalizeProduct(req.body);
  const existing = db.prepare("SELECT image_path FROM products WHERE id = ? AND deleted = 0").get(id);
  if (!existing) throw httpError(404, "Product not found.");
  const removeImage = parseRemoveImage(req.body.removeImage);
  const newImagePath = await saveUploadedImage(req.file);
  const imagePath = newImagePath || (removeImage ? null : existing.image_path);
  let result;
  try {
    result = db.prepare(`
      UPDATE products SET name = ?, category = ?, description = ?, price_paise = ?,
        stock = ?, weight_grams = ?, size = ?, active = ?, image_path = ? WHERE id = ?
    `).run(
      product.name, product.category, product.description, product.pricePaise,
      product.stock, product.weightGrams, product.size, product.active, imagePath, id,
    );
  } catch (error) {
    if (newImagePath) await removeUploadedImageIfUnused(newImagePath);
    throw error;
  }
  if (!result.changes) throw httpError(404, "Product not found.");
  if (existing.image_path && existing.image_path !== imagePath) {
    await removeUploadedImageIfUnused(existing.image_path);
  }
  res.json({ product: db.prepare("SELECT * FROM products WHERE id = ?").get(id) });
});

app.delete("/api/admin/products/:id", requireAdmin, (req, res) => {
  const id = parsePositiveInteger(req.params.id, "Product");
  const result = db.prepare("UPDATE products SET active = 0 WHERE id = ?").run(id);
  if (!result.changes) throw httpError(404, "Product not found.");
  res.json({ archived: true });
});

app.get("/api/admin/services", requireAdmin, (req, res) => {
  const services = db.prepare("SELECT * FROM services WHERE deleted = 0 ORDER BY id DESC").all();
  res.json({ services });
});

function normalizeService(input) {
  return {
    name: requireText(input && input.name, "Session name", 100),
    description: requireText(input.description, "Description", 1000),
    durationMinutes: parsePositiveInteger(input.durationMinutes, "Duration", 300),
    days: input.days === undefined || input.days === "" ? 1 : parsePositiveInteger(input.days, "Number of days", 60),
    pricePaise: parsePrice(input.price),
    active: parseActive(input.active),
    addonServiceId: input.addonServiceId ? parsePositiveInteger(input.addonServiceId, "Add-on package") : null,
  };
}

// An add-on must be a package (more than one day), and never the session itself.
function ensureAddonPackage(addonServiceId, ownId) {
  if (!addonServiceId) return;
  const addon = db.prepare("SELECT id, days FROM services WHERE id = ? AND deleted = 0").get(addonServiceId);
  if (!addon || addon.days < 2 || addon.id === ownId) {
    throw httpError(400, "Choose a package of more than one day as the add-on.");
  }
}

app.post("/api/admin/services", requireAdmin, handleImageUpload, async (req, res) => {
  const service = normalizeService(req.body);
  ensureAddonPackage(service.addonServiceId);
  const imagePath = await saveUploadedImage(req.file);
  let result;
  try {
    result = db.prepare(`
      INSERT INTO services (name, description, duration_minutes, days, price_paise, active, addon_service_id, image_path, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      service.name, service.description, service.durationMinutes, service.days,
      service.pricePaise, service.active, service.addonServiceId, imagePath, new Date().toISOString(),
    );
  } catch (error) {
    if (imagePath) await removeUploadedImageIfUnused(imagePath);
    throw error;
  }
  const created = db.prepare("SELECT * FROM services WHERE id = ?").get(result.lastInsertRowid);
  res.status(201).json({ service: created });
});

app.put("/api/admin/services/:id", requireAdmin, handleImageUpload, async (req, res) => {
  const id = parsePositiveInteger(req.params.id, "Session");
  const service = normalizeService(req.body);
  const existing = db.prepare("SELECT image_path FROM services WHERE id = ? AND deleted = 0").get(id);
  if (!existing) throw httpError(404, "Session not found.");
  ensureAddonPackage(service.addonServiceId, id);
  const removeImage = parseRemoveImage(req.body.removeImage);
  const newImagePath = await saveUploadedImage(req.file);
  const imagePath = newImagePath || (removeImage ? null : existing.image_path);
  let result;
  try {
    result = db.prepare(`
      UPDATE services SET name = ?, description = ?, duration_minutes = ?, days = ?, price_paise = ?, active = ?,
        addon_service_id = ?, image_path = ?
      WHERE id = ?
    `).run(
      service.name, service.description, service.durationMinutes, service.days,
      service.pricePaise, service.active, service.addonServiceId, imagePath, id,
    );
  } catch (error) {
    if (newImagePath) await removeUploadedImageIfUnused(newImagePath);
    throw error;
  }
  if (!result.changes) throw httpError(404, "Session not found.");
  if (existing.image_path && existing.image_path !== imagePath) {
    await removeUploadedImageIfUnused(existing.image_path);
  }
  res.json({ service: db.prepare("SELECT * FROM services WHERE id = ?").get(id) });
});

app.delete("/api/admin/services/:id", requireAdmin, (req, res) => {
  const id = parsePositiveInteger(req.params.id, "Session");
  const result = db.prepare("UPDATE services SET active = 0 WHERE id = ?").run(id);
  if (!result.changes) throw httpError(404, "Session not found.");
  res.json({ archived: true });
});

app.get("/api/admin/healers", requireAdmin, (req, res) => {
  res.json({ healers: db.prepare("SELECT * FROM healers WHERE deleted = 0 ORDER BY id DESC").all() });
});

function normalizeHealer(input) {
  return {
    name: requireText(input && input.name, "Healer name", 100),
    title: optionalText(input && input.title, "Healer title", 160),
    bio: optionalText(input && input.bio, "Healer bio", 1000),
    active: parseActive(input && input.active),
    serviceIds: parseHealerServiceIds(input && input.serviceIds),
    slotTimes: parseHealerTimes(input && input.slotTimes),
  };
}

// Ticking every time is stored as "all".
function parseHealerTimes(value) {
  const times = ALL_TIMES.filter((time) => [].concat(value ?? []).includes(time));
  if (!times.length) throw httpError(400, "Tick at least one time this healer is available.");
  return times.length === ALL_TIMES.length ? "" : times.join(",");
}

// Ticking every current session is stored as "all", so sessions added later are offered too.
function parseHealerServiceIds(value) {
  const chosen = [...new Set([].concat(value ?? []).map(Number))];
  const allIds = db.prepare("SELECT id FROM services WHERE deleted = 0").all().map((service) => service.id);
  const serviceIds = chosen.filter((id) => allIds.includes(id));
  if (!serviceIds.length) throw httpError(400, "Tick at least one session this healer offers.");
  return allIds.every((id) => serviceIds.includes(id)) ? "" : serviceIds.sort((a, b) => a - b).join(",");
}

app.post("/api/admin/healers", requireAdmin, handleImageUpload, async (req, res) => {
  const healer = normalizeHealer(req.body);
  const imagePath = await saveUploadedImage(req.file);
  let result;
  try {
    result = db.prepare(`
      INSERT INTO healers (name, title, bio, active, image_path, service_ids, slot_times, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(healer.name, healer.title, healer.bio, healer.active, imagePath, healer.serviceIds, healer.slotTimes, new Date().toISOString());
  } catch (error) {
    if (imagePath) await removeUploadedImageIfUnused(imagePath);
    throw error;
  }
  res.status(201).json({ healer: db.prepare("SELECT * FROM healers WHERE id = ?").get(result.lastInsertRowid) });
});

app.put("/api/admin/healers/:id", requireAdmin, handleImageUpload, async (req, res) => {
  const id = parsePositiveInteger(req.params.id, "Healer");
  const healer = normalizeHealer(req.body);
  const existing = db.prepare("SELECT image_path FROM healers WHERE id = ? AND deleted = 0").get(id);
  if (!existing) throw httpError(404, "Healer not found.");
  const removeImage = parseRemoveImage(req.body.removeImage);
  const newImagePath = await saveUploadedImage(req.file);
  const imagePath = newImagePath || (removeImage ? null : existing.image_path);
  try {
    db.prepare(`
      UPDATE healers SET name = ?, title = ?, bio = ?, active = ?, image_path = ?, service_ids = ?, slot_times = ? WHERE id = ?
    `).run(healer.name, healer.title, healer.bio, healer.active, imagePath, healer.serviceIds, healer.slotTimes, id);
  } catch (error) {
    if (newImagePath) await removeUploadedImageIfUnused(newImagePath);
    throw error;
  }
  if (existing.image_path && existing.image_path !== imagePath) {
    await removeUploadedImageIfUnused(existing.image_path);
  }
  res.json({ healer: db.prepare("SELECT * FROM healers WHERE id = ?").get(id) });
});

app.delete("/api/admin/healers/:id", requireAdmin, (req, res) => {
  const id = parsePositiveInteger(req.params.id, "Healer");
  const result = db.prepare("UPDATE healers SET active = 0 WHERE id = ?").run(id);
  if (!result.changes) throw httpError(404, "Healer not found.");
  res.json({ archived: true });
});

app.get("/api/admin/workshops", requireAdmin, (req, res) => {
  const workshops = db.prepare("SELECT * FROM workshops WHERE deleted = 0 ORDER BY starts_at DESC").all()
    .map((workshop) => ({ ...workshop, seats_taken: workshopSeatsTaken(workshop.id) }));
  res.json({ workshops });
});

function normalizeWorkshop(input) {
  const date = requireText(input && input.date, "Date", 10);
  const time = requireText(input && input.time, "Time", 5);
  const startsAt = `${date}T${time}`;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(startsAt) || Number.isNaN(new Date(`${startsAt}:00`).getTime())) {
    throw httpError(400, "Choose a valid workshop date and time.");
  }
  return {
    title: requireText(input.title, "Workshop name", 120),
    description: optionalText(input.description, "Description", 1500),
    venue: requireText(input.venue, "Venue", 300),
    startsAt,
    pricePaise: parsePrice(input.price),
    seats: parsePositiveInteger(input.seats, "Seats", 1000),
    active: parseActive(input.active),
  };
}

app.post("/api/admin/workshops", requireAdmin, handleImageUpload, async (req, res) => {
  const workshop = normalizeWorkshop(req.body);
  const imagePath = await saveUploadedImage(req.file);
  let result;
  try {
    result = db.prepare(`
      INSERT INTO workshops (title, description, venue, starts_at, price_paise, seats, active, image_path, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      workshop.title, workshop.description, workshop.venue, workshop.startsAt, workshop.pricePaise,
      workshop.seats, workshop.active, imagePath, new Date().toISOString(),
    );
  } catch (error) {
    if (imagePath) await removeUploadedImageIfUnused(imagePath);
    throw error;
  }
  res.status(201).json({ workshop: db.prepare("SELECT * FROM workshops WHERE id = ?").get(result.lastInsertRowid) });
});

app.put("/api/admin/workshops/:id", requireAdmin, handleImageUpload, async (req, res) => {
  const id = parsePositiveInteger(req.params.id, "Workshop");
  const workshop = normalizeWorkshop(req.body);
  const existing = db.prepare("SELECT image_path FROM workshops WHERE id = ? AND deleted = 0").get(id);
  if (!existing) throw httpError(404, "Workshop not found.");
  const newImagePath = await saveUploadedImage(req.file);
  const imagePath = newImagePath || (parseRemoveImage(req.body.removeImage) ? null : existing.image_path);
  try {
    db.prepare(`
      UPDATE workshops SET title = ?, description = ?, venue = ?, starts_at = ?, price_paise = ?, seats = ?, active = ?, image_path = ?
      WHERE id = ?
    `).run(
      workshop.title, workshop.description, workshop.venue, workshop.startsAt, workshop.pricePaise,
      workshop.seats, workshop.active, imagePath, id,
    );
  } catch (error) {
    if (newImagePath) await removeUploadedImageIfUnused(newImagePath);
    throw error;
  }
  if (existing.image_path && existing.image_path !== imagePath) await removeUploadedImageIfUnused(existing.image_path);
  res.json({ workshop: db.prepare("SELECT * FROM workshops WHERE id = ?").get(id) });
});

app.delete("/api/admin/workshops/:id", requireAdmin, (req, res) => {
  const id = parsePositiveInteger(req.params.id, "Workshop");
  if (!db.prepare("UPDATE workshops SET active = 0 WHERE id = ?").run(id).changes) throw httpError(404, "Workshop not found.");
  res.json({ archived: true });
});

app.get("/api/admin/gallery", requireAdmin, (req, res) => {
  res.json({ photos: db.prepare("SELECT * FROM gallery_photos ORDER BY id DESC").all() });
});

app.post("/api/admin/gallery", requireAdmin, handleImageUpload, async (req, res) => {
  if (!req.file) throw httpError(400, "Choose a photo to upload.");
  const caption = optionalText(req.body && req.body.caption, "Caption", 200);
  const imagePath = await saveUploadedImage(req.file);
  const result = db.prepare("INSERT INTO gallery_photos (image_path, caption, created_at) VALUES (?, ?, ?)")
    .run(imagePath, caption, new Date().toISOString());
  res.status(201).json({ photo: db.prepare("SELECT * FROM gallery_photos WHERE id = ?").get(result.lastInsertRowid) });
});

app.delete("/api/admin/gallery/:id", requireAdmin, async (req, res) => {
  const id = parsePositiveInteger(req.params.id, "Photo");
  const photo = db.prepare("SELECT image_path FROM gallery_photos WHERE id = ?").get(id);
  if (!photo) throw httpError(404, "Photo not found.");
  db.prepare("DELETE FROM gallery_photos WHERE id = ?").run(id);
  await removeUploadedImageIfUnused(photo.image_path);
  res.json({ deleted: true });
});

for (const [table, label] of [["products", "Product"], ["services", "Session"], ["healers", "Healer"], ["workshops", "Workshop"]]) {
  app.post(`/api/admin/${table}/:id/delete`, requireAdmin, async (req, res) => {
    const id = parsePositiveInteger(req.params.id, label);
    const existing = db.prepare(`SELECT image_path FROM ${table} WHERE id = ? AND deleted = 0`).get(id);
    if (!existing) throw httpError(404, `${label} not found.`);
    db.prepare(`UPDATE ${table} SET active = 0, deleted = 1, image_path = NULL WHERE id = ?`).run(id);
    await removeUploadedImageIfUnused(existing.image_path);
    res.json({ deleted: true });
  });
}

app.get("/api/admin/orders", requireAdmin, (req, res) => {
  const rows = db.prepare("SELECT * FROM orders ORDER BY created_at DESC LIMIT 200").all();
  const getItems = db.prepare("SELECT name, quantity FROM order_items WHERE order_id = ?");
  // The token itself stays here; the link is included only once the order is paid.
  const orders = rows.map(({ guide_book_token: token, meta_visit: visit, ...order }) => ({
    ...order,
    guide_book_path: token ? guideBookPath(order.id) : null,
    items: order.level_one_name
      ? [{ name: order.level_one_name, quantity: 1 }, ...(token ? [{ name: "Reiki Level 1 guide book", quantity: 1 }] : [])]
      : getItems.all(order.id),
  }));
  const bookings = db.prepare(`
    SELECT b.*, o.customer_name, o.email, o.phone, o.status AS payment_status,
      o.payment_method, o.payment_reference
    FROM bookings b
    JOIN orders o ON o.id = b.order_id
    ORDER BY b.created_at DESC
    LIMIT 200
  `).all();
  const workshopBookings = db.prepare(`
    SELECT w.*, o.customer_name, o.email, o.phone, o.status AS payment_status
    FROM workshop_bookings w
    JOIN orders o ON o.id = w.order_id
    ORDER BY w.created_at DESC
    LIMIT 500
  `).all();
  res.json({ orders, bookings, workshopBookings });
});

const shipmentsInProgress = new Set();

async function submitShipment(orderId) {
  const order = db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId);
  if (!order) throw httpError(404, "Order not found.");
  if (order.status !== "paid" && order.status !== "paid_review") {
    throw httpError(409, "Only paid orders can be sent to Delhivery.");
  }
  if (!order.address_json) throw httpError(409, "This order does not have a delivery address.");
  if (order.shipment_status === "created") {
    return { status: "created", tracking: order.shipment_tracking, message: "This order was already sent to Delhivery." };
  }
  if (shipmentsInProgress.has(orderId)) throw httpError(409, "This order is already being sent to Delhivery.");
  const items = db.prepare("SELECT * FROM order_items WHERE order_id = ?").all(orderId);
  if (!items.length) throw httpError(409, "This order does not contain shippable products.");

  shipmentsInProgress.add(orderId);
  try {
    const result = await createDelhiveryShipment(order, JSON.parse(order.address_json), items);
    db.prepare(`
      UPDATE orders SET shipment_status = ?, shipment_tracking = ?, shipment_error = NULL WHERE id = ?
    `).run(result.status, result.tracking || null, orderId);
    return result;
  } catch (error) {
    db.prepare("UPDATE orders SET shipment_status = 'error', shipment_error = ? WHERE id = ?")
      .run(error.message.slice(0, 500), orderId);
    console.error(`Delhivery shipment failed for order ${orderId}: ${error.message}`);
    return { status: "error", message: error.message };
  } finally {
    shipmentsInProgress.delete(orderId);
  }
}

app.post("/api/admin/orders/:id/ship", requireAdmin, async (req, res) => {
  const result = await submitShipment(requireText(req.params.id, "Order ID", 50));
  res.json(result);
});

async function deliverBookingEmail(orderId) {
  const booking = db.prepare(`
    SELECT b.*, o.customer_name, o.email
    FROM bookings b
    JOIN orders o ON o.id = b.order_id
    WHERE b.order_id = ?
  `).get(orderId);
  if (!booking) throw httpError(404, "Booking not found.");
  if (booking.status !== "confirmed" && booking.status !== "review") {
    throw httpError(409, "Only paid bookings can receive a booking email.");
  }
  if (booking.email_status === "sent") return { status: "sent", message: "Booking email already sent." };
  if (booking.email_status === "sending") return { status: "sending", message: "Booking email is already being sent." };

  const claim = db.prepare(`
    UPDATE bookings SET email_status = 'sending', email_error = NULL
    WHERE order_id = ? AND email_status IN ('pending', 'error')
  `).run(orderId);
  if (!claim.changes) {
    const current = db.prepare("SELECT email_status FROM bookings WHERE order_id = ?").get(orderId);
    return { status: current.email_status, message: "Booking email is already being sent." };
  }

  try {
    await sendBookingEmail(booking);
    db.prepare(`
      UPDATE bookings SET email_status = 'sent', email_error = NULL, email_sent_at = ?
      WHERE order_id = ?
    `).run(new Date().toISOString(), orderId);
    return { status: "sent", message: "Booking email sent." };
  } catch (error) {
    db.prepare("UPDATE bookings SET email_status = 'error', email_error = ? WHERE order_id = ?")
      .run(error.message.slice(0, 500), orderId);
    console.error(`Booking email failed for order ${orderId}: ${error.message}`);
    return { status: "error", message: error.message };
  }
}

app.post("/api/admin/bookings/:id/email", requireAdmin, async (req, res) => {
  const bookingId = parsePositiveInteger(req.params.id, "Booking");
  const booking = db.prepare("SELECT order_id FROM bookings WHERE id = ?").get(bookingId);
  if (!booking) throw httpError(404, "Booking not found.");
  res.json(await deliverBookingEmail(booking.order_id));
});

async function deliverWorkshopEmail(orderId) {
  const workshop = db.prepare(`
    SELECT w.*, o.customer_name, o.email
    FROM workshop_bookings w
    JOIN orders o ON o.id = w.order_id
    WHERE w.order_id = ?
  `).get(orderId);
  if (!workshop || !["confirmed", "review"].includes(workshop.status) || workshop.email_status === "sent") return null;
  try {
    await sendWorkshopEmail(workshop);
    db.prepare("UPDATE workshop_bookings SET email_status = 'sent', email_error = NULL WHERE order_id = ?").run(orderId);
    return { status: "sent" };
  } catch (error) {
    db.prepare("UPDATE workshop_bookings SET email_status = 'error', email_error = ? WHERE order_id = ?")
      .run(error.message.slice(0, 500), orderId);
    console.error(`Workshop email failed for order ${orderId}: ${error.message}`);
    return { status: "error", message: error.message };
  }
}

async function deliverLevelOneEmail(orderId) {
  const order = db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId);
  let status = "sent";
  try {
    await sendLevelOneEmail(order);
  } catch (error) {
    status = "error";
    console.error(`Level 1 email failed for order ${orderId}: ${error.message}`);
  }
  db.prepare("UPDATE orders SET level_one_email_status = ? WHERE id = ?").run(status, orderId);
}

// Requests taken before online payment was required can still be approved or rejected here.
app.post("/api/admin/orders/:id/payment/approve", requireAdmin, async (req, res) => {
  const orderId = requireText(req.params.id, "Order ID", 50);
  const approve = db.transaction(() => {
    const order = db.prepare(`
      SELECT * FROM orders
      WHERE id = ? AND payment_method = 'manual_unconfigured'
    `).get(orderId);
    if (!order) throw httpError(404, "Manual payment not found.");
    if (order.status !== "pending_review") throw httpError(409, "Only payments awaiting verification can be approved.");
    if (order.address_json && !order.stock_reserved) {
      throw httpError(409, "The product stock reservation is missing. Do not approve this order.");
    }
    db.prepare(`
      UPDATE orders SET status = 'paid', payment_id = ?, stock_reserved = 0
      WHERE id = ? AND status = 'pending_review'
    `).run(`${order.payment_method}:${orderId}`, orderId);
    db.prepare("UPDATE bookings SET status = 'confirmed' WHERE order_id = ?").run(orderId);
    db.prepare("UPDATE workshop_bookings SET status = 'confirmed' WHERE order_id = ?").run(orderId);
    return { hasBooking: Boolean(db.prepare("SELECT 1 FROM bookings WHERE order_id = ?").get(orderId)), hasItems: Boolean(order.address_json) };
  });
  const result = approve.immediate();
  const bookingEmail = result.hasBooking ? await deliverBookingEmail(orderId) : await deliverWorkshopEmail(orderId);
  const shipment = result.hasItems ? await submitShipment(orderId) : null;
  res.json({ approved: true, bookingEmail, shipment });
});

app.post("/api/admin/orders/:id/payment/reject", requireAdmin, (req, res) => {
  const orderId = requireText(req.params.id, "Order ID", 50);
  const reject = db.transaction(() => {
    const order = db.prepare(`
      SELECT * FROM orders
      WHERE id = ? AND payment_method = 'manual_unconfigured'
    `).get(orderId);
    if (!order) throw httpError(404, "Manual payment not found.");
    if (order.status !== "pending_review") throw httpError(409, "Only payments awaiting verification can be rejected.");
    if (order.stock_reserved) {
      const items = db.prepare("SELECT product_id, quantity FROM order_items WHERE order_id = ?").all(orderId);
      const restore = db.prepare("UPDATE products SET stock = stock + ? WHERE id = ?");
      for (const item of items) restore.run(item.quantity, item.product_id);
    }
    db.prepare("UPDATE orders SET status = 'rejected', stock_reserved = 0 WHERE id = ?").run(orderId);
    db.prepare("UPDATE bookings SET status = 'rejected' WHERE order_id = ?").run(orderId);
    db.prepare("UPDATE workshop_bookings SET status = 'rejected' WHERE order_id = ?").run(orderId);
  });
  reject.immediate();
  res.json({ rejected: true });
});

app.post("/api/checkout", checkoutLimiter, async (req, res) => {
  const customer = parseCustomer(req.body && req.body.customer);
  const items = req.body && req.body.items && req.body.items.length
    ? parseItems(req.body.items)
    : [];
  const booking = req.body && req.body.booking ? parseManualBooking(req.body.booking) : null;
  const workshop = parseWorkshopBooking(req.body && req.body.workshop);
  const levelOne = parseLevelOne(req.body && req.body.levelOne, req, customer);
  // Only the landing page sells in dollars. Its amounts are then in cents.
  const currency = levelOne ? levelOne.currency : "INR";
  // Lets a customer who closed the payment window try again for the slot they are already holding.
  const previousOrderId = optionalText(req.body && req.body.previousOrderId, "Previous order", 50);
  if (workshop && (items.length || booking)) throw httpError(400, "Book a workshop on its own.");
  if (levelOne && (items.length || booking || workshop)) throw httpError(400, "Buy Reiki Level 1 on its own.");
  if (!items.length && !booking && !workshop && !levelOne) throw httpError(400, "Add a product or choose a Reiki session.");
  const address = items.length ? parseAddress(req.body.address) : null;
  await ensureDeliverable(address);
  const shippingFeePaise = items.length ? flatShippingPaise : 0;
  const amountPaise =
    items.reduce((total, item) => total + item.price_paise * item.quantity, 0) +
    shippingFeePaise +
    bookingPricePaise(booking) +
    (levelOne ? levelOne.price : 0) +
    (workshop ? workshop.pricePaise : 0);
  if (amountPaise < 100) throw httpError(400, "The order amount must be at least ₹1.");

  if (booking) ensureManualBookingAvailable(booking, previousOrderId);
  if (workshop) ensureWorkshopSeats(workshop, previousOrderId);

  const internalId = crypto.randomUUID();
  let providerOrder;
  try {
    providerOrder = await createRazorpayOrder(
      amountPaise,
      internalId.slice(0, 40),
      customer.name,
      customer.email,
      customer.phone,
      currency,
    );
  } catch (error) {
    if (error.status) throw error;
    console.error(`Razorpay order failed: ${error.error?.description || error.message || error.statusCode}`);
    throw httpError(503, "Online payment is not available right now. Please try again in a few minutes.");
  }
  const createdAt = new Date().toISOString();
  const saveOrder = db.transaction(() => {
    if (booking && previousOrderId) {
      // The old attempt gives up its slot. If it is somehow paid later, it goes to review.
      db.prepare(`
        UPDATE bookings SET status = 'expired'
        WHERE order_id = ? AND status = 'pending' AND order_id IN (
          SELECT id FROM orders WHERE status = 'pending' AND payment_method = 'razorpay'
        )
      `).run(previousOrderId);
    }
    if (workshop && previousOrderId) {
      db.prepare(`
        UPDATE workshop_bookings SET status = 'expired'
        WHERE order_id = ? AND status = 'pending' AND order_id IN (
          SELECT id FROM orders WHERE status = 'pending' AND payment_method = 'razorpay'
        )
      `).run(previousOrderId);
    }
    if (booking) ensureManualBookingAvailable(booking);
    if (workshop) ensureWorkshopSeats(workshop);
    db.prepare(`
      INSERT INTO orders
        (id, razorpay_order_id, customer_name, email, phone, address_json, amount_paise, shipping_fee_paise,
          level_one_name, guide_book_paise, guide_book_token, ad_name, meta_visit, is_test, currency, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      internalId,
      providerOrder.id,
      customer.name,
      customer.email,
      customer.phone,
      address ? JSON.stringify(address) : null,
      amountPaise,
      shippingFeePaise,
      levelOne ? levelOne.name : null,
      levelOne ? levelOne.guideBookPrice : 0,
      levelOne && levelOne.guideBook ? crypto.randomBytes(24).toString("base64url") : null,
      levelOne ? levelOne.ad : null,
      levelOne && siteConfig().pixelId ? JSON.stringify(visitDetails(req, visitorAddress(req))) : null,
      levelOne && levelOne.test ? 1 : 0,
      currency,
      createdAt,
    );
    const addItem = db.prepare(`
      INSERT INTO order_items
        (order_id, product_id, name, category, price_paise, weight_grams, quantity)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of items) {
      addItem.run(
        internalId, item.id, item.name, item.category, item.price_paise,
        item.weight_grams, item.quantity,
      );
    }
    if (booking) {
      db.prepare(`
        INSERT INTO bookings
          (order_id, service_id, service_name, healer_id, healer_name, starts_at, duration_minutes, days,
            addon_service_id, addon_service_name, addon_starts_at, addon_days, addon_duration_minutes, addon_price_paise,
            created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        internalId,
        booking.id,
        booking.name,
        booking.healerId,
        booking.healerName,
        booking.startsAt,
        booking.duration_minutes,
        booking.days,
        booking.addon ? booking.addon.id : null,
        booking.addon ? booking.addon.name : null,
        booking.addon ? booking.addon.startsAt : null,
        booking.addon ? booking.addon.days : null,
        booking.addon ? booking.addon.duration_minutes : null,
        booking.addon ? booking.addon.price_paise : null,
        createdAt,
      );
    }
    if (workshop) addWorkshopBooking(internalId, workshop, "pending", createdAt);
  });
  saveOrder.immediate();

  res.status(201).json({
    internalOrderId: internalId,
    orderId: providerOrder.id,
    amount: amountPaise,
    shippingFee: shippingFeePaise,
    currency,
    keyId: razorpayKeys().keyId,
    customer,
  });
});

async function processCapturedPayment(orderId, paymentId) {
  const order = db.prepare("SELECT * FROM orders WHERE razorpay_order_id = ?").get(orderId);
  if (!order) throw httpError(404, "Order not found.");
  if (order.status === "paid" || order.status === "paid_review") {
    if (order.payment_id !== paymentId) throw httpError(409, "This order has already been paid.");
    const booking = db.prepare("SELECT * FROM bookings WHERE order_id = ?").get(order.id);
    if (booking && (booking.status === "confirmed" || booking.status === "review")) {
      await deliverBookingEmail(order.id);
    }
    return {
      paid: true,
      orderId: order.id,
      amountPaise: order.amount_paise,
      currency: order.currency,
      status: order.status,
      shipmentStatus: order.shipment_status,
      bookingStatus: (db.prepare("SELECT status FROM bookings WHERE order_id = ?").get(order.id) || {}).status || null,
    };
  }

  await confirmRazorpayPayment(paymentId, orderId, order.amount_paise, order.currency);
  const items = db.prepare("SELECT * FROM order_items WHERE order_id = ?").all(order.id);
  const booking = db.prepare("SELECT * FROM bookings WHERE order_id = ?").get(order.id);
  const workshopBooking = db.prepare("SELECT * FROM workshop_bookings WHERE order_id = ?").get(order.id);

  const finalizePayment = db.transaction(() => {
    const currentOrder = db.prepare("SELECT status, payment_id, shipment_status FROM orders WHERE id = ?")
      .get(order.id);
    if (currentOrder.status !== "pending") {
      if (currentOrder.payment_id !== paymentId) {
        throw httpError(409, "This order has already been paid.");
      }
      return {
        alreadyProcessed: true,
        status: currentOrder.status,
        shipmentStatus: currentOrder.shipment_status,
        bookingStatus: (db.prepare("SELECT status FROM bookings WHERE order_id = ?").get(order.id) || {}).status || null,
      };
    }
    let hasStock = true;
    for (const item of items) {
      const current = db.prepare("SELECT stock FROM products WHERE id = ?").get(item.product_id);
      if (!current || current.stock < item.quantity) hasStock = false;
    }
    let bookingAvailable = true;
    if (booking) bookingAvailable = paidBookingAvailable(booking, order.id);

    if (hasStock) {
      const decrement = db.prepare("UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?");
      for (const item of items) {
        const result = decrement.run(item.quantity, item.product_id, item.quantity);
        if (!result.changes) hasStock = false;
      }
    }

    if (workshopBooking) {
      const workshop = db.prepare("SELECT seats FROM workshops WHERE id = ?").get(workshopBooking.workshop_id);
      bookingAvailable = Boolean(workshop) && workshop.seats - workshopSeatsTaken(workshopBooking.workshop_id, order.id) >= workshopBooking.seats;
      db.prepare("UPDATE workshop_bookings SET status = ? WHERE order_id = ?")
        .run(bookingAvailable ? "confirmed" : "review", order.id);
    }

    const status = hasStock && bookingAvailable ? "paid" : "paid_review";
    db.prepare(`
      UPDATE orders SET status = ?, payment_id = ?, shipment_status = ?
      WHERE id = ? AND status = 'pending'
    `).run(status, paymentId, items.length ? (hasStock ? "pending" : "needs_review") : "not_required", order.id);
    if (booking) {
      db.prepare("UPDATE bookings SET status = ? WHERE order_id = ?")
        .run(bookingAvailable ? "confirmed" : "review", order.id);
    }
    return { status, hasStock, bookingAvailable, alreadyProcessed: false };
  });
  const finalized = finalizePayment.immediate();
  if (finalized.alreadyProcessed) {
    const booking = db.prepare("SELECT * FROM bookings WHERE order_id = ?").get(order.id);
    if (booking && (booking.status === "confirmed" || booking.status === "review")) {
      await deliverBookingEmail(order.id);
    }
    return {
      paid: true,
      orderId: order.id,
      amountPaise: order.amount_paise,
      currency: order.currency,
      status: finalized.status,
      shipmentStatus: finalized.shipmentStatus,
      bookingStatus: finalized.bookingStatus,
    };
  }

  const bookingEmail = booking && (finalized.bookingAvailable || finalized.status === "paid_review")
    ? await deliverBookingEmail(order.id)
    : null;
  if (workshopBooking) await deliverWorkshopEmail(order.id);
  if (order.level_one_name) {
    if (order.is_test) saveSettings({ test_purchase: "" });
    markPaidForMeta(order.id);
    await deliverLevelOneEmail(order.id);
  }
  let shipmentStatus = items.length ? (finalized.hasStock ? "pending" : "needs_review") : "not_required";
  if (items.length && finalized.hasStock) {
    const shipment = await submitShipment(order.id);
    shipmentStatus = shipment.status;
  }

  return {
    paid: true,
    orderId: order.id,
    amountPaise: order.amount_paise,
    currency: order.currency,
    status: finalized.status,
    bookingStatus: booking ? (finalized.bookingAvailable ? "confirmed" : "review") : null,
    bookingEmailStatus: bookingEmail ? bookingEmail.status : null,
    shipmentStatus,
  };
}

// Inside the Facebook and Instagram apps Razorpay replaces the landing page and sends the customer back here. What it
// sent waits in a cookie, so it stays out of the page's address, and the page then asks /api/payments/verify as usual.
app.post("/api/payments/return", express.urlencoded({ extended: false, limit: "16kb" }), (req, res) => {
  const ad = parseAdName(req.query.ad);
  const page = ad ? `/?ad=${ad}` : "/";
  const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = req.body || {};
  const payment = [orderId, paymentId, signature];
  if (!payment.every((value) => typeof value === "string" && /^\w{1,200}$/.test(value))) return res.redirect(303, `${page}#not-paid`);
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `returned_payment=${payment.join(".")}; HttpOnly; SameSite=Lax; Path=/api/payments; Max-Age=86400${secure}`);
  return res.redirect(303, `${page}#paid`);
});

app.post("/api/payments/verify", checkoutLimiter, async (req, res) => {
  const body = req.body || {};
  const returned = (req.headers.cookie || "").split(";").map((part) => part.trim()).find((part) => part.startsWith("returned_payment="));
  const [returnedOrder, returnedPayment, returnedSignature] = body.returned && returned ? returned.slice("returned_payment=".length).split(".") : [];
  const orderId = requireText(returnedOrder || body.razorpay_order_id, "Payment order ID", 100);
  const paymentId = requireText(returnedPayment || body.razorpay_payment_id, "Payment ID", 100);
  const signature = requireText(returnedSignature || body.razorpay_signature, "Payment signature", 200);
  if (!isValidRazorpaySignature(orderId, paymentId, signature)) {
    throw httpError(400, "Payment signature could not be verified.");
  }
  const result = await processCapturedPayment(orderId, paymentId);
  res.json({ ...result, guideBookPath: guideBookPath(result.orderId) });
});

app.use("/api/admin", requireAdmin);

app.use((req, res, next) => {
  if (req.path.startsWith("/api/")) return res.status(404).json({ error: "API route not found." });
  return next();
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status = Number.isInteger(error.status) ? error.status : 500;
  if (status >= 500) console.error(`${req.method} ${req.path}: ${error.message}`);
  res.status(status).json({
    error: status >= 500 ? "Something went wrong. Please try again." : error.message,
  });
});

// Finds payments from customers who paid but closed the page before it could tell us.
const recheckMs = (Number(process.env.PAYMENT_RECHECK_SECONDS) || 300) * 1000;
let recheckCount = 0;
// Reports paid Level 1 purchases to Meta. It runs beside the order and never holds it up: what fails is tried again
// with the payment recheck, for the 7 days that Meta accepts.
let metaProblem = "";
let sendingToMeta = false;
async function sendMetaPurchases() {
  const { pixelId } = siteConfig();
  const token = savedSetting("meta_token");
  if (!pixelId || !token || sendingToMeta) return;
  sendingToMeta = true;
  try {
    const waiting = db.prepare(`
      SELECT id, amount_paise, currency, ad_name, meta_visit FROM orders
      WHERE meta_visit IS NOT NULL AND status IN ('paid', 'paid_review') ORDER BY created_at LIMIT 50
    `).all();
    for (const order of waiting) {
      const { paidAt, ...visit } = JSON.parse(order.meta_visit);
      await sendMetaEvent({ token, pixelId }, {
        event_name: "Purchase",
        event_time: Math.floor((paidAt || Date.now()) / 1000),
        event_id: order.id, // The Pixel sends the same ID.
        event_source_url: `https://${landingHost}/${order.ad_name ? `?ad=${order.ad_name}` : ""}`,
        user_data: visit,
        custom_data: { value: order.amount_paise / 100, currency: order.currency },
      });
      db.prepare("UPDATE orders SET meta_visit = NULL WHERE id = ?").run(order.id);
      saveSettings({ meta_last_sent: new Date().toISOString() });
      metaProblem = "";
    }
  } catch (error) {
    metaProblem = error.message;
    console.error(`Purchase report to Meta failed: ${error.message}`);
  } finally {
    sendingToMeta = false;
  }
}

function markPaidForMeta(orderId) {
  try {
    db.prepare("UPDATE orders SET meta_visit = json_set(meta_visit, '$.paidAt', ?) WHERE id = ? AND meta_visit IS NOT NULL").run(Date.now(), orderId);
    sendMetaPurchases();
  } catch (error) {
    console.error(`Purchase report to Meta failed: ${error.message}`);
  }
}

function forgetOldVisits() {
  db.prepare("UPDATE orders SET meta_visit = NULL WHERE meta_visit IS NOT NULL AND created_at < ?")
    .run(new Date(Date.now() - 6 * 24 * 60 * 60 * 1000).toISOString());
}

async function recoverRazorpayPayments() {
  if (!razorpayConfigured()) return;
  // Recent orders are checked every time, older ones about once an hour, for a day.
  const hours = recheckCount % 12 === 0 ? 24 : 1;
  recheckCount += 1;
  const since = (ms) => new Date(Date.now() - ms).toISOString();
  const waiting = db.prepare(`
    SELECT razorpay_order_id FROM orders
    WHERE payment_method = 'razorpay' AND status = 'pending' AND created_at BETWEEN ? AND ?
  `).all(since(hours * 60 * 60 * 1000), since(recheckMs / 2));
  for (const { razorpay_order_id: orderId } of waiting) {
    try {
      const payment = (await fetchRazorpayPayments(orderId)).find((item) => ["captured", "authorized"].includes(item.status));
      if (payment) await processCapturedPayment(orderId, payment.id);
    } catch (error) {
      console.error(`Payment recheck failed for ${orderId}: ${error.error?.description || error.message}`);
    }
  }
}
let recheckTimer;
function scheduleRecheck() {
  recheckTimer = setTimeout(() => recoverRazorpayPayments()
    .then(forgetOldVisits)
    .then(sendMetaPurchases)
    .catch((error) => console.error(`Payment recheck failed: ${error.message}`))
    .finally(scheduleRecheck), recheckMs);
}
scheduleRecheck();

const port = Number(process.env.PORT) || 3000;
const server = app.listen(port, () => {
  console.log(`Shakti Spandana is available at http://localhost:${port}`);
});

// Checks the Razorpay keys from the environment once at start, so wrong keys never reach a customer.
checkRazorpayKeys().then((accepted) => {
  const { keyId } = razorpayKeys();
  if (accepted === true) console.log(`Razorpay accepted the keys (${keyId.startsWith("rzp_live_") ? "live" : "test"} mode).`);
  else if (accepted === false) console.error("Razorpay rejected RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET. Customers cannot pay until they are fixed.");
  else if (razorpayConfigured()) console.error("Could not reach Razorpay to check the keys; online payment stays on.");
  else console.log("Razorpay keys are not set. Customers cannot pay until they are.");
});

function shutDown() {
  clearTimeout(recheckTimer);
  server.close(() => {
    db.close();
    process.exit(0);
  });
}
process.on("SIGINT", shutDown);
process.on("SIGTERM", shutDown);
