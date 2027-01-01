const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const port = 34000 + Math.floor(Math.random() * 4000);
let base = `http://127.0.0.1:${port}`;
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "shakti-test-"));
const keySecret = "fake-secret";
let server;
let cookie = "";

async function call(method, url, body, headers) {
  const response = await fetch(base + url, {
    method,
    headers: { "Content-Type": "application/json", cookie, ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = response.headers.get("set-cookie");
  if (setCookie?.startsWith("rwsh_admin=")) cookie = setCookie.split(";")[0];
  return { status: response.status, body: await response.json() };
}

// Sends a form the way the admin page does: every field as a multipart part, plus image files.
async function upload(method, url, fields, images = []) {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    for (const item of [].concat(value)) form.append(name, String(item));
  }
  for (const image of images) form.append("image", new Blob([image], { type: "image/png" }), "photo.png");
  const response = await fetch(base + url, { method, headers: { cookie }, body: form });
  return { status: response.status, body: await response.json() };
}

const tinyPng = () => require("sharp")({ create: { width: 8, height: 8, channels: 3, background: "#c08040" } }).png().toBuffer();

const customer = { name: "Test Person", email: "test@example.com", phone: "9876543210" };
const address = { address: "1 Test Road", city: "Mysuru", state: "Karnataka", pincode: "570001" };

function bookingIn(days) {
  const date = new Date(Date.now() + days * 86400000);
  if (date.getDay() === 0) date.setDate(date.getDate() + 1); // No sessions on Sunday.
  const day = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
  return { serviceId: 1, healerId: 1, startsAt: `${day}T12:00` };
}

function sign(orderId, paymentId) {
  return crypto.createHmac("sha256", keySecret).update(`${orderId}|${paymentId}`).digest("hex");
}

async function pay(order, paymentId) {
  return call("POST", "/api/payments/verify", {
    razorpay_order_id: order.orderId,
    razorpay_payment_id: `${paymentId}__${order.orderId}__${order.amount}`,
    razorpay_signature: sign(order.orderId, `${paymentId}__${order.orderId}__${order.amount}`),
  });
}

async function startServer(serverPort, name, env) {
  const child = spawn(process.execPath, ["-r", path.join(__dirname, "helpers", "fake-razorpay.js"), "-r", path.join(__dirname, "helpers", "fake-delhivery.js"), "-r", path.join(__dirname, "helpers", "fake-meta.js"), "server.js"], {
    cwd: path.join(__dirname, ".."),
    env: {
      ...process.env,
      PORT: String(serverPort),
      DB_FILE: path.join(directory, `${name}.sqlite`),
      UPLOADS_DIR: path.join(directory, "uploads"),
      LANDING_HOST: "localhost",
      FAKE_META_FILE: path.join(directory, `${name}-meta.txt`),
      LANDING_DOLLARS: "true",
      GUIDE_BOOK_FILE: path.join(directory, `${name}-guide-book.pdf`),
      ADMIN_PASSWORD: "test-password",
      SESSION_SECRET: "test-session-secret",
      RAZORPAY_KEY_ID: "rzp_test_abcdef123",
      RAZORPAY_KEY_SECRET: keySecret,
      SMTP_HOST: "",
      PAYMENT_RECHECK_SECONDS: "1",
      DELHIVERY_API_TOKEN: "",
      WHATSAPP_NUMBER: "91 98765 43210",
      META_PIXEL_ID: "1234567890",
      ...env,
    },
    stdio: "ignore",
  });
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      if ((await fetch(`http://127.0.0.1:${serverPort}/api/health`)).ok) return child;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  child.kill();
  throw new Error("The test server did not start.");
}

async function stopServer(child) {
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.kill();
  await exited;
}

test.before(async () => {
  server = await startServer(port, "test");
  assert.equal((await call("POST", "/api/admin/login", { password: "test-password" })).status, 200);
});

test.after(async () => {
  await stopServer(server);
  fs.rmSync(directory, { recursive: true, force: true });
});

test("nothing can be booked or bought without Razorpay keys in the environment", async () => {
  const otherPort = port + 4000;
  const other = await startServer(otherPort, "no-keys", { RAZORPAY_KEY_ID: "", RAZORPAY_KEY_SECRET: "" });
  try {
    const get = async (url) => (await fetch(`http://127.0.0.1:${otherPort}${url}`)).json();
    const post = async (url, body) => fetch(`http://127.0.0.1:${otherPort}${url}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    assert.equal((await get("/api/catalog")).onlinePaymentReady, false);
    assert.equal((await post("/api/checkout", { customer, booking: bookingIn(3) })).status, 503);
    assert.equal((await post("/api/manual-checkout", { customer, booking: bookingIn(3) })).status, 404, "unpaid requests are gone");
  } finally {
    await stopServer(other);
  }
});

test("keys Razorpay rejects keep customers on WhatsApp and show in admin", async () => {
  const otherPort = port + 4001;
  const other = await startServer(otherPort, "bad-keys", { RAZORPAY_KEY_SECRET: "wrong-secret" });
  try {
    const at = (url, options) => fetch(`http://127.0.0.1:${otherPort}${url}`, options);
    let ready = true;
    for (let attempt = 0; attempt < 20 && ready; attempt += 1) {
      ready = (await (await at("/api/catalog")).json()).onlinePaymentReady;
      if (ready) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(ready, false);
    const login = await at("/api/admin/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: "test-password" }) });
    const settings = await (await at("/api/admin/settings", { headers: { cookie: login.headers.get("set-cookie").split(";")[0] } })).json();
    assert.equal(settings.razorpay.rejected, true);
  } finally {
    await stopServer(other);
  }
});

test("Razorpay keys come only from the environment and the secret is never returned", async () => {
  const catalog = (await call("GET", "/api/catalog")).body;
  assert.equal(catalog.onlinePaymentReady, true);
  assert.equal(catalog.shippingFeePaise, 9900);
  assert.equal((await call("PUT", "/api/admin/razorpay", { keyId: "rzp_live_abcdef123", keySecret })).status, 404);
  const settings = (await call("GET", "/api/admin/settings")).body;
  assert.equal(settings.razorpay.testMode, true);
  assert.equal(settings.razorpay.rejected, false);
  assert.ok(!JSON.stringify(settings).includes(keySecret));
});

test("serves the WhatsApp number and Pixel ID, allows the Pixel and keeps admin out of search", async () => {
  const config = await (await fetch(`${base}/site-config.js`)).text();
  assert.match(config, /"whatsappNumber":"919876543210"/);
  assert.match(config, /"pixelId":"1234567890"/);
  const home = await fetch(`${base}/`);
  assert.match(home.headers.get("content-security-policy"), /script-src[^;]*https:\/\/connect\.facebook\.net/);
  assert.doesNotMatch(await home.text(), /href="\/admin"/, "no admin link on the public page");
  for (const page of ["privacy", "terms", "refund", "shipping", "contact", "disclaimer"]) {
    assert.equal((await fetch(`${base}/${page}`)).status, 200, page);
  }
  assert.match((await fetch(`${base}/admin`)).headers.get("x-robots-tag"), /noindex/);
});

test("an online booking keeps its healer and survives closing the payment window", async () => {
  const booking = bookingIn(5);
  const first = await call("POST", "/api/checkout", { customer, booking });
  assert.equal(first.status, 201);

  const stranger = await call("POST", "/api/checkout", { customer, booking });
  assert.equal(stranger.status, 409);

  const retry = await call("POST", "/api/checkout", { customer, booking, previousOrderId: first.body.internalOrderId });
  assert.equal(retry.status, 201);

  const paid = await pay(retry.body, "pay_booking");
  assert.equal(paid.status, 200);
  assert.equal(paid.body.bookingStatus, "confirmed");
  assert.equal((await pay(first.body, "pay_late")).body.bookingStatus, "review", "a late second payment needs the admin");

  const { bookings } = (await call("GET", "/api/admin/orders")).body;
  assert.ok(bookings.every((item) => item.healer_name === "Kalpana"));
});

test("a paid product order reduces stock once and rejects a forged signature", async () => {
  const before = (await call("GET", "/api/catalog")).body.products[1];
  const order = await call("POST", "/api/checkout", { customer, address, items: [{ productId: 2, quantity: 1 }] });
  assert.equal(order.status, 201);
  assert.equal(order.body.amount, before.pricePaise + 9900);

  const forged = await call("POST", "/api/payments/verify", {
    razorpay_order_id: order.body.orderId, razorpay_payment_id: "pay_x", razorpay_signature: "0".repeat(64),
  });
  assert.equal(forged.status, 400);

  assert.equal((await pay(order.body, "pay_product")).body.status, "paid");
  assert.equal((await pay(order.body, "pay_product")).body.status, "paid");
  assert.equal((await call("GET", "/api/catalog")).body.products[1].stock, before.stock - 1);
});

test("connects Delhivery, checks PIN codes and sends each paid order once", async () => {
  const save = (token, pickupName = "Main Store") => call("PUT", "/api/admin/delhivery", { token, pickupName });
  assert.equal((await save("wrong")).status, 400);
  assert.equal((await call("GET", "/api/admin/settings")).body.delhivery.configured, false);
  assert.equal((await save("fake-test-token")).body.delhivery.mode, "test");
  assert.equal((await save("fake-token")).body.delhivery.mode, "live");
  assert.ok(!JSON.stringify((await call("GET", "/api/admin/settings")).body).includes("fake-token"));

  const items = [{ productId: 3, quantity: 1 }];
  const undeliverable = await call("POST", "/api/checkout", { customer, address: { ...address, pincode: "999999" }, items });
  assert.equal(undeliverable.status, 400);

  const shipmentOf = async (id) => (await call("GET", "/api/admin/orders")).body.orders.find((order) => order.id === id);
  const paid = await call("POST", "/api/checkout", { customer, address, items });
  await pay(paid.body, "pay_auto");
  const shipped = await shipmentOf(paid.body.internalOrderId);
  assert.equal(shipped.shipment_status, "created");
  const again = await call("POST", `/api/admin/orders/${paid.body.internalOrderId}/ship`);
  assert.equal(again.body.tracking, shipped.shipment_tracking, "sending twice does not create a second shipment");

  await save("", "Wrong name");
  const refused = await call("POST", "/api/checkout", { customer, address, items });
  await pay(refused.body, "pay_refused");
  const order = await shipmentOf(refused.body.internalOrderId);
  assert.equal(order.status, "paid");
  assert.equal(order.shipment_status, "error");
  assert.match(order.shipment_error, /ClientWarehouse/);
});

test("finds a payment when the customer closed the page early", async () => {
  const order = await call("POST", "/api/checkout", { customer: { ...customer, name: "Closed Early" }, booking: bookingIn(9) });
  assert.equal(order.status, 201);
  let status;
  for (let attempt = 0; attempt < 40 && status !== "paid"; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    status = (await call("GET", "/api/admin/orders")).body.orders.find((item) => item.id === order.body.internalOrderId).status;
  }
  assert.equal(status, "paid");
});

test("a healer can only be booked for the sessions they offer", async () => {
  const { healers } = (await call("GET", "/api/healers")).body;
  const founder = healers.find((healer) => healer.name === "Bhagyashree");
  assert.deepEqual(founder.serviceIds, [], "a new healer offers every session");

  const fields = { name: founder.name, title: founder.title, bio: founder.bio, active: "true", slotTimes: ["07:00", "12:00", "14:00"] };
  assert.equal((await call("PUT", `/api/admin/healers/${founder.id}`, { ...fields, serviceIds: [] })).status, 400);
  assert.equal((await call("PUT", `/api/admin/healers/${founder.id}`, { ...fields, serviceIds: ["2"] })).status, 200);
  const updated = (await call("GET", "/api/healers")).body.healers.find((healer) => healer.id === founder.id);
  assert.deepEqual(updated.serviceIds, [2]);

  const booking = { ...bookingIn(9), healerId: founder.id };
  const [date] = booking.startsAt.split("T");
  assert.equal((await call("GET", `/api/availability?date=${date}&serviceId=1&healerId=${founder.id}`)).status, 400);
  assert.equal((await call("POST", "/api/checkout", { customer, booking })).status, 400);
  assert.equal((await call("GET", `/api/availability?date=${date}&serviceId=2&healerId=${founder.id}`)).status, 200);
});

test("a package holds its time with that healer on every one of its days", async () => {
  const created = await call("POST", "/api/admin/services", {
    name: "21 Days Healing", description: "Daily distance Reiki.", price: "2100", durationMinutes: "30", days: "21", active: "true",
  });
  assert.equal(created.status, 201);
  const serviceId = created.body.service.id;
  const start = bookingIn(20).startsAt.slice(0, 10);
  const later = new Date(`${start}T12:00:00`);
  later.setDate(later.getDate() + 6);
  const laterDay = [later.getFullYear(), String(later.getMonth() + 1).padStart(2, "0"), String(later.getDate()).padStart(2, "0")].join("-");
  const times = async (date) => (await call("GET", `/api/availability?date=${date}&serviceId=${serviceId}&healerId=1`)).body.slots;

  assert.deepEqual(await times(start), ["07:00", "08:00", "09:00", "19:00", "20:00"]);
  const book = (date, time) => call("POST", "/api/checkout", {
    customer, booking: { serviceId, healerId: 1, startsAt: `${date}T${time}` },
  });
  assert.equal((await book(start, "12:00")).status, 409, "a package cannot use a single-session time");
  assert.equal((await book(start, "07:00")).status, 201);
  assert.ok(!(await times(laterDay)).includes("07:00"), "day 7 of the package is taken too");
  assert.equal((await book(laterDay, "07:00")).status, 409);
  assert.equal((await book(laterDay, "08:00")).status, 201);
});

test("a workshop sells only the seats it has", async () => {
  const date = bookingIn(15).startsAt.slice(0, 10);
  const created = await call("POST", "/api/admin/workshops", {
    title: "Reiki Level 1", description: "One day, in person.", venue: "Mysuru", date, time: "10:00", price: "1500", seats: "3", active: "true",
  });
  assert.equal(created.status, 201);
  const workshopId = created.body.workshop.id;
  const seatsLeft = async () => (await call("GET", "/api/catalog")).body.workshops.find((item) => item.id === workshopId).seatsLeft;
  const book = (seats) => call("POST", "/api/checkout", { customer, workshop: { workshopId, seats } });

  const first = await book(2);
  assert.equal(first.status, 201);
  assert.equal(first.body.amount, 300000);
  assert.equal(await seatsLeft(), 1);
  assert.equal((await book(2)).status, 409);
  assert.equal((await call("POST", "/api/checkout", { customer, workshop: { workshopId, seats: 1 }, booking: bookingIn(15) })).status, 400);

  assert.equal((await pay(first.body, "pay_workshop")).body.status, "paid");
  const { workshopBookings } = (await call("GET", "/api/admin/orders")).body;
  assert.equal(workshopBookings.find((item) => item.order_id === first.body.internalOrderId).status, "confirmed");
});

test("a session's add-on package is priced by the server and holds its own times", async () => {
  const pkg = await call("POST", "/api/admin/services", {
    name: "7 Days Reiki Healing Package", description: "Daily distance Reiki.", price: "5000", durationMinutes: "30", days: "7", active: "true",
  });
  assert.equal(pkg.status, 201);
  const session = (await call("GET", "/api/admin/services")).body.services.find((item) => item.name === "Reiki & Chakra Balance");
  assert.equal(session.price_paise, 199900);
  const sessionFields = { name: session.name, description: session.description, price: "1999", durationMinutes: "75", days: "1", active: "true" };
  assert.equal((await call("PUT", `/api/admin/services/${session.id}`, { ...sessionFields, addonServiceId: session.id })).status, 400, "only a package can be an add-on");
  assert.equal((await call("PUT", `/api/admin/services/${session.id}`, { ...sessionFields, addonServiceId: pkg.body.service.id })).status, 200);
  const listed = (await call("GET", "/api/catalog")).body.services.find((item) => item.id === session.id);
  assert.equal(listed.addonServiceId, pkg.body.service.id);

  const booking = { ...bookingIn(47), serviceId: session.id };
  const packageStart = (() => {
    const day = new Date(`${booking.startsAt.slice(0, 10)}T12:00:00`);
    day.setDate(day.getDate() + 1);
    return [day.getFullYear(), String(day.getMonth() + 1).padStart(2, "0"), String(day.getDate()).padStart(2, "0")].join("-");
  })();
  assert.equal((await call("POST", "/api/checkout", { customer, booking: { ...booking, addon: { time: "12:00" } } })).status, 400, "a package runs only at package times");
  assert.equal((await call("POST", "/api/checkout", { customer, booking: { ...bookingIn(48), serviceId: 3, addon: { time: "07:00" } } })).status, 400, "a session without an add-on refuses one");

  const order = await call("POST", "/api/checkout", { customer, booking: { ...booking, addon: { time: "07:00" }, price: 1 } });
  assert.equal(order.status, 201);
  assert.equal(order.body.amount, 199900 + 500000, "the server adds both prices and ignores any price sent");
  const slots = async (date) => (await call("GET", `/api/availability?date=${date}&serviceId=${pkg.body.service.id}&healerId=1`)).body.slots;
  assert.ok(!(await slots(packageStart)).includes("07:00"), "the package time is held while the customer pays");

  const paid = await pay(order.body, "pay_addon");
  assert.equal(paid.body.bookingStatus, "confirmed");
  assert.equal(paid.body.amountPaise, 699900);
  const saved = (await call("GET", "/api/admin/orders")).body.bookings.find((item) => item.order_id === order.body.internalOrderId);
  assert.equal(saved.addon_starts_at, `${packageStart}T07:00`);
  assert.equal(saved.addon_days, 7);
  assert.equal(saved.addon_price_paise, 500000);
});

test("a product shows its size", async () => {
  const product = await call("POST", "/api/admin/products", {
    name: "Rose Quartz Bracelet", category: "crystals", description: "8 mm beads.", price: "600", stock: "5", weightGrams: "50", size: "Fits wrists up to 17 cm", active: "true",
  });
  assert.equal(product.status, 201);
  const listed = (await call("GET", "/api/catalog")).body.products.find((item) => item.id === product.body.product.id);
  assert.equal(listed.size, "Fits wrists up to 17 cm");
});

test("admin forms save with an image, even with every session and time ticked", async () => {
  const image = await tinyPng();
  const serviceIds = (await call("GET", "/api/admin/services")).body.services.map((service) => service.id);
  const slotTimes = ["07:00", "08:00", "09:00", "12:00", "14:00", "15:00", "16:00", "17:00", "19:00", "20:00"];
  const healer = { name: "Image Healer", title: "Reiki Master", bio: "Bio.", active: "true", serviceIds, slotTimes };

  const created = await upload("POST", "/api/admin/healers", healer, [image]);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.match(created.body.healer.image_path, /^\/uploads\/.+\.webp$/);
  const edited = await upload("PUT", `/api/admin/healers/${created.body.healer.id}`, { ...healer, title: "Founder" }, [image]);
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.equal(edited.body.healer.title, "Founder");
  assert.ok(fs.existsSync(path.join(directory, "uploads", path.basename(edited.body.healer.image_path))));

  const product = await upload("POST", "/api/admin/products", {
    name: "Image Product", category: "crystals", description: "A stone.", price: "100", stock: "3", weightGrams: "200", active: "true",
  }, [image]);
  assert.equal(product.status, 201, JSON.stringify(product.body));
  const service = await upload("POST", "/api/admin/services", {
    name: "Image Session", description: "A session.", price: "100", durationMinutes: "30", days: "1", active: "true",
  }, [image]);
  assert.equal(service.status, 201, JSON.stringify(service.body));
  const workshop = await upload("POST", "/api/admin/workshops", {
    title: "Image Workshop", venue: "Mysuru", date: bookingIn(30).startsAt.slice(0, 10), time: "10:00", price: "100", seats: "5", active: "true",
  }, [image]);
  assert.equal(workshop.status, 201, JSON.stringify(workshop.body));
  assert.equal((await upload("POST", "/api/admin/gallery", { caption: "Event" }, [image])).status, 201);

  const twoImages = await upload("POST", "/api/admin/healers", healer, [image, image]);
  assert.equal(twoImages.status, 400);
  assert.equal(twoImages.body.error, "Upload one image at a time.");
  const tooMany = await upload("POST", "/api/admin/healers", { ...healer, serviceIds: Array.from({ length: 120 }, (_, index) => index + 1) }, [image]);
  assert.equal(tooMany.status, 400);
  assert.match(tooMany.body.error, /too many fields/);

  // Leaves the healer list as the later tests expect it.
  assert.equal((await call("POST", `/api/admin/healers/${created.body.healer.id}/delete`)).status, 200);
});

test("deleting removes a record everywhere but keeps past orders", async () => {
  const ordersBefore = (await call("GET", "/api/admin/orders")).body;
  for (const [kind, id] of [["products", 2], ["services", 1], ["healers", 1]]) {
    assert.equal((await call("POST", `/api/admin/${kind}/${id}/delete`)).status, 200);
    assert.ok(!(await call("GET", `/api/admin/${kind}`)).body[kind].some((item) => item.id === id));
    assert.equal((await call("POST", `/api/admin/${kind}/${id}/delete`)).status, 404);
  }
  const catalog = (await call("GET", "/api/catalog")).body;
  assert.ok(!catalog.products.some((item) => item.id === 2));
  assert.ok(!catalog.services.some((item) => item.id === 1));
  assert.deepEqual((await call("GET", "/api/healers")).body.healers.map((healer) => healer.name), ["Bhagyashree"]);
  assert.deepEqual((await call("GET", "/api/admin/orders")).body, ordersBefore);

  const signedIn = cookie;
  cookie = "";
  assert.equal((await call("POST", "/api/admin/products/1/delete")).status, 401);
  cookie = signedIn;
});

test("the Level 1 page sells the guide book with the session and gives it only to paid orders", async (context) => {
  // Its own server, because the shared one is close to the checkout rate limit by now.
  const mainBase = base;
  const other = await startServer(port + 4002, "level-1");
  base = `http://127.0.0.1:${port + 4002}`;
  context.after(async () => {
    base = mainBase;
    await stopServer(other);
  });
  await call("POST", "/api/admin/login", { password: "test-password" });
  const landing = `http://localhost:${port + 4002}`;
  assert.match(await (await fetch(`${landing}/?ad=offer-kn`)).text(), /Begin your Reiki journey/);
  assert.doesNotMatch(await (await fetch(`${base}/`)).text(), /Begin your Reiki journey/, "the main site is unchanged");
  assert.equal((await fetch(`${base}/landing.js`)).status, 404, "only at its own address");
  for (const page of ["/admin", "/terms", "/index.js"]) {
    const response = await fetch(landing + page, { redirect: "manual" });
    assert.equal(response.headers.get("location"), `https://reikishakthi.com${page}`);
  }
  assert.equal((await fetch(`${landing}/site-config.js`)).status, 200);
  const service = (await upload("POST", "/api/admin/services", {
    name: "Reiki Level 1 Initiation", description: "Attunement", durationMinutes: 60, price: 2500, active: true,
  })).body.service;
  const levelOne = { guideBook: true, ad: "offer-kn" };

  assert.equal((await call("GET", "/api/level-1")).body.guideBookPrice, null, "not offered before the PDF is on the server");
  assert.equal((await call("POST", "/api/checkout", { customer, levelOne })).status, 409);
  const sendBook = async (content, headers) => {
    const form = new FormData();
    form.append("guideBook", new Blob([content], { type: "application/pdf" }), "book.pdf");
    return (await fetch(`${base}/api/admin/guide-book`, { method: "PUT", headers, body: form })).status;
  };
  assert.equal(await sendBook("%PDF-1.7 book", {}), 401, "only Admin can save the guide book");
  assert.equal(await sendBook("not a PDF", { cookie }), 400);
  assert.equal((await call("GET", "/api/admin/settings")).body.guideBook.ready, false);
  assert.equal(await sendBook("%PDF-1.7 book", { cookie }), 200);
  assert.equal((await call("GET", "/api/admin/settings")).body.guideBook.ready, true);
  const offer = (await call("GET", "/api/level-1")).body;
  assert.equal(offer.service.id, service.id);
  assert.equal(offer.guideBookPrice, 29900);
  assert.equal(offer.offerPrice, 199900);
  assert.deepEqual([offer.currency, offer.regularPrice], ["INR", 250000]);
  assert.equal((await call("GET", "/api/catalog")).body.services.find((item) => item.id === service.id).pricePaise, 250000, "the main site keeps its price");
  assert.ok(offer.healers.length > 1);

  assert.equal((await call("POST", "/api/checkout", { customer, levelOne, booking: bookingIn(21) })).status, 400, "bought on its own");
  const opened = { "X-Level-One-Opening": offer.opening };
  const order = await call("POST", "/api/checkout", { customer, levelOne }, opened);
  assert.equal(order.status, 201);
  assert.equal(order.body.amount, 199900 + 29900);
  const saved = async () => (await call("GET", "/api/admin/orders")).body.orders.find((item) => item.id === order.body.internalOrderId);
  assert.equal((await saved()).guide_book_path, null, "no link before payment");
  assert.ok(!JSON.stringify(order.body).includes("guide"));

  const paid = await pay(order.body, "pay_guide");
  assert.equal(paid.body.status, "paid");
  const download = await fetch(base + paid.body.guideBookPath);
  assert.equal(download.status, 200);
  assert.match(download.headers.get("content-disposition"), /Reiki-Level-1-Guide-Book\.pdf/);
  assert.equal(await download.text(), "%PDF-1.7 book");
  assert.equal((await fetch(`${base}/guide-book/wrong`)).status, 404);

  const inAdmin = await saved();
  assert.deepEqual(inAdmin.items.map((item) => item.name), ["Reiki Level 1 Initiation", "Reiki Level 1 guide book"]);
  assert.equal(inAdmin.guide_book_path, paid.body.guideBookPath);
  assert.equal(inAdmin.ad_name, "offer-kn");
  assert.equal(inAdmin.guide_book_token, undefined);

  const plain = await call("POST", "/api/checkout", { customer, levelOne: { ad: "<b>" } }, opened);
  assert.equal(plain.body.amount, 199900);
  assert.equal((await pay(plain.body, "pay_plain")).body.guideBookPath, null);

  // Inside the Facebook and Instagram apps the payment comes back as a form post, and the page then confirms it.
  const sendBack = (fields) => fetch(`${base}/api/payments/return?ad=offer-kn`, { method: "POST", body: new URLSearchParams(fields), redirect: "manual" });
  const refused = await sendBack({ "error[code]": "BAD_REQUEST_ERROR" });
  assert.deepEqual([refused.status, refused.headers.get("location"), refused.headers.get("set-cookie")], [303, "/?ad=offer-kn#not-paid", null]);
  const inApp = (await call("POST", "/api/checkout", { customer, levelOne: { guideBook: true } }, opened)).body;
  const paymentId = `pay_inapp__${inApp.orderId}__${inApp.amount}`;
  const confirmReturn = async (signature) => {
    const back = await sendBack({ razorpay_order_id: inApp.orderId, razorpay_payment_id: paymentId, razorpay_signature: signature });
    assert.equal(back.headers.get("location"), "/?ad=offer-kn#paid", "the payment stays out of the address");
    assert.match(back.headers.get("set-cookie"), /HttpOnly/);
    return call("POST", "/api/payments/verify", { returned: true }, { cookie: back.headers.get("set-cookie").split(";")[0] });
  };
  assert.equal((await confirmReturn("f".repeat(64))).status, 400, "a forged return is refused");
  const confirmed = await confirmReturn(sign(inApp.orderId, paymentId));
  assert.equal(confirmed.body.status, "paid");
  assert.match(confirmed.body.guideBookPath, /^\/guide-book\//);

  // The offer price lasts five minutes each time the page is opened, and only the server can say when that was.
  const openedAgo = (seconds, secret = "test-session-secret") => {
    const time = Date.now() - seconds * 1000;
    return `${time}.${crypto.createHmac("sha256", secret).update(`level-1-offer:${time}`).digest("base64url")}`;
  };
  const early = (await call("GET", "/api/level-1", null, { "X-Level-One-Opening": openedAgo(200) })).body;
  assert.equal(early.offerPrice, 199900);
  assert.ok(Math.abs(early.offerEndsAt - early.now - 100000) < 2000, "an open page keeps its countdown");
  const late = openedAgo(400);
  const after = (await call("GET", "/api/level-1", null, { "X-Level-One-Opening": late })).body;
  assert.deepEqual([after.offerPrice, after.regularPrice, after.offerEndsAt, after.guideBookPrice], [250000, null, null, 29900]);
  // Earlier visits are not remembered, also not by the cookie that the page used to set.
  const again = (await call("GET", "/api/level-1", null, { cookie: `level_one_opening=${late}` })).body;
  assert.deepEqual([again.offerPrice, again.regularPrice], [199900, 250000]);
  assert.ok(Math.abs(again.offerEndsAt - again.now - 300000) < 2000, "opening the page again starts a full five minutes");
  const buyAt = (token, price) => call("POST", "/api/checkout", { customer, levelOne: { price } }, { "X-Level-One-Opening": token });
  assert.equal((await buyAt(late, 199900)).status, 409, "the offer price is refused afterwards");
  assert.equal((await buyAt(late, 250000)).body.amount, 250000);
  assert.equal((await buyAt(again.opening, 199900)).body.amount, 199900);
  assert.equal((await buyAt(openedAgo(310), 199900)).body.amount, 199900, "pressed in the last seconds");
  assert.equal((await buyAt(openedAgo(310), 250000)).body.amount, 250000, "pressed just after it");
  assert.equal((await buyAt(openedAgo(5, "forged"), 199900)).status, 409, "a made-up time does not count");

  // Visitors outside India see and pay dollars, decided by the server from their address.
  const from = (address) => ({ "X-Forwarded-For": address });
  const america = from("8.8.8.8");
  const abroad = (await call("GET", "/api/level-1", null, america)).body;
  assert.deepEqual([abroad.currency, abroad.offerPrice, abroad.regularPrice, abroad.guideBookPrice], ["USD", 1900, null, 400]);
  assert.equal((await call("GET", "/api/level-1", null, from("81.2.69.142"))).body.currency, "USD", "the UK too");
  for (const address of ["49.36.0.1", "2409:4000::1", "8.8.8.8, 49.36.0.1", "49.36.0.1, 172.18.0.1", "nonsense"]) {
    assert.equal((await call("GET", "/api/level-1", null, from(address))).body.currency, "INR", address);
  }
  const visitor = { ...customer, phone: "+1 415 555 0100" };
  assert.equal((await call("POST", "/api/checkout", { customer, levelOne }, america)).status, 400, "the phone needs its country code");
  assert.equal((await call("POST", "/api/checkout", { customer: visitor, levelOne: { ...levelOne, currency: "INR" } }, america)).status, 409, "never charged in another currency than shown");
  const dollars = await call("POST", "/api/checkout", { customer: visitor, levelOne: { ...levelOne, currency: "USD" } }, america);
  assert.deepEqual([dollars.body.amount, dollars.body.currency], [2300, "USD"]);
  const paidDollars = await pay(dollars.body, "pay_dollars");
  assert.deepEqual([paidDollars.body.status, paidDollars.body.currency], ["paid", "USD"]);
  const dollarOrder = (await call("GET", "/api/admin/orders")).body.orders.find((item) => item.id === dollars.body.internalOrderId);
  assert.deepEqual([dollarOrder.amount_paise, dollarOrder.currency], [2300, "USD"]);
  const shop = await call("POST", "/api/checkout", { customer, booking: bookingIn(22) }, america);
  assert.equal(shop.body.currency, "INR", "the main site stays in rupees");

  // The landing page's limit is its own and counts each visitor, so ads can't use up the main site's.
  const attempt = async (url, address) => (await fetch(`${url}/api/payments/verify`, { method: "POST", headers: from(address) })).status;
  for (let count = 0; count < 30; count += 1) await attempt(landing, "49.36.0.1");
  assert.equal(await attempt(landing, "49.36.0.1"), 429);
  assert.equal(await attempt(landing, "49.36.0.2"), 400, "another visitor");
  assert.equal(await attempt(base, "49.36.0.1"), 400, "the main site");
});

test("the landing page shows rupees to everyone while dollars are off", async () => {
  const child = await startServer(port + 4100, "rupees", { LANDING_DOLLARS: "" });
  const mainBase = base;
  const mainCookie = cookie;
  try {
    base = `http://127.0.0.1:${port + 4100}`;
    cookie = "";
    await call("POST", "/api/admin/login", { password: "test-password" });
    const fields = { name: "Reiki Level 1 Initiation", description: "Attunement", durationMinutes: 60, price: 1999, days: 1, active: true };
    const service = (await upload("POST", "/api/admin/services", fields)).body.service;
    const america = { "X-Forwarded-For": "8.8.8.8" };
    let offer = (await call("GET", "/api/level-1", null, america)).body;
    assert.deepEqual([offer.currency, offer.offerPrice, offer.regularPrice], ["INR", 199900, null], "nothing is struck through unless the main site charges more");
    await upload("PUT", `/api/admin/services/${service.id}`, { ...fields, price: 2500 });
    offer = (await call("GET", "/api/level-1", null, america)).body;
    assert.deepEqual([offer.offerPrice, offer.regularPrice], [199900, 250000]);
    const order = await call("POST", "/api/checkout", { customer, levelOne: { currency: "INR" } }, { ...america, "X-Level-One-Opening": offer.opening });
    assert.deepEqual([order.body.amount, order.body.currency], [199900, "INR"]);
  } finally {
    base = mainBase;
    cookie = mainCookie;
    await stopServer(child);
  }
});

test("a paid Level 1 purchase is reported to Meta once, and a failed report never touches the order", async () => {
  const name = "meta";
  const child = await startServer(port + 4200, name, {});
  const mainBase = base;
  const mainCookie = cookie;
  const file = path.join(directory, `${name}-meta.txt`);
  const reports = () => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);
  const purchases = () => reports().filter((report) => report.event_name === "Purchase");
  const until = async (check) => {
    for (let attempt = 0; attempt < 60 && !check(); attempt += 1) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.ok(check());
  };
  try {
    base = `http://127.0.0.1:${port + 4200}`;
    cookie = "";
    assert.equal((await call("PUT", "/api/admin/meta", { token: "fake-meta-token" })).status, 401);
    await call("POST", "/api/admin/login", { password: "test-password" });
    await upload("POST", "/api/admin/services", { name: "Reiki Level 1 Initiation", description: "Attunement", durationMinutes: 60, price: 2500, active: true });
    const visit = { cookie: "_fbp=fb.1.1700000000000.123; _fbc=fb.1.1700000000001.AbC-d_e", "User-Agent": "Test Browser", "X-Forwarded-For": "49.36.0.1" };
    const buy = async (paymentName, body = { levelOne: { ad: "recharge" } }) => {
      const order = await call("POST", "/api/checkout", { customer, ...body }, visit);
      assert.equal((await pay(order.body, paymentName)).body.status, "paid");
      return order.body.internalOrderId;
    };

    // Before the token is saved, purchases wait.
    const first = await buy("pay_meta_one");
    assert.equal(reports().length, 0);
    assert.equal((await call("PUT", "/api/admin/meta", { token: "wrong" })).status, 400);
    const connected = await call("PUT", "/api/admin/meta", { token: "fake-meta-token" });
    assert.deepEqual([connected.body.meta.connected, connected.body.meta.pixelId], [true, "1234567890"]);
    assert.ok(!JSON.stringify((await call("GET", "/api/admin/settings")).body).includes("fake-meta-token"), "the token is never shown again");
    await until(() => purchases().length === 1);
    const [report] = purchases();
    assert.equal(report.path, "/v26.0/1234567890/events");
    assert.equal(report.event_id, first, "the browser's Purchase has the same ID");
    assert.equal(report.action_source, "website");
    assert.equal(report.custom_data.currency, "INR");
    assert.ok(report.custom_data.value > 1000 && report.custom_data.value < 3000, "in rupees, not paise");
    assert.deepEqual(report.user_data, {
      client_ip_address: "49.36.0.1", client_user_agent: "Test Browser", fbp: "fb.1.1700000000000.123", fbc: "fb.1.1700000000001.AbC-d_e",
    });
    assert.ok(![customer.name, customer.email, customer.phone].some((detail) => JSON.stringify(report).includes(detail)));
    assert.ok(!JSON.stringify((await call("GET", "/api/admin/orders")).body).includes("Test Browser"));

    // While Meta is down, the order is still paid, and the report follows later.
    fs.writeFileSync(`${file}.down`, "");
    const second = await buy("pay_meta_two");
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(purchases().length, 1);
    fs.rmSync(`${file}.down`);
    await until(() => purchases().length === 2);
    assert.equal(purchases()[1].event_id, second);

    await buy("pay_meta_three", { booking: bookingIn(9) });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.equal(purchases().length, 2, "only the landing page's purchases, each once");
  } finally {
    base = mainBase;
    cookie = mainCookie;
    await stopServer(child);
  }
});

test("only the owner's link from Admin opens the ₹1 test purchase, for one payment", async () => {
  const name = "one-rupee";
  const child = await startServer(port + 4300, name, {});
  const mainBase = base;
  const mainCookie = cookie;
  try {
    base = `http://127.0.0.1:${port + 4300}`;
    const landing = `http://localhost:${port + 4300}`;
    cookie = "";
    assert.equal((await call("POST", "/api/admin/test-purchase")).status, 401, "visitors cannot make the link");
    await call("POST", "/api/admin/login", { password: "test-password" });
    await upload("POST", "/api/admin/services", { name: "Reiki Level 1 Initiation", description: "Attunement", durationMinutes: 60, price: 2500, active: true });
    fs.writeFileSync(path.join(directory, `${name}-guide-book.pdf`), "%PDF-1.7 book");
    const open = async () => {
      const { body } = await call("POST", "/api/admin/test-purchase");
      const response = await fetch(landing + new URL(body.url).pathname, { redirect: "manual" });
      assert.equal(response.headers.get("location"), "/#book", "the secret is not in the page's address");
      return { cookie: response.headers.get("set-cookie").split(";")[0] };
    };
    const replaced = await open();
    const test = await open();
    const buy = (headers) => call("POST", "/api/checkout", { customer, levelOne: { guideBook: true, price: 100, test: true } }, headers);
    for (const headers of [{ cookie: "" }, { cookie: "test_purchase=" }, { cookie: "test_purchase=guess" }, replaced]) {
      assert.notEqual((await call("GET", "/api/level-1", null, headers)).body.offerPrice, 100);
      const order = await buy(headers);
      assert.ok(order.status === 409 || order.body.amount > 100000, "a visitor never gets the test price");
    }
    assert.equal((await fetch(`${landing}/api/test-purchase/guess`)).status, 404);

    const offer = (await call("GET", "/api/level-1", null, test)).body;
    assert.deepEqual([offer.test, offer.offerPrice, offer.guideBookPrice, offer.regularPrice], [true, 100, 0, null]);
    const unpaid = await buy(test);
    const order = await buy(test);
    assert.deepEqual([unpaid.body.amount, order.body.amount], [100, 100], "closing the payment window does not use up the link");
    const paid = await pay(order.body, "pay_one_rupee");
    assert.equal(await (await fetch(base + paid.body.guideBookPath)).text(), "%PDF-1.7 book");
    const inAdmin = (await call("GET", "/api/admin/orders")).body.orders.find((item) => item.id === order.body.internalOrderId);
    assert.deepEqual([inAdmin.is_test, inAdmin.amount_paise, inAdmin.items.length], [1, 100, 2]);

    assert.notEqual((await call("GET", "/api/level-1", null, test)).body.offerPrice, 100, "one payment ends the link");
    assert.ok((await buy(test)).body.amount !== 100);
  } finally {
    base = mainBase;
    cookie = mainCookie;
    await stopServer(child);
  }
});
