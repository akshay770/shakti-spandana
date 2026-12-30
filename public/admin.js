const adminEscape = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
}[character]));

const adminCurrency = (paise, currency = "INR") => new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency,
  maximumFractionDigits: 2,
}).format(paise / 100);

let products = [];
let services = [];
let healers = [];
let orders = [];
let bookings = [];
let workshopBookings = [];
let workshops = [];
let settings = null;
const lowStockLimit = 3;
let adminToastTimer;
const imagePreviewState = new WeakMap();

async function adminFetch(url, options = {}) {
  const isFormData = options.body instanceof FormData;
  const response = await fetch(url, {
    ...options,
    headers: {
      ...(options.body && !isFormData ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {}),
    },
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "The request could not be completed.");
  return result;
}

function showAdminToast(message) {
  const toast = document.querySelector("#admin-toast");
  toast.textContent = message;
  toast.classList.add("is-visible");
  clearTimeout(adminToastTimer);
  adminToastTimer = setTimeout(() => toast.classList.remove("is-visible"), 3500);
}

function showDashboard() {
  document.querySelector("#login-panel").hidden = true;
  document.querySelector("#dashboard").hidden = false;
  loadProducts();
  loadServices();
  loadHealers();
  loadWorkshops();
  loadGallery();
  loadSettings();
  loadOrders();
}

const orderStatus = {
  pending: ["Not paid yet", "muted"],
  pending_review: ["Waiting for you", "action"],
  paid: ["Paid", "good"],
  paid_review: ["Paid, please check", "action"],
  rejected: ["Rejected", "muted"],
  expired: ["Expired", "muted"],
};
const bookingStatus = {
  pending: ["Not paid yet", "muted"],
  review: ["Waiting for you", "action"],
  confirmed: ["Confirmed", "good"],
  rejected: ["Rejected", "muted"],
  expired: ["Expired", "muted"],
};
const shippingStatus = {
  not_started: "Not sent yet",
  pending: "Ready to send",
  needs_setup: "Send it yourself (Delhivery is not connected)",
  needs_review: "Check stock before sending",
  created: "Shipment created in Delhivery",
  error: "Delhivery could not take this order",
};

function statusPill([label, tone]) {
  return `<span class="status-pill is-${tone}">${label}</span>`;
}

function formatDate(value, options) {
  const date = new Date(value.length === 16 ? `${value}:00+05:30` : value);
  return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", ...options }).format(date);
}

const formatDay = (value) => formatDate(value, { day: "numeric", month: "short", year: "numeric" });
const formatSession = (value) => formatDate(value, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const needsAction = (order) => order.status === "pending_review" || order.status === "paid_review";
// A package runs daily, so it is upcoming until its last day ends.
const isUpcoming = (booking) => ["confirmed", "review"].includes(booking.status)
  && new Date(`${booking.starts_at}:00+05:30`).getTime() + ((booking.days || 1) - 1) * 86400000 + booking.duration_minutes * 60000 > Date.now();
const sessionTimes = ["12:00", "14:00", "15:00", "16:00", "17:00"];
const packageTimes = ["07:00", "08:00", "09:00", "19:00", "20:00"];
const timeLabel = (time) => new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "UTC" })
  .format(new Date(`1970-01-01T${time}:00Z`));

function contactLinks(customer) {
  const digits = customer.phone.replace(/\D/g, "");
  const whatsapp = digits.length === 10 ? `91${digits}` : digits;
  return `
    <a href="tel:${adminEscape(customer.phone)}">Call</a>
    <a href="https://wa.me/${whatsapp}" target="_blank" rel="noopener noreferrer">WhatsApp</a>
    <a href="mailto:${adminEscape(customer.email)}">Email</a>
  `;
}

function approvalButtons(order) {
  if (order.payment_method !== "manual_unconfigured" || order.status !== "pending_review") return "";
  return `
    <button class="is-primary" type="button" data-approve-payment="${adminEscape(order.id)}">Payment received</button>
    <button type="button" data-reject-payment="${adminEscape(order.id)}">Reject</button>
  `;
}

function paymentLine(order) {
  if (order.payment_method === "manual_unconfigured") return "Contact the customer to collect payment";
  if (order.payment_id && order.payment_method === "razorpay") return `Razorpay payment ${adminEscape(order.payment_id)}`;
  return "";
}

function orderCard(order) {
  const address = order.address_json ? JSON.parse(order.address_json) : null;
  const items = (order.items || []).map((item) => `${adminEscape(item.name)} × ${item.quantity}`).join(", ");
  const booking = bookings.find((item) => item.order_id === order.id);
  const workshop = workshopBookings.find((item) => item.order_id === order.id);
  const paid = order.status === "paid" || order.status === "paid_review";
  const payment = paymentLine(order);
  return `
    <article class="admin-item">
      <div>
        <h3>${adminEscape(order.customer_name)} ${statusPill(orderStatus[order.status] || [adminEscape(order.status), "muted"])}${order.is_test ? ` ${statusPill(["Test purchase", "muted"])}` : ""}</h3>
        <p>${items || (booking ? `${adminEscape(booking.service_name)}, ${formatSession(booking.starts_at)}` : workshop ? `Workshop: ${adminEscape(workshop.workshop_title)}, ${workshop.seats} seat${workshop.seats > 1 ? "s" : ""}` : "Reiki session")}</p>
        <p><strong>${adminCurrency(order.amount_paise, order.currency)}</strong>${address ? ` (${order.shipping_fee_paise ? `includes ${adminCurrency(order.shipping_fee_paise)} shipping` : "no shipping fee added"})` : ""}</p>
        ${address ? `<p>${adminEscape(address.address)}, ${adminEscape(address.city)}, ${adminEscape(address.state)} ${adminEscape(address.pincode)}</p>` : ""}
        ${address && paid ? `<p>Delivery: ${adminEscape(shippingStatus[order.shipment_status] || order.shipment_status)}${order.shipment_tracking ? `, waybill <a href="https://www.delhivery.com/track-v2/package/${encodeURIComponent(order.shipment_tracking)}" target="_blank" rel="noopener">${adminEscape(order.shipment_tracking)}</a>` : ""}${order.shipment_error ? `. ${adminEscape(order.shipment_error)}` : ""}</p>` : ""}
        ${order.level_one_name && paid ? `<p>From the Level 1 page${order.ad_name ? `, ad: ${adminEscape(order.ad_name)}` : ""}. Contact the customer on ${adminEscape(order.phone)} to agree the session time.${order.guide_book_path ? ` <a href="${adminEscape(order.guide_book_path)}">Their guide book link</a>.` : ""}</p>` : ""}
        <small>${payment ? `${payment} · ` : ""}${formatDay(order.created_at)} · Order ${adminEscape(order.id.slice(0, 8))}</small>
      </div>
      <div class="admin-item-actions">
        ${approvalButtons(order)}
        ${address && paid && settings?.delhivery.configured && ["error", "pending", "not_started", "needs_setup"].includes(order.shipment_status) ? `<button type="button" data-ship="${adminEscape(order.id)}">Send with Delhivery</button>` : ""}
        ${contactLinks(order)}
      </div>
    </article>
  `;
}

function bookingCard(booking) {
  const order = orders.find((item) => item.id === booking.order_id);
  return `
    <article class="admin-item">
      <div>
        <h3>${formatSession(booking.starts_at)} ${statusPill(bookingStatus[booking.status] || [adminEscape(booking.status), "muted"])}</h3>
        <p><strong>${adminEscape(booking.customer_name)}</strong>, ${adminEscape(booking.phone)}</p>
        <p>${adminEscape(booking.service_name)}, ${booking.days > 1 ? `${booking.days}-day package, daily ${booking.duration_minutes} minutes` : `${booking.duration_minutes} minutes`} with ${adminEscape(booking.healer_name || "healer to be assigned")}</p>
        ${booking.addon_starts_at ? `<p>Add-on: ${adminEscape(booking.addon_service_name)}, from ${formatSession(booking.addon_starts_at)}, daily ${booking.addon_duration_minutes} minutes for ${booking.addon_days} days</p>` : ""}
        ${booking.status === "confirmed" ? `<small>${booking.email_status === "sent" ? "Confirmation email sent" : "Confirmation email not sent. Please message the customer."}</small>` : ""}
      </div>
      <div class="admin-item-actions">
        ${order ? approvalButtons(order) : ""}
        ${booking.status === "confirmed" && booking.email_status !== "sent" ? `<button type="button" data-email="${booking.id}">Send email</button>` : ""}
        ${contactLinks(booking)}
      </div>
    </article>
  `;
}

function renderOverview() {
  const month = new Date().toISOString().slice(0, 7);
  const paidThisMonth = orders.filter((order) => ["paid", "paid_review"].includes(order.status) && order.created_at.startsWith(month));
  const paidIn = (currency) => paidThisMonth.filter((order) => order.currency === currency).reduce((total, order) => total + order.amount_paise, 0);
  const waiting = orders.filter(needsAction);
  const upcoming = bookings.filter(isUpcoming).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const lowStock = products.filter((product) => product.active && product.stock <= lowStockLimit);
  const waitingOrders = waiting.filter((order) => order.address_json).length;
  for (const [id, count] of [["#orders-badge", waitingOrders], ["#bookings-badge", waiting.length - waitingOrders]]) {
    const badge = document.querySelector(id);
    badge.textContent = String(count);
    badge.hidden = !count;
  }

  document.querySelector("#overview-stats").innerHTML = [
    [waitingOrders || !waiting.length ? "orders" : "bookings", waiting.length, "Waiting for you"],
    ["bookings", upcoming.length, "Upcoming sessions"],
    ["products", lowStock.length, "Low or out of stock"],
    ["orders", [paidIn("INR") || !paidIn("USD") ? adminCurrency(paidIn("INR")) : "", paidIn("USD") ? adminCurrency(paidIn("USD"), "USD") : ""].filter(Boolean).join(" + "), "Paid orders this month"],
  ].map(([tab, value, label]) => `<button type="button" data-go="${tab}"><strong>${value}</strong><span>${label}</span></button>`).join("");
  document.querySelector("#overview-orders").innerHTML = waiting.slice(0, 5).map(orderCard).join("")
    || '<p class="admin-empty">Nothing is waiting. New orders and requests appear here.</p>';
  document.querySelector("#overview-bookings").innerHTML = upcoming.slice(0, 5).map(bookingCard).join("")
    || '<p class="admin-empty">No upcoming sessions.</p>';

  if (!settings) return;
  const steps = [
    [settings.razorpay.configured && !settings.razorpay.testMode && !settings.razorpay.rejected, settings.razorpay.rejected
      ? "Razorpay did not accept the keys on the server. Check RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET, then restart the site."
      : settings.razorpay.testMode
        ? "Razorpay is in test mode, so payments are not real. Set the live keys on the server to receive real payments."
        : "Set the Razorpay keys on the server so customers can pay online. Until then, customers cannot pay."],
  ].filter(([done]) => !done);
  document.querySelector("#overview-setup").innerHTML = steps.length ? `
    <h2 class="subsection-title">Finish setting up</h2>
    <div class="setup-steps">${steps.map(([, text]) => `<p>${text}</p>`).join("")}<button class="button button-primary" type="button" data-go="settings">Open settings</button></div>
  ` : "";
}

function showTab(name) {
  document.querySelectorAll(".admin-tabs button").forEach((tab) => tab.classList.toggle("is-active", tab.dataset.tab === name));
  document.querySelectorAll(".admin-panel").forEach((panel) => {
    panel.hidden = panel.id !== `${name}-panel`;
  });
  if (["overview", "orders", "bookings"].includes(name)) loadOrders();
}

function renderProductList() {
  const search = document.querySelector("#product-search").value.trim().toLowerCase();
  const show = document.querySelector("#product-show").value;
  const visible = products.filter((product) => product.name.toLowerCase().includes(search) && ({
    visible: product.active,
    low: product.active && product.stock <= lowStockLimit,
    hidden: !product.active,
    all: true,
  }[show]));
  document.querySelector("#product-list").innerHTML = visible.map((product) => `
    <article class="admin-item">
      <div class="admin-item-content">
        ${product.image_path ? `<img class="admin-item-image" src="${adminEscape(product.image_path)}" alt="" loading="lazy">` : ""}
        <div>
          <h3>${adminEscape(product.name)}${product.active ? "" : ` ${statusPill(["Hidden", "muted"])}`}${product.active && product.stock <= lowStockLimit ? ` ${statusPill([product.stock ? "Low stock" : "Out of stock", "action"])}` : ""}</h3>
          <p>${adminCurrency(product.price_paise)}</p>
        </div>
      </div>
      <div class="admin-item-actions">
        <label class="stock-field">Stock <input type="number" min="0" max="10000" step="1" value="${product.stock}" data-stock="${product.id}"></label>
        <button type="button" data-edit-product="${product.id}">Edit</button>
        <button type="button" data-toggle-product="${product.id}">${product.active ? "Hide" : "Show in shop"}</button>
        <button class="is-danger" type="button" data-delete="products" data-id="${product.id}">Delete</button>
      </div>
    </article>
  `).join("") || `<p class="admin-empty">${products.length ? "No products match." : "No products yet. Add one to start building your shop."}</p>`;
}

async function loadProducts() {
  try {
    products = (await adminFetch("/api/admin/products")).products;
    renderProductList();
    renderOverview();
  } catch (error) {
    document.querySelector("#product-list").innerHTML = `<p class="admin-empty">${adminEscape(error.message)}</p>`;
  }
}

async function quickSaveProduct(id, changes, message) {
  try {
    // Start from the latest copy so a sale made meanwhile is not overwritten.
    products = (await adminFetch("/api/admin/products")).products;
    const product = { ...products.find((item) => item.id === id), ...changes };
    await adminFetch(`/api/admin/products/${id}`, {
      method: "PUT",
      body: JSON.stringify({
        name: product.name,
        category: product.category,
        description: product.description,
        price: product.price_paise / 100,
        stock: product.stock,
        weightGrams: product.weight_grams,
        size: product.size,
        active: Boolean(product.active),
      }),
    });
    showAdminToast(message);
  } catch (error) {
    showAdminToast(error.message);
  }
  await loadProducts();
}

async function loadServices() {
  try {
    const result = await adminFetch("/api/admin/services");
    services = result.services;
    document.querySelector("#service-list").innerHTML = services.length
      ? services.map((service) => `
        <article class="admin-item">
          <div class="admin-item-content">
            ${service.image_path ? `<img class="admin-item-image" src="${adminEscape(service.image_path)}" alt="">` : ""}
            <div>
              <h3>${adminEscape(service.name)}</h3>
              <p>${adminEscape(service.description)}</p>
              <small>${service.days > 1 ? `${service.days}-day package, daily ` : ""}${service.duration_minutes} minutes · ${adminCurrency(service.price_paise)} · ${service.active ? "Visible" : "Hidden"}</small>
            </div>
          </div>
          <div class="admin-item-actions">
            <button type="button" data-edit-service="${service.id}">Edit</button>
            ${service.active ? `<button type="button" data-archive-service="${service.id}">Hide</button>` : ""}
            <button class="is-danger" type="button" data-delete="services" data-id="${service.id}">Delete</button>
          </div>
        </article>
      `).join("")
      : '<p class="admin-empty">No sessions yet. Add a Reiki session to open booking.</p>';
  } catch (error) {
    document.querySelector("#service-list").innerHTML = `<p class="admin-empty">${adminEscape(error.message)}</p>`;
  }
}

async function loadHealers() {
  try {
    const result = await adminFetch("/api/admin/healers");
    healers = result.healers;
    document.querySelector("#healer-list").innerHTML = healers.length
      ? healers.map((healer) => `
        <article class="admin-item">
          <div class="admin-item-content">
            ${healer.image_path ? `<img class="admin-item-image" src="${adminEscape(healer.image_path)}" alt="">` : ""}
            <div>
              <h3>${adminEscape(healer.name)}</h3>
              <p>${adminEscape(healer.title || healer.bio)}</p>
              <small>${healer.active ? "Visible to customers" : "Hidden"}</small>
            </div>
          </div>
          <div class="admin-item-actions">
            <button type="button" data-edit-healer="${healer.id}">Edit</button>
            ${healer.active ? `<button type="button" data-archive-healer="${healer.id}">Hide</button>` : ""}
            <button class="is-danger" type="button" data-delete="healers" data-id="${healer.id}">Delete</button>
          </div>
        </article>
      `).join("")
      : '<p class="admin-empty">No healers yet. Add one to make healer selection available.</p>';
  } catch (error) {
    document.querySelector("#healer-list").innerHTML = `<p class="admin-empty">${adminEscape(error.message)}</p>`;
  }
}

async function loadSettings() {
  try {
    settings = await adminFetch("/api/admin/settings");
    renderRazorpayStatus();
    renderDelhiveryStatus();
    renderGuideBookStatus();
    renderMetaStatus();
    renderOrders();
    renderOverview();
  } catch (error) {
    showAdminToast(error.message);
  }
}

function renderRazorpayStatus() {
  const { razorpay } = settings;
  document.querySelector("#razorpay-status").innerHTML = !razorpay.configured
    ? `${statusPill(["Not connected", "action"])} Customers can choose a session or product but cannot pay until the keys are set.`
    : razorpay.rejected
      ? `${statusPill(["Keys rejected", "action"])} Razorpay did not accept key ${adminEscape(razorpay.keyId)}. Customers cannot pay until the keys are fixed.`
      : razorpay.testMode
      ? `${statusPill(["Test mode", "action"])} Key ${adminEscape(razorpay.keyId)}. Payments are not real.`
      : `${statusPill(["Connected", "good"])} Key ${adminEscape(razorpay.keyId)}. Customers can pay online.`;
}

function renderDelhiveryStatus() {
  const { delhivery } = settings;
  const form = document.querySelector("#delhivery-form");
  form.elements.pickupName.value = delhivery.pickupName || "Shakti Spandana";
  form.elements.token.value = "";
  form.elements.token.placeholder = delhivery.configured ? "Saved. Leave blank to keep it." : "";
  document.querySelector("#delhivery-status").innerHTML = !delhivery.configured
    ? `${statusPill(["Not connected", "action"])} You send orders yourself until this is connected.`
    : delhivery.mode === "test"
      ? `${statusPill(["Test mode", "action"])} This is a test token, so nothing is really picked up. Add your live token when you are ready.`
      : `${statusPill(["Connected", "good"])} Paid orders are sent to Delhivery automatically.`;
}

function renderMetaStatus() {
  const { pixelId, connected, lastSentAt, problem } = settings.meta;
  const last = lastSentAt ? ` Last purchase reported ${new Date(lastSentAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}.` : "";
  document.querySelector("#meta-status").innerHTML = !connected
    ? `${statusPill(["Not connected", "action"])} Level 1 purchases reach Meta only from the buyer's browser${pixelId ? `, with Pixel ${adminEscape(pixelId)}` : ""}.`
    : problem
      ? `${statusPill(["Not working", "action"])} The last report failed: ${adminEscape(problem)} It is tried again every few minutes.${last}`
      : `${statusPill(["Connected", "good"])} Paid Level 1 purchases are reported to Pixel ${adminEscape(pixelId)}, without names, emails or phone numbers.${last}`;
}

function renderGuideBookStatus() {
  const { guideBook } = settings;
  document.querySelector("#guide-book-status").innerHTML = guideBook.ready
    ? `${statusPill(["On sale", "good"])} Saved ${new Date(guideBook.updatedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}, ${(guideBook.size / 1048576).toFixed(1)} MB. The Level 1 page offers it for ₹299.`
    : `${statusPill(["Not on sale", "action"])} The Level 1 page shows the guide book checkbox once you save the PDF here.`;
}

function setFormMessage(form, message) {
  form.querySelector(".admin-message").textContent = message;
}

function fillForm(form, values, fields) {
  for (const field of fields) {
    const input = form.elements.namedItem(field);
    if (!input) continue;
    if (input.type === "checkbox") input.checked = Boolean(values[field]);
    else input.value = values[field] ?? "";
  }
}

function setImagePreview(form, imagePath) {
  const preview = form.querySelector(".image-preview");
  const image = preview.querySelector("img");
  const label = preview.querySelector(".image-preview-label");
  const removeLabel = preview.querySelector(".remove-image-label");
  const removeInput = form.elements.namedItem("removeImage");
  const state = imagePreviewState.get(form) || { imagePath: "", objectUrl: null };
  if (state.objectUrl) URL.revokeObjectURL(state.objectUrl);
  state.objectUrl = null;
  state.imagePath = imagePath || "";
  imagePreviewState.set(form, state);
  form.elements.namedItem("image").value = "";
  removeInput.checked = false;
  removeLabel.hidden = !state.imagePath;
  label.textContent = state.imagePath ? "Current image" : "";
  image.src = state.imagePath;
  preview.hidden = !state.imagePath;
}

function updateSelectedImagePreview(form) {
  const file = form.elements.namedItem("image").files[0];
  if (!file) {
    setImagePreview(form, imagePreviewState.get(form)?.imagePath);
    return;
  }
  const preview = form.querySelector(".image-preview");
  const image = preview.querySelector("img");
  const label = preview.querySelector(".image-preview-label");
  const removeLabel = preview.querySelector(".remove-image-label");
  const removeInput = form.elements.namedItem("removeImage");
  const state = imagePreviewState.get(form) || { imagePath: "", objectUrl: null };
  if (state.objectUrl) URL.revokeObjectURL(state.objectUrl);
  state.objectUrl = URL.createObjectURL(file);
  imagePreviewState.set(form, state);
  image.src = state.objectUrl;
  label.textContent = "New image preview";
  removeLabel.hidden = true;
  removeInput.checked = false;
  preview.hidden = false;
}

function openProductForm(product) {
  const form = document.querySelector("#product-form");
  form.reset();
  form.hidden = false;
  setFormMessage(form, "");
  document.querySelector("#product-form-title").textContent = product ? "Edit product" : "Add a product";
  fillForm(form, product ? {
    id: product.id,
    name: product.name,
    category: product.category,
    price: product.price_paise / 100,
    stock: product.stock,
    weightGrams: product.weight_grams,
    size: product.size,
    description: product.description,
    active: product.active,
  } : { active: true, category: "crystals" }, ["id", "name", "category", "price", "stock", "weightGrams", "size", "description", "active"]);
  setImagePreview(form, product && product.image_path);
  form.scrollIntoView({ behavior: "smooth", block: "center" });
}

function openServiceForm(service) {
  const form = document.querySelector("#service-form");
  form.reset();
  form.hidden = false;
  setFormMessage(form, "");
  document.querySelector("#service-form-title").textContent = service ? "Edit a Reiki session" : "Add a Reiki session";
  // Only packages (more than one day) can be an add-on, and a session cannot offer itself.
  form.elements.addonServiceId.innerHTML = '<option value="">None</option>' + services
    .filter((item) => item.days > 1 && item.id !== service?.id)
    .map((item) => `<option value="${item.id}">${adminEscape(item.name)} (${adminCurrency(item.price_paise)})</option>`)
    .join("");
  fillForm(form, service ? {
    id: service.id,
    name: service.name,
    price: service.price_paise / 100,
    durationMinutes: service.duration_minutes,
    days: service.days,
    addonServiceId: service.addon_service_id || "",
    description: service.description,
    active: service.active,
  } : { active: true, days: 1 }, ["id", "name", "price", "durationMinutes", "days", "addonServiceId", "description", "active"]);
  setImagePreview(form, service && service.image_path);
  form.scrollIntoView({ behavior: "smooth", block: "center" });
}

function openHealerForm(healer) {
  const form = document.querySelector("#healer-form");
  form.reset();
  form.hidden = false;
  setFormMessage(form, "");
  document.querySelector("#healer-form-title").textContent = healer ? "Edit a healer" : "Add a healer";
  fillForm(form, healer ? {
    id: healer.id,
    name: healer.name,
    title: healer.title,
    bio: healer.bio,
    active: healer.active,
  } : { active: true }, ["id", "name", "title", "bio", "active"]);
  const offered = healer && healer.service_ids ? healer.service_ids.split(",").map(Number) : null;
  document.querySelector("#healer-session-choices").innerHTML = services.map((service) => `
    <label class="checkbox-label"><input name="serviceIds" type="checkbox" value="${service.id}" ${!offered || offered.includes(service.id) ? "checked" : ""}> ${adminEscape(service.name)}</label>
  `).join("") || '<p class="admin-empty">Add a Reiki session first.</p>';
  const available = healer && healer.slot_times ? healer.slot_times.split(",") : null;
  const timeBoxes = (times) => times.map((time) => `
    <label class="checkbox-label"><input name="slotTimes" type="checkbox" value="${time}" ${!available || available.includes(time) ? "checked" : ""}> ${timeLabel(time)}</label>
  `).join("");
  document.querySelector("#healer-time-choices").innerHTML = `
    <div><strong>Single sessions</strong>${timeBoxes(sessionTimes)}</div>
    <div><strong>Packages (every day)</strong>${timeBoxes(packageTimes)}</div>
  `;
  setImagePreview(form, healer && healer.image_path);
  form.scrollIntoView({ behavior: "smooth", block: "center" });
}

async function submitCatalogForm(event, kind) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  data.set("active", String(form.elements.namedItem("active").checked));
  const id = data.get("id");
  data.delete("id");
  try {
    await adminFetch(`/api/admin/${kind}${id ? `/${encodeURIComponent(id)}` : ""}`, {
      method: id ? "PUT" : "POST",
      body: data,
    });
    form.hidden = true;
    showAdminToast({ products: "Product saved.", healers: "Healer saved.", workshops: "Workshop saved." }[kind] || "Reiki session saved.");
    if (kind === "products") await loadProducts();
    else if (kind === "healers") await loadHealers();
    else if (kind === "workshops") await loadWorkshops();
    else await loadServices();
  } catch (error) {
    setFormMessage(form, error.message);
  }
}

async function deleteRecord(kind, id) {
  const [label, list, reload] = {
    products: ["product", products, loadProducts],
    services: ["session", services, loadServices],
    healers: ["healer", healers, loadHealers],
    workshops: ["workshop", workshops, loadWorkshops],
  }[kind];
  const record = { ...list.find((item) => item.id === id) };
  record.name = record.name || record.title;
  const idField = { services: "service_id", healers: "healer_id" }[kind];
  const upcoming = idField ? bookings.filter((booking) => isUpcoming(booking) && booking[idField] === id).length : 0;
  const warning = upcoming
    ? `\n\n${upcoming} upcoming booking${upcoming > 1 ? "s" : ""} will stay in Bookings. Contact ${upcoming > 1 ? "those customers" : "that customer"} if anything changes.`
    : "";
  if (!window.confirm(`Delete ${label} "${record.name}"? This cannot be undone. Past orders are kept.${warning}\n\nTo remove it only for now, use Hide instead.`)) return;
  try {
    await adminFetch(`/api/admin/${kind}/${id}/delete`, { method: "POST" });
    // An open edit form may belong to the record that was just deleted.
    document.querySelector(`#${label === "session" ? "service" : label}-form`).hidden = true;
    showAdminToast(`"${record.name}" deleted.`);
  } catch (error) {
    showAdminToast(error.message);
  }
  await reload();
}

async function archiveRecord(kind, id) {
  const label = { healers: "healer", workshops: "workshop" }[kind] || "session";
  if (!window.confirm(`Hide this ${label} from customers? You can show it again from Edit.`)) return;
  try {
    await adminFetch(`/api/admin/${kind}/${id}`, { method: "DELETE" });
    showAdminToast("Hidden from customers.");
    if (kind === "healers") await loadHealers();
    else if (kind === "workshops") await loadWorkshops();
    else await loadServices();
  } catch (error) {
    showAdminToast(error.message);
  }
}

function renderOrders() {
  const search = document.querySelector("#order-search").value.trim().toLowerCase();
  const show = document.querySelector("#order-show").value;
  document.querySelector("#order-list").innerHTML = orders
    .filter((order) => order.address_json || order.level_one_name)
    .filter((order) => `${order.customer_name} ${order.phone} ${order.email} ${order.id}`.toLowerCase().includes(search))
    .filter((order) => ({
      open: !["pending", "expired"].includes(order.status),
      action: needsAction(order),
      paid: order.status === "paid" || order.status === "paid_review",
      all: true,
    }[show]))
    .map(orderCard).join("") || '<p class="admin-empty">No orders to show.</p>';
}

function renderBookings() {
  const show = document.querySelector("#booking-show").value;
  const list = bookings.filter((booking) => ({
    upcoming: isUpcoming(booking),
    past: !isUpcoming(booking) && booking.status === "confirmed",
    all: true,
  }[show])).sort((a, b) => (show === "upcoming" ? 1 : -1) * a.starts_at.localeCompare(b.starts_at));
  document.querySelector("#booking-list").innerHTML = list.map(bookingCard).join("")
    || '<p class="admin-empty">No bookings to show.</p>';
}

const workshopSeatStatus = { confirmed: "Confirmed", review: "Waiting for you", pending: "Not paid yet", rejected: "Rejected", expired: "Expired" };

function renderWorkshops() {
  document.querySelector("#workshop-list").innerHTML = workshops.map((workshop) => {
    const attendees = workshopBookings.filter((item) => item.workshop_id === workshop.id && ["confirmed", "review"].includes(item.status));
    return `
      <article class="admin-item">
        <div class="admin-item-content">
          ${workshop.image_path ? `<img class="admin-item-image" src="${adminEscape(workshop.image_path)}" alt="">` : ""}
          <div>
            <h3>${adminEscape(workshop.title)}${workshop.active ? "" : ` ${statusPill(["Hidden", "muted"])}`}</h3>
            <p>${formatSession(workshop.starts_at)} · ${adminEscape(workshop.venue)}</p>
            <small>${adminCurrency(workshop.price_paise)} per seat · ${workshop.seats_taken} of ${workshop.seats} seats taken</small>
            ${attendees.length ? `<ul class="attendees">${attendees.map((item) => `<li><strong>${adminEscape(item.customer_name)}</strong>, ${adminEscape(item.phone)} · ${item.seats} seat${item.seats > 1 ? "s" : ""} · ${workshopSeatStatus[item.status]}</li>`).join("")}</ul>` : ""}
          </div>
        </div>
        <div class="admin-item-actions">
          <button type="button" data-edit-workshop="${workshop.id}">Edit</button>
          ${workshop.active ? `<button type="button" data-archive-workshop="${workshop.id}">Hide</button>` : ""}
          <button class="is-danger" type="button" data-delete="workshops" data-id="${workshop.id}">Delete</button>
        </div>
      </article>
    `;
  }).join("") || '<p class="admin-empty">No workshops yet. Add one to show it on the website.</p>';
}

async function loadWorkshops() {
  try {
    workshops = (await adminFetch("/api/admin/workshops")).workshops;
    renderWorkshops();
  } catch (error) {
    document.querySelector("#workshop-list").innerHTML = `<p class="admin-empty">${adminEscape(error.message)}</p>`;
  }
}

function openWorkshopForm(workshop) {
  const form = document.querySelector("#workshop-form");
  form.reset();
  form.hidden = false;
  setFormMessage(form, "");
  document.querySelector("#workshop-form-title").textContent = workshop ? "Edit workshop" : "Add a workshop";
  fillForm(form, workshop ? {
    id: workshop.id,
    title: workshop.title,
    date: workshop.starts_at.slice(0, 10),
    time: workshop.starts_at.slice(11),
    venue: workshop.venue,
    price: workshop.price_paise / 100,
    seats: workshop.seats,
    description: workshop.description,
    active: workshop.active,
  } : { active: true }, ["id", "title", "date", "time", "venue", "price", "seats", "description", "active"]);
  setImagePreview(form, workshop && workshop.image_path);
  form.scrollIntoView({ behavior: "smooth", block: "center" });
}

async function loadGallery() {
  try {
    const { photos } = await adminFetch("/api/admin/gallery");
    document.querySelector("#gallery-list").innerHTML = photos.map((photo) => `
      <figure>
        <img src="${adminEscape(photo.image_path)}" alt="" loading="lazy">
        <figcaption><span>${adminEscape(photo.caption)}</span><button class="is-danger" type="button" data-delete-photo="${photo.id}">Delete</button></figcaption>
      </figure>
    `).join("") || '<p class="admin-empty">No photos yet.</p>';
  } catch (error) {
    document.querySelector("#gallery-list").innerHTML = `<p class="admin-empty">${adminEscape(error.message)}</p>`;
  }
}

async function loadOrders() {
  try {
    const result = await adminFetch("/api/admin/orders");
    orders = result.orders;
    bookings = result.bookings;
    workshopBookings = result.workshopBookings || [];
    renderWorkshops();
    renderOverview();
    renderOrders();
    renderBookings();
  } catch (error) {
    document.querySelector("#order-list").innerHTML = `<p class="admin-empty">${adminEscape(error.message)}</p>`;
  }
}

document.querySelector("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  setFormMessage(form, "");
  try {
    await adminFetch("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({ password: new FormData(form).get("password") }),
    });
    showDashboard();
  } catch (error) {
    setFormMessage(form, error.message);
  }
});

document.querySelector("#logout-button").addEventListener("click", async () => {
  try {
    await adminFetch("/api/admin/logout", { method: "POST" });
    document.querySelector("#dashboard").hidden = true;
    document.querySelector("#login-panel").hidden = false;
  } catch (error) {
    showAdminToast(error.message);
  }
});

document.querySelector(".admin-tabs").addEventListener("click", (event) => {
  const button = event.target.closest("[data-tab]");
  if (button) showTab(button.dataset.tab);
});

document.querySelector("#overview-panel").addEventListener("click", (event) => {
  const button = event.target.closest("[data-go]");
  if (button) showTab(button.dataset.go);
});

document.querySelectorAll("[data-new]").forEach((button) => {
  button.addEventListener("click", () => {
    if (button.dataset.new === "product") openProductForm();
    else if (button.dataset.new === "healer") openHealerForm();
    else if (button.dataset.new === "workshop") openWorkshopForm();
    else openServiceForm();
  });
});

document.querySelectorAll("[data-cancel]").forEach((button) => {
  button.addEventListener("click", () => {
    const form = document.querySelector(`#${button.dataset.cancel}-form`);
    form.hidden = true;
    form.reset();
    setImagePreview(form, "");
  });
});

document.querySelector("#product-list").addEventListener("click", (event) => {
  const edit = event.target.closest("[data-edit-product]");
  const toggle = event.target.closest("[data-toggle-product]");
  if (edit) openProductForm(products.find((item) => item.id === Number(edit.dataset.editProduct)));
  if (toggle) {
    const product = products.find((item) => item.id === Number(toggle.dataset.toggleProduct));
    quickSaveProduct(product.id, { active: !product.active }, product.active ? "Hidden from the shop." : "Now showing in the shop.");
  }
});

document.querySelector(".admin-main").addEventListener("click", (event) => {
  const button = event.target.closest("[data-delete]");
  if (button) deleteRecord(button.dataset.delete, Number(button.dataset.id));
});

document.querySelector("#product-list").addEventListener("change", (event) => {
  const input = event.target.closest("[data-stock]");
  if (!input) return;
  if (!input.value || !input.checkValidity()) {
    showAdminToast("Enter a stock number between 0 and 10000.");
    return;
  }
  quickSaveProduct(Number(input.dataset.stock), { stock: Number(input.value) }, "Stock saved.");
});

document.querySelector("#product-search").addEventListener("input", renderProductList);
document.querySelector("#product-show").addEventListener("change", renderProductList);
document.querySelector("#order-search").addEventListener("input", renderOrders);
document.querySelector("#order-show").addEventListener("change", renderOrders);
document.querySelector("#booking-show").addEventListener("change", renderBookings);

document.querySelector("#service-list").addEventListener("click", (event) => {
  const edit = event.target.closest("[data-edit-service]");
  const archive = event.target.closest("[data-archive-service]");
  if (edit) openServiceForm(services.find((item) => item.id === Number(edit.dataset.editService)));
  if (archive) archiveRecord("services", Number(archive.dataset.archiveService));
});

document.querySelector("#healer-list").addEventListener("click", (event) => {
  const edit = event.target.closest("[data-edit-healer]");
  const archive = event.target.closest("[data-archive-healer]");
  if (edit) openHealerForm(healers.find((item) => item.id === Number(edit.dataset.editHealer)));
  if (archive) archiveRecord("healers", Number(archive.dataset.archiveHealer));
});

document.querySelector("#product-form").addEventListener("submit", (event) => submitCatalogForm(event, "products"));
document.querySelector("#service-form").addEventListener("submit", (event) => submitCatalogForm(event, "services"));
document.querySelector("#healer-form").addEventListener("submit", (event) => submitCatalogForm(event, "healers"));
document.querySelector("#workshop-form").addEventListener("submit", (event) => submitCatalogForm(event, "workshops"));

document.querySelector("#workshop-list").addEventListener("click", (event) => {
  const edit = event.target.closest("[data-edit-workshop]");
  const archive = event.target.closest("[data-archive-workshop]");
  if (edit) openWorkshopForm(workshops.find((item) => item.id === Number(edit.dataset.editWorkshop)));
  if (archive) archiveRecord("workshops", Number(archive.dataset.archiveWorkshop));
});

document.querySelector("#gallery-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector("button[type=submit]");
  button.disabled = true;
  setFormMessage(form, "Uploading…");
  try {
    await adminFetch("/api/admin/gallery", { method: "POST", body: new FormData(form) });
    form.reset();
    setFormMessage(form, "");
    showAdminToast("Photo added.");
    await loadGallery();
  } catch (error) {
    setFormMessage(form, error.message);
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#gallery-list").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-delete-photo]");
  if (!button || !window.confirm("Delete this photo from the gallery?")) return;
  try {
    await adminFetch(`/api/admin/gallery/${button.dataset.deletePhoto}`, { method: "DELETE" });
    showAdminToast("Photo deleted.");
  } catch (error) {
    showAdminToast(error.message);
  }
  await loadGallery();
});
document.querySelectorAll('.admin-form input[type="file"][name="image"]').forEach((input) => {
  input.addEventListener("change", () => updateSelectedImagePreview(input.form));
});
document.querySelectorAll('.admin-form input[name="removeImage"]').forEach((input) => {
  input.addEventListener("change", () => {
    const preview = input.form.querySelector(".image-preview");
    preview.querySelector(".image-preview-label").textContent = input.checked
      ? "This image will be removed when saved."
      : "Current image";
  });
});
document.querySelectorAll("[data-refresh]").forEach((button) => button.addEventListener("click", loadOrders));

document.querySelector("#delhivery-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector("button[type=submit]");
  setFormMessage(form, "Checking with Delhivery…");
  button.disabled = true;
  try {
    const result = await adminFetch("/api/admin/delhivery", {
      method: "PUT",
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
    });
    settings.delhivery = result.delhivery;
    renderDelhiveryStatus();
    renderOverview();
    renderOrders();
    setFormMessage(form, "");
    showAdminToast("Delhivery is connected.");
  } catch (error) {
    setFormMessage(form, error.message);
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#meta-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector("button[type=submit]");
  setFormMessage(form, "Checking with Meta…");
  button.disabled = true;
  try {
    const result = await adminFetch("/api/admin/meta", { method: "PUT", body: JSON.stringify({ token: form.elements.token.value.trim() }) });
    settings.meta = result.meta;
    renderMetaStatus();
    form.reset();
    setFormMessage(form, "");
    showAdminToast("Meta is connected.");
  } catch (error) {
    setFormMessage(form, error.message);
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#test-purchase-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    const { url, minutes } = await adminFetch("/api/admin/test-purchase", { method: "POST" });
    const until = new Date(Date.now() + minutes * 60000).toLocaleTimeString("en-IN", { timeStyle: "short" });
    document.querySelector("#test-purchase-link").innerHTML = `<a href="${adminEscape(url)}" target="_blank" rel="noopener">Open the ₹1 test page</a> (works until ${until})`;
    setFormMessage(form, "");
  } catch (error) {
    setFormMessage(form, error.message);
  }
});

document.querySelector("#guide-book-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector("button[type=submit]");
  setFormMessage(form, "Uploading…");
  button.disabled = true;
  try {
    const result = await adminFetch("/api/admin/guide-book", { method: "PUT", body: new FormData(form) });
    settings.guideBook = result.guideBook;
    renderGuideBookStatus();
    form.reset();
    setFormMessage(form, "");
    showAdminToast("The guide book is saved.");
  } catch (error) {
    setFormMessage(form, error.message);
  } finally {
    button.disabled = false;
  }
});

async function handleOrderAction(event) {
  const button = event.target.closest("[data-ship], [data-approve-payment], [data-reject-payment], [data-email]");
  if (!button) return;
  const { ship, approvePayment, rejectPayment, email } = button.dataset;
  if (approvePayment && !window.confirm("Have you checked that the money is in your account? This confirms the order for the customer.")) return;
  if (rejectPayment && !window.confirm("Reject this? The stock or session time is released for others.")) return;
  button.disabled = true;
  try {
    if (approvePayment) {
      await adminFetch(`/api/admin/orders/${encodeURIComponent(approvePayment)}/payment/approve`, { method: "POST" });
      showAdminToast("Payment recorded and confirmed.");
    } else if (rejectPayment) {
      await adminFetch(`/api/admin/orders/${encodeURIComponent(rejectPayment)}/payment/reject`, { method: "POST" });
      showAdminToast("Rejected. Stock and time slot released.");
    } else if (ship) {
      const result = await adminFetch(`/api/admin/orders/${encodeURIComponent(ship)}/ship`, { method: "POST" });
      showAdminToast(shippingStatus[result.status] || result.message);
    } else {
      const result = await adminFetch(`/api/admin/bookings/${encodeURIComponent(email)}/email`, { method: "POST" });
      showAdminToast(result.message);
    }
    await Promise.all([loadOrders(), loadProducts()]);
  } catch (error) {
    showAdminToast(error.message);
    button.disabled = false;
  }
}
["#overview-panel", "#order-list", "#booking-list"].forEach((selector) => {
  document.querySelector(selector).addEventListener("click", handleOrderAction);
});

adminFetch("/api/admin/me")
  .then((result) => {
    if (result.authenticated) showDashboard();
    else {
      document.querySelector("#login-panel").hidden = false;
      document.querySelector("#dashboard").hidden = true;
    }
  })
  .catch(() => {
    document.querySelector("#login-panel").hidden = false;
    document.querySelector("#dashboard").hidden = true;
  });
