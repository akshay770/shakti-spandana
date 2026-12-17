const adminEscape = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
}[character]));

const adminCurrency = (paise) => new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
}).format(paise / 100);

let products = [];
let services = [];
let healers = [];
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
  loadSettings();
}

async function loadProducts() {
  try {
    const result = await adminFetch("/api/admin/products");
    products = result.products;
    document.querySelector("#product-list").innerHTML = products.length
      ? products.map((product) => `
        <article class="admin-item">
          <div class="admin-item-content">
            ${product.image_path ? `<img class="admin-item-image" src="${adminEscape(product.image_path)}" alt="">` : ""}
            <div>
              <h3>${adminEscape(product.name)}</h3>
              <p>${adminEscape(product.description)}</p>
              <small>${adminEscape(product.category)} · ${adminCurrency(product.price_paise)} · ${product.stock} in stock · ${product.active ? "Visible" : "Archived"}</small>
            </div>
          </div>
          <div class="admin-item-actions">
            <button type="button" data-edit-product="${product.id}">Edit</button>
            ${product.active ? `<button type="button" data-archive-product="${product.id}">Archive</button>` : ""}
          </div>
        </article>
      `).join("")
      : '<p class="admin-empty">No products yet. Add one to start building your shop.</p>';
  } catch (error) {
    document.querySelector("#product-list").innerHTML = `<p class="admin-empty">${adminEscape(error.message)}</p>`;
  }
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
              <small>${service.duration_minutes} minutes · ${adminCurrency(service.price_paise)} · ${service.active ? "Visible" : "Archived"}</small>
            </div>
          </div>
          <div class="admin-item-actions">
            <button type="button" data-edit-service="${service.id}">Edit</button>
            ${service.active ? `<button type="button" data-archive-service="${service.id}">Archive</button>` : ""}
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
              <small>${healer.active ? "Visible to customers" : "Archived"}</small>
            </div>
          </div>
          <div class="admin-item-actions">
            <button type="button" data-edit-healer="${healer.id}">Edit</button>
            ${healer.active ? `<button type="button" data-archive-healer="${healer.id}">Archive</button>` : ""}
          </div>
        </article>
      `).join("")
      : '<p class="admin-empty">No healers yet. Add one to make healer selection available.</p>';
  } catch (error) {
    document.querySelector("#healer-list").innerHTML = `<p class="admin-empty">${adminEscape(error.message)}</p>`;
  }
}

async function loadSettings() {
  const form = document.querySelector("#settings-form");
  try {
    const result = await adminFetch("/api/admin/settings");
    form.elements.namedItem("shippingFee").value = result.shippingFeePaise === null
      ? ""
      : String(result.shippingFeePaise / 100);
    form.elements.namedItem("upiId").value = result.upiId;
    form.elements.namedItem("upiInstructions").value = result.upiInstructions;
    setImagePreview(form, result.upiQrPath);
    setFormMessage(
      form,
      result.shippingFeePaise === null ? "Shipping fee is not configured." : "",
    );
  } catch (error) {
    setFormMessage(form, error.message);
  }
}

async function loadPayments() {
  const configuration = document.querySelector("#payment-configuration");
  const paymentList = document.querySelector("#payment-list");
  configuration.innerHTML = '<p class="admin-empty">Checking payment configuration…</p>';
  paymentList.innerHTML = '<p class="admin-empty">Loading payment activity…</p>';
  try {
    const result = await adminFetch("/api/admin/payments");
    configuration.innerHTML = `
      <article class="payment-status-card">
        <span>Manual UPI payments</span>
        <strong class="${result.manualPaymentReady ? "is-ready" : "is-pending"}">${result.manualPaymentReady ? "UPI ID configured" : "Add a UPI ID in Store settings"}</strong>
      </article>
    `;
    paymentList.innerHTML = result.payments.length
      ? result.payments.map((payment) => `
        <article class="admin-item">
          <div>
            <h3>Order ${adminEscape(payment.id.slice(0, 8))} · ${adminCurrency(payment.amount_paise)}</h3>
            <p>${adminEscape(payment.customer_name)} · ${adminEscape(payment.status)}</p>
            <small>${payment.payment_method === "manual_upi" && payment.payment_reference
              ? `UPI reference ${adminEscape(payment.payment_reference)}`
              : payment.payment_method === "manual_unconfigured"
                ? "Booking request — verify offline payment before confirming"
                : payment.payment_id ? `Payment ID ${adminEscape(payment.payment_id)}` : "Payment not verified"} · ${adminEscape(payment.created_at)}</small>
          </div>
          ${["manual_upi", "manual_unconfigured"].includes(payment.payment_method) && payment.status === "pending_review"
            ? `<div class="admin-item-actions"><button type="button" data-approve-payment="${adminEscape(payment.id)}">${payment.payment_method === "manual_unconfigured" ? "Confirm after offline verification" : "Approve"}</button><button type="button" data-reject-payment="${adminEscape(payment.id)}">Reject</button></div>`
            : ""}
        </article>
      `).join("")
      : '<p class="admin-empty">No payment activity yet.</p>';
  } catch (error) {
    configuration.innerHTML = `<p class="admin-empty">${adminEscape(error.message)}</p>`;
    paymentList.innerHTML = "";
  }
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
    description: product.description,
    active: product.active,
  } : { active: true, category: "crystals" }, ["id", "name", "category", "price", "stock", "weightGrams", "description", "active"]);
  setImagePreview(form, product && product.image_path);
  form.scrollIntoView({ behavior: "smooth", block: "center" });
}

function openServiceForm(service) {
  const form = document.querySelector("#service-form");
  form.reset();
  form.hidden = false;
  setFormMessage(form, "");
  document.querySelector("#service-form-title").textContent = service ? "Edit a Reiki session" : "Add a Reiki session";
  fillForm(form, service ? {
    id: service.id,
    name: service.name,
    price: service.price_paise / 100,
    durationMinutes: service.duration_minutes,
    description: service.description,
    active: service.active,
  } : { active: true }, ["id", "name", "price", "durationMinutes", "description", "active"]);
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
    showAdminToast(kind === "products" ? "Product saved." : kind === "healers" ? "Healer saved." : "Reiki session saved.");
    if (kind === "products") await loadProducts();
    else if (kind === "healers") await loadHealers();
    else await loadServices();
  } catch (error) {
    setFormMessage(form, error.message);
  }
}

async function archiveRecord(kind, id) {
  const label = kind === "products" ? "product" : kind === "healers" ? "healer" : "session";
  if (!window.confirm(`Archive this ${label}?`)) return;
  try {
    await adminFetch(`/api/admin/${kind}/${id}`, { method: "DELETE" });
    showAdminToast("Archived and hidden from the storefront.");
    if (kind === "products") await loadProducts();
    else if (kind === "healers") await loadHealers();
    else await loadServices();
  } catch (error) {
    showAdminToast(error.message);
  }
}

async function loadOrders() {
  const orderList = document.querySelector("#order-list");
  const bookingList = document.querySelector("#booking-list");
  orderList.innerHTML = '<p class="admin-empty">Loading orders…</p>';
  try {
    const result = await adminFetch("/api/admin/orders");
    orderList.innerHTML = result.orders.length
      ? result.orders.map((order) => {
        const address = order.address_json ? JSON.parse(order.address_json) : null;
        const items = (order.items || []).map((item) => `${adminEscape(item.name)} × ${item.quantity}`).join(", ");
        const shipButton = order.address_json &&
          order.status !== "pending" &&
          order.status !== "expired" &&
          order.shipment_status !== "needs_review"
          ? `<button type="button" data-ship="${adminEscape(order.id)}">Retry shipping</button>`
          : "";
        return `
          <article class="admin-item">
            <div>
              <h3>Order ${adminEscape(order.id.slice(0, 8))} · ${adminCurrency(order.amount_paise)}</h3>
              <p>${adminEscape(order.customer_name)} · ${adminEscape(order.email)} · ${adminEscape(order.status)}</p>
              ${order.payment_reference ? `<small>UPI reference: ${adminEscape(order.payment_reference)}</small>` : ""}
              <small>${adminEscape(items || "Reiki session booking")} · Shipping: ${adminEscape(order.shipment_status)}</small>
              ${order.shipment_tracking ? `<span class="order-address">Delhivery waybill ${adminEscape(order.shipment_tracking)}</span>` : ""}
              ${order.shipment_error ? `<span class="order-address">Shipping note: ${adminEscape(order.shipment_error)}</span>` : ""}
              ${address ? `<span class="order-address">${adminEscape(address.address)}, ${adminEscape(address.city)}, ${adminEscape(address.state)} ${adminEscape(address.pincode)}</span>` : ""}
            </div>
            <div class="admin-item-actions">
              ${["manual_upi", "manual_unconfigured"].includes(order.payment_method) && order.status === "pending_review"
                ? `<button type="button" data-approve-payment="${adminEscape(order.id)}">${order.payment_method === "manual_unconfigured" ? "Confirm after offline verification" : "Approve payment"}</button><button type="button" data-reject-payment="${adminEscape(order.id)}">${order.payment_method === "manual_unconfigured" ? "Reject request" : "Reject payment"}</button>`
                : ""}
              ${shipButton}
            </div>
          </article>
        `;
      }).join("")
      : '<p class="admin-empty">No orders yet.</p>';
    bookingList.innerHTML = result.bookings.length
      ? result.bookings.map((booking) => `
        <article class="admin-item">
          <div><h3>${adminEscape(booking.service_name)}</h3><p>${adminEscape(booking.starts_at.replace("T", " "))} IST · ${booking.duration_minutes} minutes · ${adminEscape(booking.healer_name || "Healer to be assigned")}</p><small>${adminEscape(booking.status)} · Payment ${adminEscape(booking.payment_status)} · Email ${adminEscape(booking.email_status)} · Order ${adminEscape(booking.order_id.slice(0, 8))}</small><span class="order-address">${adminEscape(booking.customer_name)} · ${adminEscape(booking.email)} · ${adminEscape(booking.phone)}</span>${booking.email_error ? `<span class="order-address">Email error: ${adminEscape(booking.email_error)}</span>` : ""}</div>
          <div class="admin-item-actions">${booking.email_status !== "sent" && (booking.status === "confirmed" || booking.status === "review") ? `<button type="button" data-email="${booking.id}">Retry email</button>` : ""}</div>
        </article>
      `).join("")
      : '<p class="admin-empty">No Reiki bookings yet.</p>';
  } catch (error) {
    orderList.innerHTML = `<p class="admin-empty">${adminEscape(error.message)}</p>`;
    bookingList.innerHTML = "";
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
  if (!button) return;
  document.querySelectorAll(".admin-tabs button").forEach((tab) => tab.classList.toggle("is-active", tab === button));
  document.querySelectorAll(".admin-panel").forEach((panel) => {
    panel.hidden = panel.id !== `${button.dataset.tab}-panel`;
  });
  if (button.dataset.tab === "orders") loadOrders();
  if (button.dataset.tab === "payments") loadPayments();
  if (button.dataset.tab === "healers") loadHealers();
});

document.querySelectorAll("[data-new]").forEach((button) => {
  button.addEventListener("click", () => {
    if (button.dataset.new === "product") openProductForm();
    else if (button.dataset.new === "healer") openHealerForm();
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
  const archive = event.target.closest("[data-archive-product]");
  if (edit) openProductForm(products.find((item) => item.id === Number(edit.dataset.editProduct)));
  if (archive) archiveRecord("products", Number(archive.dataset.archiveProduct));
});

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
document.querySelectorAll('.admin-form input[type="file"]').forEach((input) => {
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
document.querySelector("#refresh-orders").addEventListener("click", loadOrders);
document.querySelector("#refresh-payments").addEventListener("click", loadPayments);

document.querySelector("#settings-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  setFormMessage(form, "");
  try {
    const result = await adminFetch("/api/admin/settings", {
      method: "PUT",
      body: new FormData(form),
    });
    showAdminToast("Store settings saved.");
    form.elements.namedItem("shippingFee").value = String(result.shippingFeePaise / 100);
    form.elements.namedItem("upiId").value = result.upiId;
    form.elements.namedItem("upiInstructions").value = result.upiInstructions;
    setImagePreview(form, result.upiQrPath);
    setFormMessage(form, result.upiId ? "Saved. Manual UPI checkout is enabled." : "Saved. Add a UPI ID to enable checkout.");
  } catch (error) {
    setFormMessage(form, error.message);
  }
});

document.querySelector("#order-list").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-ship], [data-approve-payment], [data-reject-payment]");
  if (!button) return;
  const approval = button.dataset.approvePayment;
  const rejection = button.dataset.rejectPayment;
  if (rejection && !window.confirm("Reject this payment reference? Confirm you have checked your UPI/bank account.")) return;
  button.disabled = true;
  try {
    if (approval || rejection) {
      const action = approval ? "approve" : "reject";
      await adminFetch(`/api/admin/orders/${encodeURIComponent(approval || rejection)}/payment/${action}`, { method: "POST" });
      showAdminToast(approval ? "Payment verified and approved." : "Payment rejected; reserved stock and slot released.");
      await Promise.all([loadOrders(), loadPayments()]);
    } else {
      const result = await adminFetch(`/api/admin/orders/${encodeURIComponent(button.dataset.ship)}/ship`, { method: "POST" });
      showAdminToast(result.message || "Shipping status updated.");
      await loadOrders();
    }
  } catch (error) {
    showAdminToast(error.message);
    button.disabled = false;
  }
});

document.querySelector("#payment-list").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-approve-payment], [data-reject-payment]");
  if (!button) return;
  const approval = button.dataset.approvePayment;
  const rejection = button.dataset.rejectPayment;
  if (rejection && !window.confirm("Reject this payment reference? Confirm you have checked your UPI/bank account.")) return;
  button.disabled = true;
  try {
    const action = approval ? "approve" : "reject";
    await adminFetch(`/api/admin/orders/${encodeURIComponent(approval || rejection)}/payment/${action}`, { method: "POST" });
    showAdminToast(approval ? "Payment verified and approved." : "Payment rejected; reserved stock and slot released.");
    await Promise.all([loadPayments(), loadOrders()]);
  } catch (error) {
    showAdminToast(error.message);
    button.disabled = false;
  }
});

document.querySelector("#booking-list").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-email]");
  if (!button) return;
  button.disabled = true;
  try {
    const result = await adminFetch(`/api/admin/bookings/${encodeURIComponent(button.dataset.email)}/email`, {
      method: "POST",
    });
    showAdminToast(result.message || "Booking email status updated.");
    await loadOrders();
  } catch (error) {
    showAdminToast(error.message);
    button.disabled = false;
  }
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
