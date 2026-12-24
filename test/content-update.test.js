const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const Database = require("better-sqlite3");

// Opens the store in a fresh process, as the server does when it starts.
function startStore(dbFile) {
  execFileSync(process.execPath, ["-e", "require('./lib/store')"], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, DB_FILE: dbFile },
  });
}

test("the one-time content update fixes live rows once and then leaves admin edits alone", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "shakti-content-"));
  const dbFile = path.join(directory, "live.sqlite");
  try {
    startStore(dbFile);
    // Put the database back in the state the live site is in today.
    let db = new Database(dbFile);
    const now = new Date().toISOString();
    db.prepare("DELETE FROM settings WHERE key IN ('content_update_2026_12', 'content_update_2026_12b')").run();
    db.prepare("UPDATE services SET price_paise = 190000 WHERE name = 'Reiki & Chakra Balance'").run();
    const pkg = db.prepare("INSERT INTO services (name, description, duration_minutes, days, price_paise, created_at) VALUES (?, ?, 30, 7, 500000, ?)")
      .run("7 Days Reiki Healing Package", "Daily.", now).lastInsertRowid;
    db.prepare("INSERT INTO healers (name, title, bio, created_at) VALUES ('Aadya', 'Reiki Master', ?, ?)")
      .run("Shruthi is a Reiki master and a tarot coach.", now);
    db.prepare("INSERT INTO products (name, category, description, price_paise, stock, created_at) VALUES ('Pyrite Raw Stone', 'crystals', ?, 30000, 3, ?)")
      .run("A bright piece for your desk, cash box or altar, often chosen as a symbol of abundance.", now);
    for (const name of ["Coin Tree", "Money Magnet Pyramid", "Money Magnet Bracelet"]) {
      db.prepare("INSERT INTO products (name, category, description, price_paise, stock, created_at) VALUES (?, 'crystals', 'Old.', 80000, 3, ?)")
        .run(name, now);
    }
    db.close();

    startStore(dbFile);
    db = new Database(dbFile);
    assert.equal(db.prepare("SELECT bio FROM healers WHERE name = 'Aadya'").get().bio, "Aadya is a Reiki master and a tarot coach.");
    const names = db.prepare("SELECT name, description FROM products").all();
    assert.ok(!names.some((row) => /money|magnet|prosper|abundan|cash/i.test(row.name + row.description)));
    assert.ok(names.some((row) => row.name === "Golden Coin Tree Ornament"));
    const chakra = db.prepare("SELECT price_paise, addon_service_id FROM services WHERE name = 'Reiki & Chakra Balance'").get();
    assert.equal(chakra.price_paise, 199900);
    assert.equal(chakra.addon_service_id, Number(pkg));

    // An admin edit made afterwards survives the next restart.
    db.prepare("UPDATE services SET price_paise = 190000, addon_service_id = NULL WHERE name = 'Reiki & Chakra Balance'").run();
    db.close();
    startStore(dbFile);
    db = new Database(dbFile);
    assert.deepEqual(
      { ...db.prepare("SELECT price_paise, addon_service_id FROM services WHERE name = 'Reiki & Chakra Balance'").get() },
      { price_paise: 190000, addon_service_id: null },
    );
    db.close();
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
