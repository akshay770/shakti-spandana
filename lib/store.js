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
  CREATE TABLE IF NOT EXISTS healers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    bio TEXT NOT NULL DEFAULT '',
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
    payment_method TEXT NOT NULL DEFAULT 'razorpay',
    payment_reference TEXT,
    stock_reserved INTEGER NOT NULL DEFAULT 0,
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
    healer_id INTEGER REFERENCES healers(id),
    healer_name TEXT,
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
if (!db.pragma("table_info(orders)").some((column) => column.name === "payment_method")) {
  db.exec("ALTER TABLE orders ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'razorpay'");
}
if (!db.pragma("table_info(orders)").some((column) => column.name === "payment_reference")) {
  db.exec("ALTER TABLE orders ADD COLUMN payment_reference TEXT");
}
if (!db.pragma("table_info(orders)").some((column) => column.name === "stock_reserved")) {
  db.exec("ALTER TABLE orders ADD COLUMN stock_reserved INTEGER NOT NULL DEFAULT 0");
}
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_payment_reference ON orders(payment_reference) WHERE payment_reference IS NOT NULL");
if (!db.pragma("table_info(bookings)").some((column) => column.name === "healer_id")) {
  db.exec("ALTER TABLE bookings ADD COLUMN healer_id INTEGER REFERENCES healers(id)");
}
if (!db.pragma("table_info(bookings)").some((column) => column.name === "healer_name")) {
  db.exec("ALTER TABLE bookings ADD COLUMN healer_name TEXT");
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

// Deleted records stay as rows: past orders and bookings refer to them, and an empty table would be refilled with samples.
for (const table of ["products", "services", "healers"]) {
  if (!db.pragma(`table_info(${table})`).some((column) => column.name === "deleted")) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0`);
  }
}

// Comma-separated session ids a healer offers; empty means every session, including ones added later.
if (!db.pragma("table_info(healers)").some((column) => column.name === "service_ids")) {
  db.exec("ALTER TABLE healers ADD COLUMN service_ids TEXT NOT NULL DEFAULT ''");
}

// A session with more than one day is a package: one booking that repeats daily at the same time.
if (!db.pragma("table_info(services)").some((column) => column.name === "days")) {
  db.exec("ALTER TABLE services ADD COLUMN days INTEGER NOT NULL DEFAULT 1");
}
if (!db.pragma("table_info(bookings)").some((column) => column.name === "days")) {
  db.exec("ALTER TABLE bookings ADD COLUMN days INTEGER NOT NULL DEFAULT 1");
}
// Comma-separated times (HH:MM) a healer can take; empty means every time.
if (!db.pragma("table_info(healers)").some((column) => column.name === "slot_times")) {
  db.exec("ALTER TABLE healers ADD COLUMN slot_times TEXT NOT NULL DEFAULT ''");
}

// A session can offer one package as an optional add-on, booked and paid together with it.
if (!db.pragma("table_info(services)").some((column) => column.name === "addon_service_id")) {
  db.exec("ALTER TABLE services ADD COLUMN addon_service_id INTEGER REFERENCES services(id)");
}
// The add-on package is kept on the same booking: it starts the day after the session.
for (const [column, type] of [
  ["addon_service_id", "INTEGER REFERENCES services(id)"],
  ["addon_service_name", "TEXT"],
  ["addon_starts_at", "TEXT"],
  ["addon_days", "INTEGER"],
  ["addon_duration_minutes", "INTEGER"],
  ["addon_price_paise", "INTEGER"],
]) {
  if (!db.pragma("table_info(bookings)").some((existing) => existing.name === column)) {
    db.exec(`ALTER TABLE bookings ADD COLUMN ${column} ${type}`);
  }
}
// Shown on the product card, for example a bracelet's wrist size.
if (!db.pragma("table_info(products)").some((column) => column.name === "size")) {
  db.exec("ALTER TABLE products ADD COLUMN size TEXT NOT NULL DEFAULT ''");
}

// A purchase from the Reiki Level 1 landing page: the session's name, the guide book's price if it was added,
// and the secret part of the customer's download link.
// ad_name is the ad that brought the customer to the landing page.
// When currency is USD, the order's amounts are in cents.
// is_test marks the owner's own ₹1 purchase, made with a link from Admin.
// meta_visit is what the purchase report to Meta needs. It is removed once the report is sent or no longer needed.
for (const [column, type] of [
  ["level_one_name", "TEXT"],
  ["level_one_email_status", "TEXT"],
  ["guide_book_paise", "INTEGER NOT NULL DEFAULT 0"],
  ["guide_book_token", "TEXT"],
  ["ad_name", "TEXT"],
  ["currency", "TEXT NOT NULL DEFAULT 'INR'"],
  ["meta_visit", "TEXT"],
  ["is_test", "INTEGER NOT NULL DEFAULT 0"],
]) {
  if (!db.pragma("table_info(orders)").some((existing) => existing.name === column)) {
    db.exec(`ALTER TABLE orders ADD COLUMN ${column} ${type}`);
  }
}

db.exec(`
  CREATE TABLE IF NOT EXISTS workshops (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    venue TEXT NOT NULL,
    starts_at TEXT NOT NULL,
    price_paise INTEGER NOT NULL CHECK (price_paise >= 0),
    seats INTEGER NOT NULL CHECK (seats > 0),
    image_path TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    deleted INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS workshop_bookings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
    workshop_id INTEGER NOT NULL REFERENCES workshops(id),
    workshop_title TEXT NOT NULL,
    venue TEXT NOT NULL,
    starts_at TEXT NOT NULL,
    seats INTEGER NOT NULL CHECK (seats > 0),
    status TEXT NOT NULL DEFAULT 'pending',
    email_status TEXT NOT NULL DEFAULT 'pending',
    email_error TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS gallery_photos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    image_path TEXT NOT NULL,
    caption TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
`);

const now = () => new Date().toISOString();
const healerCount = db.prepare("SELECT COUNT(*) AS count FROM healers").get().count;
if (healerCount === 0) {
  db.prepare(`
    INSERT INTO healers (name, title, bio, active, image_path, created_at)
    VALUES (?, ?, ?, 1, ?, ?)
  `).run(
    "Kalpana",
    "Reiki Level 2, Rajakriya and Angel Coach",
    "Kalpana is a Reiki Level 2 and Rajakriya practitioner and an Angel Coach. Each session begins with your intention, moves gently into the healing, and closes with quiet time to reflect. Come as you are, and take it at your own pace.",
    "/images/kalpana-healer.webp",
    now(),
  );
}

// The founder is added once; a later edit or delete in admin is kept because deleted rows stay in the table.
if (!db.prepare("SELECT 1 FROM healers WHERE name = ?").get("Bhagyashree")) {
  db.prepare(`
    INSERT INTO healers (name, title, bio, active, image_path, created_at)
    VALUES (?, ?, ?, 1, ?, ?)
  `).run(
    "Bhagyashree",
    "Reiki Master & Founder",
    "Bhagyashree is a Reiki Master and the founder of Shakti Spandana. She listens first, then guides each session gently around your intention, leaving you space to rest and reflect afterwards.",
    "/images/practitioner-hero.webp",
    now(),
  );
}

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
      ["Reiki & Chakra Balance", "A restorative session focused on relaxation, grounding, and mindful energy work.", 75, 199900],
      ["Distance Reiki Session", "A remotely held Reiki session followed by a short personal reflection.", 45, 120000],
    ].forEach((service) => addService.run(...service, now()));
  });
  seedServices();
}

// One-time corrections to live content, run once when this version first starts. Each change only
// touches a row still holding the old value, and a flag stops it running again, so later edits in admin stay.
if (!db.prepare("SELECT 1 FROM settings WHERE key = 'content_update_2026_12'").get()) {
  db.transaction(() => {
    db.prepare(`
      UPDATE healers SET bio = replace(bio, 'Shruthi', 'Aadya')
      WHERE name = 'Aadya' AND bio LIKE '%Shruthi%'
    `).run();
    const rename = db.prepare("UPDATE products SET name = ?, description = ? WHERE name = ?");
    rename.run(
      "Golden Coin Tree Ornament",
      "Decorative tree with golden coin-shaped leaves on a sturdy base. A bright piece for your desk, home or altar.",
      "Coin Tree",
    );
    rename.run(
      "Copper Orgone Pyramid",
      "Orgone pyramid with layered crystal chips, metal flakes, a copper spiral and a clear crystal point wrapped in copper wire.",
      "Money Magnet Pyramid",
    );
    rename.run(
      "Crystal Bead Bracelet",
      "Bracelet made with crystal beads on a stretch cord, for everyday wear.",
      "Money Magnet Bracelet",
    );
    db.prepare("UPDATE services SET price_paise = 199900 WHERE name = 'Reiki & Chakra Balance' AND price_paise = 190000").run();
    // Offer the 7-day package as the session's add-on, unless an add-on is already set.
    const sevenDays = db.prepare(`
      SELECT id FROM services WHERE name = '7 Days Reiki Healing Package' AND days > 1 AND deleted = 0
    `).get();
    if (sevenDays) {
      db.prepare(`
        UPDATE services SET addon_service_id = ?
        WHERE name = 'Reiki & Chakra Balance' AND addon_service_id IS NULL AND deleted = 0
      `).run(sevenDays.id);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('content_update_2026_12', ?)").run(new Date().toISOString());
  })();
}

if (!db.prepare("SELECT 1 FROM settings WHERE key = 'content_update_2026_12b'").get()) {
  db.transaction(() => {
    db.prepare(`
      UPDATE products SET description = ?
      WHERE name = 'Pyrite Raw Stone' AND (description LIKE '%cash box%' OR description LIKE '%abundance%')
    `).run("Natural raw pyrite stone with a brassy-gold metallic shine. A bright piece for your desk, shelf or altar.");
    db.prepare("INSERT INTO settings (key, value) VALUES ('content_update_2026_12b', ?)").run(new Date().toISOString());
  })();
}

module.exports = db;
