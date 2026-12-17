require("dotenv").config();

const appTimeZone = process.env.APP_TIME_ZONE || "Asia/Kolkata";
new Intl.DateTimeFormat("en-IN", { timeZone: appTimeZone }).format(new Date());
process.env.TZ = appTimeZone;

const crypto = require("node:crypto");
const fs = require("node:fs");
const fsPromises = require("node:fs/promises");
const path = require("node:path");
const express = require("express");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const multer = require("multer");
const sharp = require("sharp");
const { sendBookingEmail, smtpConfigured } = require("./lib/email");
const db = require("./lib/store");
const { availableSlots } = require("./lib/booking-schedule");
const {
  createDelhiveryShipment,
  createRazorpayOrder,
  confirmRazorpayPayment,
  isValidRazorpaySignature,
} = require("./lib/providers");

const app = express();
const root = __dirname;
const publicDirectory = path.join(root, "public");
const uploadsDirectory = path.join(root, "data", "uploads");
const bookingHoldMinutes = 15;
const allowedCategories = new Set(["crystals", "books", "reiki"]);
const allowedImageTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);

fs.mkdirSync(uploadsDirectory, { recursive: true });

const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, parts: 16 },
  fileFilter(_req, file, callback) {
    if (!allowedImageTypes.has(file.mimetype)) {
      return callback(httpError(400, "Upload a JPG, PNG, WebP, or AVIF image."));
    }
    return callback(null, true);
  },
});

app.disable("x-powered-by");
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        connectSrc: ["'self'", "https://*.razorpay.com"],
        fontSrc: ["'self'"],
        formAction: ["'self'", "https://api.razorpay.com"],
        frameAncestors: ["'none'"],
        frameSrc: ["https://api.razorpay.com", "https://*.razorpay.com"],
        imgSrc: ["'self'", "data:", "blob:"],
        objectSrc: ["'none'"],
        scriptSrc: ["'self'", "https://checkout.razorpay.com"],
        // Razorpay Checkout injects inline styles into its payment frame.
        styleSrc: ["'self'", "'unsafe-inline'"],
        styleSrcAttr: ["'unsafe-inline'"],
      },
    },
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
  }),
);
app.post(
  "/api/payments/webhook",
  express.raw({ type: "application/json", limit: "64kb" }),
  async (req, res) => {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret) throw httpError(503, "Configure RAZORPAY_WEBHOOK_SECRET to enable payment webhooks.");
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
    SELECT 1 FROM settings WHERE value = ?
    LIMIT 1
  `).get(imagePath, imagePath, imagePath, imagePath);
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
  if (time !== "07:00") throw httpError(400, "Choose the 7:00 AM session time.");

  const service = db.prepare(`
    SELECT id, name, duration_minutes, price_paise
    FROM services WHERE id = ? AND active = 1
  `).get(serviceId);
  if (!service) throw httpError(400, "This Reiki session is no longer available.");
  return { ...service, startsAt, date, timestamp };
}

function parseManualBooking(input) {
  const booking = parseBooking(input);
  const healerId = parsePositiveInteger(input.healerId, "Healer");
  const healer = db.prepare("SELECT id, name FROM healers WHERE id = ? AND active = 1").get(healerId);
  if (!healer) throw httpError(400, "Choose an available healer.");
  return { ...booking, healerId, healerName: healer.name };
}

function activeBookingsOn(date, excludeOrderId) {
  const rows = db.prepare(`
    SELECT b.order_id, b.starts_at, b.duration_minutes, b.status, o.created_at
    FROM bookings b
    JOIN orders o ON o.id = b.order_id
    WHERE substr(b.starts_at, 1, 10) = ?
  `).all(date);
  const holdCutoff = Date.now() - bookingHoldMinutes * 60 * 1000;
  return rows.filter((booking) => {
    if (booking.order_id === excludeOrderId) return false;
    if (booking.status === "confirmed" || booking.status === "review") return true;
    return booking.status === "pending" && new Date(booking.created_at).getTime() >= holdCutoff;
  });
}

function releaseExpiredManualOrders() {
  const cutoff = new Date(Date.now() - bookingHoldMinutes * 60 * 1000).toISOString();
  const expire = db.transaction(() => {
    const orders = db.prepare(`
      SELECT id, stock_reserved
      FROM orders
      WHERE payment_method = 'manual_upi' AND status = 'pending' AND created_at < ?
    `).all(cutoff);
    for (const order of orders) {
      if (order.stock_reserved) {
        const items = db.prepare("SELECT product_id, quantity FROM order_items WHERE order_id = ?").all(order.id);
        const restore = db.prepare("UPDATE products SET stock = stock + ? WHERE id = ?");
        for (const item of items) restore.run(item.quantity, item.product_id);
      }
      db.prepare(`
        UPDATE orders SET status = 'expired', stock_reserved = 0
        WHERE id = ? AND status = 'pending'
      `).run(order.id);
      db.prepare("UPDATE bookings SET status = 'expired' WHERE order_id = ? AND status = 'pending'").run(order.id);
    }
    return orders.length;
  });
  return expire.immediate();
}

function activeHealerBookingsOn(date) {
  const cutoff = new Date(Date.now() - bookingHoldMinutes * 60 * 1000).toISOString();
  return db.prepare(`
    SELECT b.order_id, b.healer_id, b.starts_at, b.duration_minutes
    FROM bookings b
    JOIN orders o ON o.id = b.order_id
    WHERE substr(b.starts_at, 1, 10) = ?
      AND (
        b.status IN ('confirmed', 'review')
        OR (b.status = 'pending' AND o.created_at >= ?)
      )
  `).all(date, cutoff);
}

function ensureManualBookingAvailable(booking, excludeOrderId) {
  const bookings = activeHealerBookingsOn(booking.date)
    .filter((other) => other.order_id !== excludeOrderId);
  if (!availableSlots({
    date: booking.date,
    durationMinutes: booking.duration_minutes,
    healerId: booking.healerId,
    bookings,
  }).includes(booking.startsAt.slice(11))) {
    throw httpError(409, "That healer is no longer available at this time. Choose another healer or date.");
  }
}

function savedSetting(key) {
  return db.prepare("SELECT value FROM settings WHERE key = ?").get(key)?.value || "";
}

function publicHealer(healer) {
  return {
    id: healer.id,
    name: healer.name,
    title: healer.title,
    bio: healer.bio,
    imagePath: healer.image_path,
  };
}

function overlaps(booking, start, durationMinutes) {
  const otherStart = new Date(`${booking.starts_at}:00`).getTime();
  const otherEnd = otherStart + booking.duration_minutes * 60 * 1000;
  const end = start + durationMinutes * 60 * 1000;
  return start < otherEnd && end > otherStart;
}

function ensureBookingAvailable(booking, excludeOrderId) {
  if (activeBookingsOn(booking.date, excludeOrderId).some((other) =>
    overlaps(other, booking.timestamp.getTime(), booking.duration_minutes)
  )) {
    throw httpError(409, "That time was just booked. Please choose another available time.");
  }
}

function publicProduct(product) {
  return {
    id: product.id,
    name: product.name,
    category: product.category,
    description: product.description,
    pricePaise: product.price_paise,
    stock: product.stock,
    imagePath: product.image_path,
  };
}

function publicService(service) {
  return {
    id: service.id,
    name: service.name,
    description: service.description,
    durationMinutes: service.duration_minutes,
    pricePaise: service.price_paise,
    imagePath: service.image_path,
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
const checkoutLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-8",
  legacyHeaders: false,
});

app.get("/logo.png", (req, res) => {
  res.sendFile(path.join(root, "Shakti Spandana Spiritual Lotus Emblem.png"));
});
app.get("/favicon.ico", (req, res) => {
  res.sendFile(path.join(root, "icons", "favicon.ico"));
});
app.use("/icons", express.static(path.join(root, "icons"), { maxAge: "1d" }));
app.use("/uploads", express.static(uploadsDirectory, { maxAge: "1h", index: false }));
app.use(express.static(publicDirectory, { maxAge: "1h" }));
app.get("/admin", (req, res) => res.sendFile(path.join(publicDirectory, "admin.html")));

app.get("/api/health", (req, res) => res.json({ status: "ok" }));

app.get("/api/catalog", (req, res) => {
  releaseExpiredManualOrders();
  const products = db.prepare("SELECT * FROM products WHERE active = 1 ORDER BY id").all();
  const services = db.prepare("SELECT * FROM services WHERE active = 1 ORDER BY id").all();
  const shippingSetting = db.prepare("SELECT value FROM settings WHERE key = 'shipping_fee_paise'").get();
  res.json({
    products: products.map(publicProduct),
    services: services.map(publicService),
    manualPaymentReady: Boolean(savedSetting("upi_id")),
    upiId: savedSetting("upi_id"),
    upiInstructions: savedSetting("upi_instructions"),
    upiQrPath: savedSetting("upi_qr_path"),
    shippingFeePaise: shippingSetting ? Number(shippingSetting.value) : null,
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
  releaseExpiredManualOrders();
  const service = db.prepare("SELECT duration_minutes FROM services WHERE id = ? AND active = 1")
    .get(serviceId);
  if (!service) return res.status(404).json({ error: "This Reiki session is not available." });
  const healer = db.prepare("SELECT id FROM healers WHERE id = ? AND active = 1").get(healerId);
  if (!healer) return res.status(404).json({ error: "This healer is not available." });
  return res.json({
    slots: availableSlots({
      date,
      durationMinutes: service.duration_minutes,
      healerId,
      bookings: activeHealerBookingsOn(date),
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

app.get("/api/admin/payments", requireAdmin, (req, res) => {
  releaseExpiredManualOrders();
  const payments = db.prepare(`
    SELECT id, customer_name, amount_paise, status, payment_id, payment_method,
      payment_reference, created_at
    FROM orders
    ORDER BY created_at DESC
    LIMIT 100
  `).all();
  res.json({
    manualPaymentReady: Boolean(savedSetting("upi_id")),
    payments,
  });
});

app.get("/api/admin/settings", requireAdmin, (req, res) => {
  const shippingSetting = db.prepare("SELECT value FROM settings WHERE key = 'shipping_fee_paise'").get();
  res.json({
    shippingFeePaise: shippingSetting ? Number(shippingSetting.value) : null,
    upiId: savedSetting("upi_id"),
    upiInstructions: savedSetting("upi_instructions"),
    upiQrPath: savedSetting("upi_qr_path"),
  });
});

app.put("/api/admin/settings", requireAdmin, handleImageUpload, async (req, res) => {
  const shippingFeePaise = parsePrice(req.body && req.body.shippingFee);
  const upiId = optionalText(req.body.upiId, "UPI ID", 100);
  if (upiId && !/^[a-zA-Z0-9._-]{2,80}@[a-zA-Z0-9.-]{2,40}$/.test(upiId)) {
    throw httpError(400, "Enter a valid UPI ID.");
  }
  const upiInstructions = optionalText(req.body.upiInstructions, "Payment instructions", 500);
  const removeQr = parseRemoveImage(req.body.removeImage);
  const oldQr = savedSetting("upi_qr_path");
  const uploadedQr = await saveUploadedImage(req.file);
  const upiQrPath = uploadedQr || (removeQr ? "" : oldQr);
  try {
    db.transaction(() => {
      const save = db.prepare(`
        INSERT INTO settings (key, value) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `);
      save.run("shipping_fee_paise", String(shippingFeePaise));
      save.run("upi_id", upiId);
      save.run("upi_instructions", upiInstructions);
      save.run("upi_qr_path", upiQrPath);
    })();
  } catch (error) {
    if (uploadedQr) await removeUploadedImageIfUnused(uploadedQr);
    throw error;
  }
  if (oldQr && oldQr !== upiQrPath) await removeUploadedImageIfUnused(oldQr);
  res.json({ shippingFeePaise, upiId, upiInstructions, upiQrPath });
});

app.get("/api/admin/products", requireAdmin, (req, res) => {
  const products = db.prepare("SELECT * FROM products ORDER BY id DESC").all();
  res.json({ products });
});

function handleImageUpload(req, res, next) {
  imageUpload.single("image")(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError) {
      const message = error.code === "LIMIT_FILE_SIZE"
        ? "Image files must be 5 MB or smaller."
        : "Upload one image at a time.";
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
    active: parseActive(input.active),
  };
}

app.post("/api/admin/products", requireAdmin, handleImageUpload, async (req, res) => {
  const product = normalizeProduct(req.body);
  const imagePath = await saveUploadedImage(req.file);
  let result;
  try {
    result = db.prepare(`
      INSERT INTO products (name, category, description, price_paise, stock, weight_grams, active, image_path, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      product.name, product.category, product.description, product.pricePaise,
      product.stock, product.weightGrams, product.active, imagePath, new Date().toISOString(),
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
  const existing = db.prepare("SELECT image_path FROM products WHERE id = ?").get(id);
  if (!existing) throw httpError(404, "Product not found.");
  const removeImage = parseRemoveImage(req.body.removeImage);
  const newImagePath = await saveUploadedImage(req.file);
  const imagePath = newImagePath || (removeImage ? null : existing.image_path);
  let result;
  try {
    result = db.prepare(`
      UPDATE products SET name = ?, category = ?, description = ?, price_paise = ?,
        stock = ?, weight_grams = ?, active = ?, image_path = ? WHERE id = ?
    `).run(
      product.name, product.category, product.description, product.pricePaise,
      product.stock, product.weightGrams, product.active, imagePath, id,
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
  const services = db.prepare("SELECT * FROM services ORDER BY id DESC").all();
  res.json({ services });
});

function normalizeService(input) {
  return {
    name: requireText(input && input.name, "Session name", 100),
    description: requireText(input.description, "Description", 1000),
    durationMinutes: parsePositiveInteger(input.durationMinutes, "Duration", 300),
    pricePaise: parsePrice(input.price),
    active: parseActive(input.active),
  };
}

app.post("/api/admin/services", requireAdmin, handleImageUpload, async (req, res) => {
  const service = normalizeService(req.body);
  const imagePath = await saveUploadedImage(req.file);
  let result;
  try {
    result = db.prepare(`
      INSERT INTO services (name, description, duration_minutes, price_paise, active, image_path, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      service.name, service.description, service.durationMinutes,
      service.pricePaise, service.active, imagePath, new Date().toISOString(),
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
  const existing = db.prepare("SELECT image_path FROM services WHERE id = ?").get(id);
  if (!existing) throw httpError(404, "Session not found.");
  const removeImage = parseRemoveImage(req.body.removeImage);
  const newImagePath = await saveUploadedImage(req.file);
  const imagePath = newImagePath || (removeImage ? null : existing.image_path);
  let result;
  try {
    result = db.prepare(`
      UPDATE services SET name = ?, description = ?, duration_minutes = ?, price_paise = ?, active = ?, image_path = ?
      WHERE id = ?
    `).run(
      service.name, service.description, service.durationMinutes,
      service.pricePaise, service.active, imagePath, id,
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
  res.json({ healers: db.prepare("SELECT * FROM healers ORDER BY id DESC").all() });
});

function normalizeHealer(input) {
  return {
    name: requireText(input && input.name, "Healer name", 100),
    title: optionalText(input && input.title, "Healer title", 160),
    bio: optionalText(input && input.bio, "Healer bio", 1000),
    active: parseActive(input && input.active),
  };
}

app.post("/api/admin/healers", requireAdmin, handleImageUpload, async (req, res) => {
  const healer = normalizeHealer(req.body);
  const imagePath = await saveUploadedImage(req.file);
  let result;
  try {
    result = db.prepare(`
      INSERT INTO healers (name, title, bio, active, image_path, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(healer.name, healer.title, healer.bio, healer.active, imagePath, new Date().toISOString());
  } catch (error) {
    if (imagePath) await removeUploadedImageIfUnused(imagePath);
    throw error;
  }
  res.status(201).json({ healer: db.prepare("SELECT * FROM healers WHERE id = ?").get(result.lastInsertRowid) });
});

app.put("/api/admin/healers/:id", requireAdmin, handleImageUpload, async (req, res) => {
  const id = parsePositiveInteger(req.params.id, "Healer");
  const healer = normalizeHealer(req.body);
  const existing = db.prepare("SELECT image_path FROM healers WHERE id = ?").get(id);
  if (!existing) throw httpError(404, "Healer not found.");
  const removeImage = parseRemoveImage(req.body.removeImage);
  const newImagePath = await saveUploadedImage(req.file);
  const imagePath = newImagePath || (removeImage ? null : existing.image_path);
  try {
    db.prepare(`
      UPDATE healers SET name = ?, title = ?, bio = ?, active = ?, image_path = ? WHERE id = ?
    `).run(healer.name, healer.title, healer.bio, healer.active, imagePath, id);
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

app.get("/api/admin/orders", requireAdmin, (req, res) => {
  releaseExpiredManualOrders();
  const rows = db.prepare("SELECT * FROM orders ORDER BY created_at DESC LIMIT 200").all();
  const getItems = db.prepare("SELECT name, quantity FROM order_items WHERE order_id = ?");
  const orders = rows.map((order) => ({
    ...order,
    items: getItems.all(order.id),
  }));
  const bookings = db.prepare(`
    SELECT b.*, o.customer_name, o.email, o.phone, o.status AS payment_status,
      o.payment_method, o.payment_reference
    FROM bookings b
    JOIN orders o ON o.id = b.order_id
    ORDER BY b.created_at DESC
    LIMIT 200
  `).all();
  res.json({ orders, bookings });
});

async function submitShipment(orderId) {
  const order = db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId);
  if (!order) throw httpError(404, "Order not found.");
  if (order.status !== "paid" && order.status !== "paid_review") {
    throw httpError(409, "Only paid orders can be sent to Delhivery.");
  }
  if (!order.address_json) throw httpError(409, "This order does not have a delivery address.");
  const items = db.prepare("SELECT * FROM order_items WHERE order_id = ?").all(orderId);
  if (!items.length) throw httpError(409, "This order does not contain shippable products.");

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

app.post("/api/manual-checkout", checkoutLimiter, (req, res) => {
  releaseExpiredManualOrders();
  const upiId = savedSetting("upi_id");
  const customer = parseCustomer(req.body && req.body.customer);
  const items = req.body && req.body.items && req.body.items.length
    ? parseItems(req.body.items)
    : [];
  const booking = req.body && req.body.booking ? parseManualBooking(req.body.booking) : null;
  if (!items.length && !booking) throw httpError(400, "Add a product or choose a Reiki session.");
  if (!upiId && items.length) {
    throw httpError(503, "UPI checkout is not configured yet. Product orders are unavailable.");
  }
  const paymentMethod = upiId ? "manual_upi" : "manual_unconfigured";
  const initialStatus = upiId ? "pending" : "pending_review";
  const address = items.length ? parseAddress(req.body.address) : null;
  const shippingSetting = items.length
    ? db.prepare("SELECT value FROM settings WHERE key = 'shipping_fee_paise'").get()
    : null;
  if (items.length && !shippingSetting) {
    throw httpError(503, "Set the flat shipping fee in the admin settings before accepting shop orders.");
  }
  const shippingFeePaise = shippingSetting ? Number(shippingSetting.value) : 0;
  const amountPaise =
    items.reduce((total, item) => total + item.price_paise * item.quantity, 0) +
    shippingFeePaise +
    (booking ? booking.price_paise : 0);
  if (amountPaise < 100) throw httpError(400, "The order amount must be at least ₹1.");

  const internalId = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const createOrder = db.transaction(() => {
    if (booking) ensureManualBookingAvailable(booking);
    db.prepare(`
      INSERT INTO orders
        (id, razorpay_order_id, customer_name, email, phone, address_json,
          amount_paise, shipping_fee_paise, status, payment_method, stock_reserved, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      internalId,
      `manual:${internalId}`,
      customer.name,
      customer.email,
      customer.phone,
      address ? JSON.stringify(address) : null,
      amountPaise,
      shippingFeePaise,
      initialStatus,
      paymentMethod,
      items.length ? 1 : 0,
      createdAt,
    );
    const addItem = db.prepare(`
      INSERT INTO order_items
        (order_id, product_id, name, category, price_paise, weight_grams, quantity)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const reserveStock = db.prepare(
      "UPDATE products SET stock = stock - ? WHERE id = ? AND active = 1 AND stock >= ?",
    );
    for (const item of items) {
      if (!reserveStock.run(item.quantity, item.id, item.quantity).changes) {
        throw httpError(409, `${item.name} does not have enough stock.`);
      }
      addItem.run(
        internalId, item.id, item.name, item.category, item.price_paise,
        item.weight_grams, item.quantity,
      );
    }
    if (booking) {
      db.prepare(`
        INSERT INTO bookings
          (order_id, service_id, service_name, healer_id, healer_name, starts_at, duration_minutes, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        internalId,
        booking.id,
        booking.name,
        booking.healerId,
        booking.healerName,
        booking.startsAt,
        booking.duration_minutes,
        upiId ? "pending" : "review",
        createdAt,
      );
    }
  });
  createOrder.immediate();
  res.status(201).json({
    orderId: internalId,
    amountPaise,
    paymentRequired: Boolean(upiId),
    ...(upiId ? {
      upiId,
      upiInstructions: savedSetting("upi_instructions"),
      upiQrPath: savedSetting("upi_qr_path"),
    } : {}),
  });
});

app.post("/api/manual-payments/:id/reference", checkoutLimiter, (req, res) => {
  const orderId = requireText(req.params.id, "Order ID", 50);
  const reference = requireText(req.body && req.body.paymentReference, "Payment reference", 100).toUpperCase();
  if (!/^[a-zA-Z0-9-]{6,100}$/.test(reference)) {
    throw httpError(400, "Enter a valid UTR or transaction reference (6–100 letters or numbers).");
  }
  releaseExpiredManualOrders();
  const order = db.prepare("SELECT * FROM orders WHERE id = ? AND payment_method = 'manual_upi'").get(orderId);
  if (!order) throw httpError(404, "Payment request not found.");
  if (order.status === "pending_review") {
    if (order.payment_reference !== reference) throw httpError(409, "A payment reference has already been submitted.");
    return res.json({ status: order.status });
  }
  if (order.status !== "pending") {
    throw httpError(409, order.status === "expired"
      ? "This payment request expired. Please start checkout again."
      : "This payment request can no longer accept a reference.");
  }
  const submitReference = db.transaction(() => {
    if (db.prepare("SELECT 1 FROM orders WHERE payment_reference = ?").get(reference)) {
      throw httpError(409, "This UPI reference has already been submitted.");
    }
    const result = db.prepare(`
      UPDATE orders SET status = 'pending_review', payment_reference = ?
      WHERE id = ? AND payment_method = 'manual_upi' AND status = 'pending'
    `).run(reference, orderId);
    if (!result.changes) throw httpError(409, "This payment request has already changed.");
    db.prepare("UPDATE bookings SET status = 'review' WHERE order_id = ? AND status = 'pending'").run(orderId);
  });
  submitReference.immediate();
  res.json({ status: "pending_review" });
});

app.get("/api/manual-payments/:id", (req, res) => {
  const orderId = requireText(req.params.id, "Order ID", 50);
  releaseExpiredManualOrders();
  const order = db.prepare("SELECT id, status, amount_paise, payment_method FROM orders WHERE id = ?").get(orderId);
  if (!order || !["manual_upi", "manual_unconfigured"].includes(order.payment_method)) {
    throw httpError(404, "Payment request not found.");
  }
  const booking = db.prepare(`
    SELECT service_name, healer_name, starts_at
    FROM bookings WHERE order_id = ?
  `).get(orderId);
  res.json({
    status: order.status,
    paymentMethod: order.payment_method,
    amountPaise: order.amount_paise,
    booking: booking || null,
  });
});

app.post("/api/admin/orders/:id/payment/approve", requireAdmin, async (req, res) => {
  const orderId = requireText(req.params.id, "Order ID", 50);
  const approve = db.transaction(() => {
    const order = db.prepare(`
      SELECT * FROM orders
      WHERE id = ? AND payment_method IN ('manual_upi', 'manual_unconfigured')
    `).get(orderId);
    if (!order) throw httpError(404, "Manual payment not found.");
    if (order.status !== "pending_review") throw httpError(409, "Only payments awaiting verification can be approved.");
    if (order.payment_method === "manual_upi" && !order.payment_reference) {
      throw httpError(409, "This payment has no UPI reference to verify.");
    }
    if (order.payment_method === "manual_unconfigured" && order.address_json) {
      throw httpError(409, "Product orders cannot be approved without configured UPI checkout.");
    }
    if (order.address_json && !order.stock_reserved) {
      throw httpError(409, "The product stock reservation is missing. Do not approve this order.");
    }
    db.prepare(`
      UPDATE orders SET status = 'paid', payment_id = ?, stock_reserved = 0
      WHERE id = ? AND status = 'pending_review'
    `).run(`${order.payment_method}:${orderId}`, orderId);
    db.prepare("UPDATE bookings SET status = 'confirmed' WHERE order_id = ?").run(orderId);
    return { hasBooking: Boolean(db.prepare("SELECT 1 FROM bookings WHERE order_id = ?").get(orderId)), hasItems: Boolean(order.address_json) };
  });
  const result = approve.immediate();
  const bookingEmail = result.hasBooking ? await deliverBookingEmail(orderId) : null;
  const shipment = result.hasItems ? await submitShipment(orderId) : null;
  res.json({ approved: true, bookingEmail, shipment });
});

app.post("/api/admin/orders/:id/payment/reject", requireAdmin, (req, res) => {
  const orderId = requireText(req.params.id, "Order ID", 50);
  const reject = db.transaction(() => {
    const order = db.prepare(`
      SELECT * FROM orders
      WHERE id = ? AND payment_method IN ('manual_upi', 'manual_unconfigured')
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
  });
  reject.immediate();
  res.json({ rejected: true });
});

app.post("/api/checkout", checkoutLimiter, async (req, res) => {
  const customer = parseCustomer(req.body && req.body.customer);
  const items = req.body && req.body.items && req.body.items.length
    ? parseItems(req.body.items)
    : [];
  const booking = req.body && req.body.booking ? parseBooking(req.body.booking) : null;
  if (!items.length && !booking) throw httpError(400, "Add a product or choose a Reiki session.");
  if (booking && !smtpConfigured()) {
    throw httpError(503, "Session booking email is not configured. Configure SMTP before accepting session bookings.");
  }
  const address = items.length ? parseAddress(req.body.address) : null;
  const shippingSetting = items.length
    ? db.prepare("SELECT value FROM settings WHERE key = 'shipping_fee_paise'").get()
    : null;
  if (items.length && !shippingSetting) {
    throw httpError(503, "Set the flat shipping fee in the admin settings before accepting shop orders.");
  }
  const shippingFeePaise = shippingSetting ? Number(shippingSetting.value) : 0;
  const amountPaise =
    items.reduce((total, item) => total + item.price_paise * item.quantity, 0) +
    shippingFeePaise +
    (booking ? booking.price_paise : 0);
  if (amountPaise < 100) throw httpError(400, "The order amount must be at least ₹1.");

  if (booking) ensureBookingAvailable(booking);

  const internalId = crypto.randomUUID();
  const providerOrder = await createRazorpayOrder(
    amountPaise,
    internalId.slice(0, 40),
    customer.name,
    customer.email,
    customer.phone,
  );
  const createdAt = new Date().toISOString();
  const saveOrder = db.transaction(() => {
    if (booking) ensureBookingAvailable(booking);
    db.prepare(`
      INSERT INTO orders
        (id, razorpay_order_id, customer_name, email, phone, address_json, amount_paise, shipping_fee_paise, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      internalId,
      providerOrder.id,
      customer.name,
      customer.email,
      customer.phone,
      address ? JSON.stringify(address) : null,
      amountPaise,
      shippingFeePaise,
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
          (order_id, service_id, service_name, starts_at, duration_minutes, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        internalId,
        booking.id,
        booking.name,
        booking.startsAt,
        booking.duration_minutes,
        createdAt,
      );
    }
  });
  saveOrder.immediate();

  res.status(201).json({
    internalOrderId: internalId,
    orderId: providerOrder.id,
    amount: amountPaise,
    shippingFee: shippingFeePaise,
    currency: "INR",
    keyId: process.env.RAZORPAY_KEY_ID,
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
      status: order.status,
      shipmentStatus: order.shipment_status,
      bookingStatus: (db.prepare("SELECT status FROM bookings WHERE order_id = ?").get(order.id) || {}).status || null,
    };
  }

  await confirmRazorpayPayment(paymentId, orderId, order.amount_paise);
  const items = db.prepare("SELECT * FROM order_items WHERE order_id = ?").all(order.id);
  const booking = db.prepare("SELECT * FROM bookings WHERE order_id = ?").get(order.id);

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
    if (booking) {
      const parsedBooking = {
        date: booking.starts_at.slice(0, 10),
        timestamp: new Date(`${booking.starts_at}:00`),
        duration_minutes: booking.duration_minutes,
      };
      bookingAvailable = !activeBookingsOn(parsedBooking.date, order.id).some((other) =>
        overlaps(other, parsedBooking.timestamp.getTime(), parsedBooking.duration_minutes)
      );
    }

    if (hasStock) {
      const decrement = db.prepare("UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?");
      for (const item of items) {
        const result = decrement.run(item.quantity, item.product_id, item.quantity);
        if (!result.changes) hasStock = false;
      }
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
      status: finalized.status,
      shipmentStatus: finalized.shipmentStatus,
      bookingStatus: finalized.bookingStatus,
    };
  }

  const bookingEmail = booking && (finalized.bookingAvailable || finalized.status === "paid_review")
    ? await deliverBookingEmail(order.id)
    : null;
  let shipmentStatus = items.length ? (finalized.hasStock ? "pending" : "needs_review") : "not_required";
  if (items.length && finalized.hasStock) {
    const shipment = await submitShipment(order.id);
    shipmentStatus = shipment.status;
  }

  return {
    paid: true,
    orderId: order.id,
    status: finalized.status,
    bookingStatus: booking ? (finalized.bookingAvailable ? "confirmed" : "review") : null,
    bookingEmailStatus: bookingEmail ? bookingEmail.status : null,
    shipmentStatus,
  };
}

app.post("/api/payments/verify", checkoutLimiter, async (req, res) => {
  const orderId = requireText(req.body && req.body.razorpay_order_id, "Payment order ID", 100);
  const paymentId = requireText(req.body && req.body.razorpay_payment_id, "Payment ID", 100);
  const signature = requireText(req.body && req.body.razorpay_signature, "Payment signature", 200);
  if (!isValidRazorpaySignature(orderId, paymentId, signature)) {
    throw httpError(400, "Payment signature could not be verified.");
  }
  res.json(await processCapturedPayment(orderId, paymentId));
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

const port = Number(process.env.PORT) || 3000;
const server = app.listen(port, () => {
  console.log(`Shakti Spandana is available at http://localhost:${port}`);
});

function shutDown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}
process.on("SIGINT", shutDown);
process.on("SIGTERM", shutDown);
