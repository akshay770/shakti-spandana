const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const port = 34000 + Math.floor(Math.random() * 4000);
const base = `http://127.0.0.1:${port}`;
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "shakti-test-"));
const keySecret = "fake-secret";
let server;
let cookie = "";

async function call(method, url, body) {
  const response = await fetch(base + url, {
    method,
    headers: { "Content-Type": "application/json", cookie },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = response.headers.get("set-cookie");
  if (setCookie) cookie = setCookie.split(";")[0];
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

test.before(async () => {
  server = spawn(process.execPath, ["-r", path.join(__dirname, "helpers", "fake-razorpay.js"), "-r", path.join(__dirname, "helpers", "fake-delhivery.js"), "server.js"], {
    cwd: path.join(__dirname, ".."),
    env: {
      ...process.env,
      PORT: String(port),
      DB_FILE: path.join(directory, "test.sqlite"),
      UPLOADS_DIR: path.join(directory, "uploads"),
      ADMIN_PASSWORD: "test-password",
      SESSION_SECRET: "test-session-secret",
      RAZORPAY_KEY_ID: "",
      RAZORPAY_KEY_SECRET: "",
      SMTP_HOST: "",
      PAYMENT_RECHECK_SECONDS: "1",
      DELHIVERY_API_TOKEN: "",
    },
    stdio: "ignore",
  });
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  throw new Error("The test server did not start.");
});

test.after(async () => {
  const exited = new Promise((resolve) => server.once("exit", resolve));
  server.kill();
  await exited;
  fs.rmSync(directory, { recursive: true, force: true });
});

test("takes product order requests before any payment method is set up", async () => {
  const before = (await call("GET", "/api/catalog")).body;
  assert.equal(before.onlinePaymentReady, false);
  assert.equal(before.shippingFeePaise, 9900);

  const request = await call("POST", "/api/manual-checkout", { customer, address, items: [{ productId: 1, quantity: 2 }] });
  assert.equal(request.status, 201);
  assert.equal(request.body.amountPaise, 2 * before.products[0].pricePaise + 9900);

  assert.equal((await call("POST", "/api/admin/login", { password: "test-password" })).status, 200);
  const approval = await call("POST", `/api/admin/orders/${request.body.orderId}/payment/approve`);
  assert.equal(approval.status, 200);
  const after = (await call("GET", "/api/catalog")).body;
  assert.equal(after.products[0].stock, before.products[0].stock - 2);
});

test("checks Razorpay keys before saving and never returns the secret", async () => {
  assert.equal((await call("PUT", "/api/admin/razorpay", { keyId: "nonsense", keySecret })).status, 400);
  assert.equal((await call("PUT", "/api/admin/razorpay", { keyId: "rzp_test_abcdef123", keySecret: "wrong" })).status, 400);
  assert.equal((await call("GET", "/api/catalog")).body.onlinePaymentReady, false);

  const saved = await call("PUT", "/api/admin/razorpay", { keyId: "rzp_test_abcdef123", keySecret });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.razorpay.testMode, true);
  assert.equal((await call("GET", "/api/catalog")).body.onlinePaymentReady, true);
  assert.ok(!JSON.stringify((await call("GET", "/api/admin/settings")).body).includes(keySecret));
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
  const book = (date, time) => call("POST", "/api/manual-checkout", {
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
  const book = (seats) => call("POST", "/api/manual-checkout", { customer, workshop: { workshopId, seats } });

  const first = await book(2);
  assert.equal(first.status, 201);
  assert.equal(first.body.amountPaise, 300000);
  assert.equal(await seatsLeft(), 1);
  assert.equal((await book(2)).status, 409);
  assert.equal((await call("POST", "/api/manual-checkout", { customer, workshop: { workshopId, seats: 1 }, booking: bookingIn(15) })).status, 400);

  assert.equal((await call("POST", `/api/admin/orders/${first.body.orderId}/payment/reject`)).status, 200);
  assert.equal(await seatsLeft(), 3);
  const { workshopBookings } = (await call("GET", "/api/admin/orders")).body;
  assert.equal(workshopBookings.find((item) => item.order_id === first.body.orderId).status, "rejected");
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
