const fs = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");

const dataDirectory = path.resolve(__dirname, "..", "data");
fs.mkdirSync(dataDirectory, { recursive: true });

const databasePath = process.env.DB_FILE
  ? path.resolve(process.env.DB_FILE)
  : path.join(dataDirectory, "reiki-with-shree.sqlite");
const db = new Database(databasePath);

db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    description TEXT NOT NULL,
    price_paise INTEGER NOT NULL CHECK (price_paise >= 0),
    stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
    weight_grams INTEGER NOT NULL DEFAULT 500 CHECK (weight_grams > 0),
    active INTEGER NOT NULL DEFAULT 1,
    image_path TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS services (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    duration_minutes INTEGER NOT NULL,
    price_paise INTEGER NOT NULL CHECK (price_paise >= 0),
    active INTEGER NOT NULL DEFAULT 1,
    image_path TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    razorpay_order_id TEXT NOT NULL UNIQUE,
    customer_name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT NOT NULL,
    address_json TEXT,
    amount_paise INTEGER NOT NULL,
    shipping_fee_paise INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending',
    payment_id TEXT UNIQUE,
    shipment_status TEXT NOT NULL DEFAULT 'not_started',
    shipment_tracking TEXT,
    shipment_error TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id TEXT NOT NULL REFERENCES orders(id),
    product_id INTEGER NOT NULL REFERENCES products(id),
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    price_paise INTEGER NOT NULL,
    weight_grams INTEGER NOT NULL DEFAULT 500,
    quantity INTEGER NOT NULL CHECK (quantity > 0)
  );
  CREATE TABLE IF NOT EXISTS bookings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
    service_id INTEGER NOT NULL REFERENCES services(id),
    service_name TEXT NOT NULL,
    starts_at TEXT NOT NULL,
    duration_minutes INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    email_status TEXT NOT NULL DEFAULT 'pending',
    email_error TEXT,
    email_sent_at TEXT,
    created_at TEXT NOT NULL
  );
`);

if (!db.pragma("table_info(products)").some((column) => column.name === "image_path")) {
  db.exec("ALTER TABLE products ADD COLUMN image_path TEXT");
}
if (!db.pragma("table_info(services)").some((column) => column.name === "image_path")) {
  db.exec("ALTER TABLE services ADD COLUMN image_path TEXT");
}
if (!db.pragma("table_info(bookings)").some((column) => column.name === "email_status")) {
  db.exec("ALTER TABLE bookings ADD COLUMN email_status TEXT NOT NULL DEFAULT 'pending'");
}
if (!db.pragma("table_info(bookings)").some((column) => column.name === "email_error")) {
  db.exec("ALTER TABLE bookings ADD COLUMN email_error TEXT");
}
if (!db.pragma("table_info(bookings)").some((column) => column.name === "email_sent_at")) {
  db.exec("ALTER TABLE bookings ADD COLUMN email_sent_at TEXT");
}

const now = () => new Date().toISOString();
const productCount = db.prepare("SELECT COUNT(*) AS count FROM products").get().count;

if (productCount === 0) {
  const addProduct = db.prepare(`
    INSERT INTO products
      (name, category, description, price_paise, stock, weight_grams, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const seedProducts = db.transaction(() => {
    [
      ["Amethyst Meditation Stone", "crystals", "A soothing amethyst point selected for a mindful meditation space.", 89000, 12, 450],
      ["Rose Quartz Heart", "crystals", "A polished rose quartz keepsake for your altar or self-care ritual.", 69000, 15, 350],
      ["Clear Quartz Cluster", "crystals", "A natural clear quartz cluster for a calm, intentional space.", 99000, 8, 650],
      ["A Gentle Guide to Reiki", "books", "An introductory guide to Reiki practice, reflection, and daily self-care.", 59900, 20, 500],
      ["Reiki Self-Care Journal", "reiki", "A guided journal for intentions, session reflections, and mindful routines.", 44900, 25, 400],
    ].forEach((product) => addProduct.run(...product, now()));
  });
  seedProducts();
}

const serviceCount = db.prepare("SELECT COUNT(*) AS count FROM services").get().count;
if (serviceCount === 0) {
  const addService = db.prepare(`
    INSERT INTO services
      (name, description, duration_minutes, price_paise, created_at)
    VALUES (?, ?, ?, ?, ?)
  `);
  const seedServices = db.transaction(() => {
    [
      ["First Reiki Session", "A gentle introduction to Reiki with time to settle, share intentions, and reflect.", 60, 150000],
      ["Reiki & Chakra Balance", "A restorative session focused on relaxation, grounding, and mindful energy work.", 75, 190000],
      ["Distance Reiki Session", "A remotely held Reiki session followed by a short personal reflection.", 45, 120000],
    ].forEach((service) => addService.run(...service, now()));
  });
  seedServices();
}

module.exports = db;
