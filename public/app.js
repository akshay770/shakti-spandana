const currency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});
const translations = window.shaktiTranslations;
const savedLanguage = localStorage.getItem("shakti-language");
let language = savedLanguage === "kn" ? "kn" : "en";
const cart = new Map();
let catalog = { products: [], services: [], manualPaymentReady: false, shippingFeePaise: null };
let healers = [];
let activeManualOrder = null;
let manualPaymentPoll;
let toastTimer;

function t(key, values = {}) {
  const message = translations[language].ui[key] || translations.en.ui[key] || key;
  return message.replace(/\{(\w+)\}/g, (_match, name) => String(values[name] ?? ""));
}

function applyTranslations() {
  document.documentElement.lang = language;
  document.title = t("pageTitle");
  document.querySelectorAll("[data-i18n]").forEach((element) => {
    element.textContent = t(element.dataset.i18n);
  });
  document.querySelectorAll("[data-i18n-html]").forEach((element) => {
    element.innerHTML = t(element.dataset.i18nHtml);
  });
  document.querySelectorAll("[data-i18n-aria]").forEach((element) => {
    element.setAttribute("aria-label", t(element.dataset.i18nAria));
  });
  document.querySelectorAll("[data-i18n-alt]").forEach((element) => {
    element.alt = t(element.dataset.i18nAlt);
  });
  document.querySelectorAll("[data-i18n-content]").forEach((element) => {
    element.setAttribute("content", t(element.dataset.i18nContent));
  });

  const toggle = document.querySelector("#language-toggle");
  toggle.textContent = language === "en" ? "ಕನ್ನಡ" : "English";
  toggle.lang = language === "en" ? "kn" : "en";
  toggle.setAttribute("aria-label", t(language === "en" ? "switchToKannada" : "switchToEnglish"));
}

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
}[character]));

function showToast(message) {
  const toast = document.querySelector("#toast");
  toast.textContent = message;
  toast.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("is-visible"), 4200);
}

function categoryLabel(category) {
  return translations[language].categories[category]
    || translations.en.categories[category]
    || category;
}

function localizedCatalogText(item, type, field) {
  const translatedItem = translations[language][type][item.name];
  return translatedItem ? translatedItem[field] : item[field];
}

function serviceImage(service, index) {
  if (service.imagePath) return service.imagePath;
  const name = service.name.toLowerCase();
  if (name.includes("distance")) return "/images/meditation-outdoors.webp";
  if (name.includes("chakra")) return "/images/meditation.webp";
  return index % 2 ? "/images/reiki-session.webp" : "/images/hero-reiki.webp";
}

function productImage(product) {
  if (product.imagePath) return product.imagePath;
  const name = product.name.toLowerCase();
  if (name.includes("rose quartz")) return "/images/rose-quartz.webp";
  if (name.includes("clear quartz") || name.includes("cluster")) return "/images/crystal-cluster.webp";
  if (name.includes("amethyst")) return "/images/crystal-selection.webp";
  if (name.includes("journal")) return "/images/self-care-journal.webp";
  if (name.includes("book") || name.includes("guide")) return "/images/reiki-book.webp";
  return {
    crystals: "/images/crystal-selection.webp",
    books: "/images/reiki-book.webp",
    reiki: "/images/self-care-journal.webp",
  }[product.category] || "/images/crystal-selection.webp";
}

function renderServices() {
  const grid = document.querySelector("#service-grid");
  if (!catalog.services.length) {
    grid.innerHTML = `<p class="loading-note">${escapeHtml(t("sessionUnavailable"))}</p>`;
    return;
  }
  grid.innerHTML = catalog.services.map((service, index) => {
    const name = localizedCatalogText(service, "services", "name");
    const description = localizedCatalogText(service, "services", "description");
    return `
      <article class="service-card">
        <figure class="service-photo">
          <img src="${escapeHtml(serviceImage(service, index))}" alt="${escapeHtml(t("serviceAlt", { name }))}" loading="lazy">
          <h3>${escapeHtml(name)}</h3>
        </figure>
        <div class="service-body">
          <p>${escapeHtml(description)}</p>
          <div class="service-meta">
            <span>${service.durationMinutes} ${escapeHtml(t("minutes"))}</span>
            <strong>${currency.format(service.pricePaise / 100)}</strong>
          </div>
          <button class="button button-primary" type="button" data-book="${service.id}">${escapeHtml(t("bookNow"))}</button>
        </div>
      </article>
    `;
  }).join("");
}

function renderProducts() {
  const grid = document.querySelector("#product-grid");
  if (!catalog.products.length) {
    grid.innerHTML = `<p class="loading-note">${escapeHtml(t("shopUnavailable"))}</p>`;
    return;
  }
  grid.innerHTML = catalog.products.map((product) => {
    const name = localizedCatalogText(product, "products", "name");
    const description = localizedCatalogText(product, "products", "description");
    const category = categoryLabel(product.category);
    return `
      <article class="product-card">
        <div class="product-media"><img class="product-photo" src="${escapeHtml(productImage(product))}" alt="${escapeHtml(t("productAlt", { category: category.toLowerCase() }))}" loading="lazy"></div>
        <div class="product-info">
          <span class="product-category">${escapeHtml(category)}</span>
          <h3>${escapeHtml(name)}</h3>
          <p>${escapeHtml(description)}</p>
          <div class="product-buy">
            <strong>${currency.format(product.pricePaise / 100)}</strong>
            <button class="button button-primary buy-button" type="button" data-buy="${product.id}" ${product.stock < 1 ? "disabled" : ""}>
              ${escapeHtml(product.stock < 1 ? t("outOfStock") : t("buyNow"))} <span aria-hidden="true">→</span>
            </button>
          </div>
        </div>
      </article>
    `;
  }).join("");
}

// Decorative strip behind the hero portrait, built from the live catalog.
function renderHeroTiles() {
  const tiles = [
    ...catalog.services.map((service, index) => ({
      image: serviceImage(service, index),
      name: localizedCatalogText(service, "services", "name"),
    })),
    ...catalog.products.map((product) => ({
      image: productImage(product),
      name: localizedCatalogText(product, "products", "name"),
    })),
  ];
  const container = document.querySelector("#hero-tiles");
  if (!tiles.length) {
    container.innerHTML = "";
    return;
  }
  // Each half must outrun a wide screen so the loop never shows a gap.
  const half = [];
  while (half.length < 16) half.push(...tiles);
  const row = (items) => `<div class="tile-row">${[...items, ...items].map((tile) => `
    <figure class="hero-tile"><img src="${escapeHtml(tile.image)}" alt=""><span>${escapeHtml(tile.name)}</span></figure>
  `).join("")}</div>`;
  const offset = Math.ceil(tiles.length / 2);
  container.innerHTML = row(half) + row([...half.slice(offset), ...half.slice(0, offset)]);
}

function renderHealers() {
  const grid = document.querySelector("#healer-grid");
  if (!healers.length) {
    grid.innerHTML = `<p class="loading-note">${escapeHtml(t("healerUnavailable"))}</p>`;
    return;
  }
  grid.innerHTML = healers.map((healer) => `
    <article class="healer-card">
      <div class="healer-portrait">${healer.imagePath
        ? `<img class="healer-photo" src="${escapeHtml(healer.imagePath)}" alt="${escapeHtml(healer.name)}" loading="lazy">`
        : `<div class="healer-photo" role="img" aria-label="${escapeHtml(healer.name)}"></div>`}</div>
      <div class="healer-name">
        <h3>${escapeHtml(healer.name)}</h3>
        ${healer.title ? `<p class="healer-title">${escapeHtml(healer.title)}</p>` : ""}
      </div>
      <div class="healer-info">
        ${healer.bio ? `<p class="healer-bio">${escapeHtml(translations[language].healerBios?.[healer.bio] || healer.bio)}</p>` : ""}
        <a class="text-link" href="#sessions">${escapeHtml(t("findSession"))} <span aria-hidden="true">→</span></a>
      </div>
    </article>
  `).join("");
}

function renderBookingHealers(selectedId) {
  const select = document.querySelector("#booking-healer");
  if (!healers.length) {
    select.innerHTML = `<option value="">${escapeHtml(t("healerUnavailable"))}</option>`;
    return;
  }
  select.innerHTML = healers.map((healer) =>
    `<option value="${healer.id}">${escapeHtml(healer.name)}${healer.title ? ` — ${escapeHtml(healer.title)}` : ""}</option>`
  ).join("");
  select.value = String(selectedId || healers[0].id);
}

function renderCart() {
  const count = [...cart.values()].reduce((total, quantity) => total + quantity, 0);
  const items = catalog.products.filter((product) => cart.has(product.id));
  document.querySelector("#cart-count").textContent = String(count);
  document.querySelector("#cart-items").innerHTML = items.length
    ? items.map((product) => {
      const name = localizedCatalogText(product, "products", "name");
      return `
        <div class="cart-line">
          <div><strong>${escapeHtml(name)}</strong><small>${currency.format(product.pricePaise / 100)} ${escapeHtml(t("each"))}</small></div>
          <div class="quantity-control">
            <button type="button" data-quantity="${product.id}" data-change="-1" aria-label="${escapeHtml(t("removeOne", { name }))}">−</button>
            <span>${cart.get(product.id)}</span>
            <button type="button" data-quantity="${product.id}" data-change="1" aria-label="${escapeHtml(t("addOne", { name }))}">+</button>
          </div>
          <button class="cart-remove" type="button" data-remove="${product.id}">${escapeHtml(t("remove"))}</button>
        </div>
      `;
    }).join("")
    : `<p class="form-note">${escapeHtml(t("emptyBag"))}</p>`;
  const totalPaise = items.reduce((total, product) => total + product.pricePaise * cart.get(product.id), 0);
  const shippingFee = catalog.shippingFeePaise;
  document.querySelector("#cart-shipping").textContent = shippingFee === null
    ? t("notConfigured")
    : shippingFee === 0
      ? t("free")
      : currency.format(shippingFee / 100);
  document.querySelector("#cart-total").textContent = currency.format((totalPaise + (shippingFee || 0)) / 100);
  const checkoutButton = document.querySelector("#checkout-form button[type=submit]");
  const checkoutNote = document.querySelector("#checkout-config-note");
  checkoutButton.disabled = !items.length || shippingFee === null || !catalog.manualPaymentReady;
  checkoutNote.textContent = !catalog.manualPaymentReady
    ? t("checkoutDisabled")
    : shippingFee === null
      ? t("shippingNotSet")
      : "";
}

function renderSetupNotice() {
  const setupItems = [];
  if (catalog.products.length && catalog.shippingFeePaise === null) {
    setupItems.push(t("shippingSetupNotice"));
  }
  if (!catalog.manualPaymentReady) setupItems.push(t("paymentInstructionsMissing"));
  const setupNotice = document.querySelector("#setup-notice");
  setupNotice.textContent = setupItems.join(" ");
  setupNotice.hidden = setupItems.length === 0;
  document.querySelector("#booking-payment-note").textContent = catalog.manualPaymentReady
    ? t("manualBookingPaymentNote")
    : t("bookingRequestNote");
  document.querySelector("#booking-submit").textContent = catalog.manualPaymentReady
    ? t("continueManualPayment")
    : t("submitBookingRequest");
}

async function loadCatalog() {
  try {
    const response = await fetch("/api/catalog");
    if (!response.ok) throw new Error(t("shopLoadError"));
    catalog = await response.json();
    renderServices();
    renderProducts();
    renderHeroTiles();
    renderCart();
    renderSetupNotice();
  } catch (error) {
    document.querySelector("#service-grid").innerHTML = `<p class="loading-note">${escapeHtml(error.message)}</p>`;
    document.querySelector("#product-grid").innerHTML = `<p class="loading-note">${escapeHtml(error.message)}</p>`;
  }
}

async function loadHealers() {
  try {
    const response = await fetch("/api/healers");
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || t("healerUnavailable"));
    healers = result.healers;
    renderHealers();
    renderBookingHealers();
  } catch (error) {
    document.querySelector("#healer-grid").innerHTML = `<p class="loading-note">${escapeHtml(error.message)}</p>`;
    document.querySelector("#booking-healer").innerHTML = `<option value="">${escapeHtml(t("healerUnavailable"))}</option>`;
  }
}

function tomorrowDate() {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

async function loadSlots() {
  const date = document.querySelector("#booking-date").value;
  const serviceId = document.querySelector("#booking-service-id").value;
  const healerId = document.querySelector("#booking-healer").value;
  const select = document.querySelector("#booking-time");
  select.innerHTML = `<option value="">${escapeHtml(t("availabilityChecking"))}</option>`;
  if (!date || !serviceId || !healerId) return;
  try {
    const response = await fetch(`/api/availability?date=${encodeURIComponent(date)}&serviceId=${encodeURIComponent(serviceId)}&healerId=${encodeURIComponent(healerId)}`);
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || t("timesError"));
    select.innerHTML = result.slots.length
      ? `<option value="">${escapeHtml(t("chooseTime"))}</option>${result.slots.map((slot) => `<option value="${slot}">${slot} IST</option>`).join("")}`
      : `<option value="">${escapeHtml(t("noTimesAvailable"))}</option>`;
  } catch (error) {
    select.innerHTML = `<option value="">${escapeHtml(error.message)}</option>`;
  }
}

function updateBookingDetails(serviceId) {
  const service = catalog.services.find((item) => item.id === serviceId);
  if (!service) return;
  const name = localizedCatalogText(service, "services", "name");
  const description = localizedCatalogText(service, "services", "description");
  const duration = `${service.durationMinutes} ${t("minutes")}`;
  document.querySelector("#booking-title").textContent = name;
  document.querySelector("#booking-description").textContent =
    `${duration} · ${currency.format(service.pricePaise / 100)}. ${description}`;
}

function openBooking(serviceId) {
  if (!healers.length) {
    showToast(t("sessionCheckoutUnavailable"));
    return;
  }
  const service = catalog.services.find((item) => item.id === serviceId);
  if (!service) return;
  document.querySelector("#booking-service-id").value = String(service.id);
  renderBookingHealers();
  updateBookingDetails(service.id);
  document.querySelector("#booking-date").value = tomorrowDate();
  document.querySelector("#booking-date").min = tomorrowDate();
  document.querySelector("#booking-form button[type=submit]").disabled = false;
  document.querySelector("#booking-form .form-error").textContent = "";
  document.querySelector("#booking-dialog").showModal();
  loadSlots();
}

async function beginManualCheckout(payload, errorElement) {
  const submitButton = errorElement.closest("form").querySelector('button[type="submit"]');
  errorElement.textContent = "";
  submitButton.disabled = true;
  try {
    const response = await fetch("/api/manual-checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const order = await response.json();
    if (!response.ok) throw new Error(order.error || t("manualCheckoutError"));
    activeManualOrder = { id: order.orderId };
    const dialog = document.querySelector("#manual-payment-dialog");
    const form = document.querySelector("#manual-payment-form");
    form.reset();
    form.querySelector(".form-error").textContent = "";
    form.querySelector(".manual-submit").disabled = false;
    document.querySelector("#manual-payment-details").hidden = false;
    document.querySelector("#manual-payment-status").textContent = "";
    document.querySelector("#manual-payment-eyebrow").textContent =
      t(order.paymentRequired === false ? "bookingRequestEyebrow" : "manualPaymentEyebrow");
    document.querySelector("#manual-payment-title").textContent =
      t(order.paymentRequired === false ? "bookingRequestTitle" : "completePayment");
    form.querySelector(".manual-reference-label").hidden = false;
    form.querySelector(".manual-submit").hidden = false;
    if (order.paymentRequired === false) {
      document.querySelector("#manual-payment-details").hidden = true;
      form.querySelector(".manual-reference-label").hidden = true;
      form.querySelector(".manual-submit").hidden = true;
      document.querySelector("#manual-payment-status").textContent = t("bookingRequestSubmitted");
      document.querySelector("#booking-dialog").close();
      document.querySelector("#cart-dialog").close();
      if (dialog.open) dialog.close();
      dialog.showModal();
      scheduleManualPaymentCheck();
      return;
    }
    document.querySelector("#payment-upi-id").textContent = order.upiId;
    document.querySelector("#payment-upi-id").href =
      `upi://pay?pa=${encodeURIComponent(order.upiId)}&pn=${encodeURIComponent("Shakti Spandana")}&am=${encodeURIComponent((order.amountPaise / 100).toFixed(2))}&cu=INR`;
    document.querySelector("#payment-instructions").textContent = order.upiInstructions || "";
    document.querySelector("#manual-payment-amount").textContent = currency.format(order.amountPaise / 100);
    const qrContainer = document.querySelector("#payment-qr-container");
    const qr = document.querySelector("#payment-qr");
    qrContainer.hidden = !order.upiQrPath;
    if (order.upiQrPath) qr.src = order.upiQrPath;
    document.querySelector("#booking-dialog").close();
    document.querySelector("#cart-dialog").close();
    if (dialog.open) dialog.close();
    dialog.showModal();
  } catch (error) {
    errorElement.textContent = error.message || t("manualCheckoutError");
    submitButton.disabled = false;
  }
}

function scheduleManualPaymentCheck() {
  clearTimeout(manualPaymentPoll);
  manualPaymentPoll = setTimeout(checkManualPaymentStatus, 7000);
}

async function checkManualPaymentStatus() {
  if (!activeManualOrder) return;
  const statusElement = document.querySelector("#manual-payment-status");
  try {
    const response = await fetch(`/api/manual-payments/${encodeURIComponent(activeManualOrder.id)}`);
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || t("manualReferenceError"));
    if (result.status === "pending_review") {
      statusElement.textContent = t(
        result.paymentMethod === "manual_unconfigured" ? "bookingRequestSubmitted" : "paymentSubmitted",
      );
      scheduleManualPaymentCheck();
      return;
    }
    if (result.status === "paid") {
      activeManualOrder = null;
      const booking = result.booking;
      const message = booking
        ? t("bookingConfirmedWithHealer", {
          healer: booking.healer_name,
          date: new Intl.DateTimeFormat(language === "kn" ? "kn-IN" : "en-IN", {
            dateStyle: "long",
            timeZone: "Asia/Kolkata",
          }).format(new Date(`${booking.starts_at}:00+05:30`)),
          time: booking.starts_at.slice(11, 16),
        })
        : t("paymentOrderConfirmed");
      document.querySelector("#manual-payment-details").hidden = true;
      statusElement.textContent = message;
      showToast(message);
      cart.clear();
      renderProducts();
      renderCart();
      await loadCatalog();
      return;
    }
    if (result.status === "rejected") {
      activeManualOrder = null;
      statusElement.textContent = t("paymentRejected");
      return;
    }
    if (result.status === "expired") {
      activeManualOrder = null;
      statusElement.textContent = t("paymentExpired");
      return;
    }
    throw new Error(t("paymentStatusRetry"));
  } catch (error) {
    statusElement.textContent = error.message || t("paymentStatusRetry");
    scheduleManualPaymentCheck();
  }
}

applyTranslations();
document.querySelector("#year").textContent = String(new Date().getFullYear());

document.querySelector("#language-toggle").addEventListener("click", () => {
  language = language === "en" ? "kn" : "en";
  localStorage.setItem("shakti-language", language);
  applyTranslations();
  renderServices();
  renderProducts();
  renderCart();
  renderSetupNotice();
  renderHealers();
  renderHeroTiles();

  const serviceId = Number(document.querySelector("#booking-service-id").value);
  if (serviceId) updateBookingDetails(serviceId);
  if (document.querySelector("#booking-dialog").open) loadSlots();
});

document.querySelector(".menu-toggle").addEventListener("click", (event) => {
  const button = event.currentTarget;
  const nav = document.querySelector("#primary-nav");
  const open = nav.classList.toggle("is-open");
  button.setAttribute("aria-expanded", String(open));
});

document.querySelector("#primary-nav").addEventListener("click", (event) => {
  if (event.target.closest("a")) {
    document.querySelector("#primary-nav").classList.remove("is-open");
    document.querySelector(".menu-toggle").setAttribute("aria-expanded", "false");
  }
});

document.querySelector("#service-grid").addEventListener("click", (event) => {
  const button = event.target.closest("[data-book]");
  if (button) openBooking(Number(button.dataset.book));
});

document.querySelector("#product-grid").addEventListener("click", (event) => {
  const button = event.target.closest("[data-buy]");
  if (!button) return;
  const product = catalog.products.find((item) => item.id === Number(button.dataset.buy));
  if (!product) return;
  const nextQuantity = (cart.get(product.id) || 0) + 1;
  if (nextQuantity > product.stock || nextQuantity > 10) {
    showToast(t("availableOnly", { count: Math.min(product.stock, 10) }));
    return;
  }
  cart.set(product.id, nextQuantity);
  renderProducts();
  renderCart();
  document.querySelector("#checkout-form .form-error").textContent = "";
  document.querySelector("#cart-dialog").showModal();
});

document.querySelector("#cart-items").addEventListener("click", (event) => {
  const remove = event.target.closest("[data-remove]");
  if (remove) cart.delete(Number(remove.dataset.remove));
  const quantity = event.target.closest("[data-quantity]");
  if (quantity) {
    const id = Number(quantity.dataset.quantity);
    const next = (cart.get(id) || 0) + Number(quantity.dataset.change);
    if (next < 1) cart.delete(id);
    else cart.set(id, next);
  }
  renderProducts();
  renderCart();
});

document.querySelectorAll(".cart-trigger").forEach((button) => {
  button.addEventListener("click", () => {
    renderCart();
    document.querySelector("#cart-dialog").showModal();
  });
});

document.querySelectorAll("[data-close]").forEach((button) => {
  button.addEventListener("click", () => document.querySelector(`#${button.dataset.close}`).close());
});

document.querySelector("#booking-date").addEventListener("change", loadSlots);
document.querySelector("#booking-healer").addEventListener("change", loadSlots);

document.querySelector("#booking-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const booking = {
    serviceId: Number(document.querySelector("#booking-service-id").value),
    healerId: Number(form.get("healerId")),
    startsAt: `${form.get("date")}T${form.get("time")}`,
  };
  beginManualCheckout(
    {
      customer: { name: form.get("name"), email: form.get("email"), phone: form.get("phone") },
      booking,
    },
    event.currentTarget.querySelector(".form-error"),
  );
});

document.querySelector("#manual-payment-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!activeManualOrder) return;
  const form = event.currentTarget;
  const submitButton = form.querySelector(".manual-submit");
  const errorElement = form.querySelector(".form-error");
  errorElement.textContent = "";
  submitButton.disabled = true;
  try {
    const response = await fetch(`/api/manual-payments/${encodeURIComponent(activeManualOrder.id)}/reference`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paymentReference: new FormData(form).get("paymentReference") }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || t("manualReferenceError"));
    form.querySelector(".manual-reference-label").hidden = true;
    submitButton.hidden = true;
    document.querySelector("#manual-payment-status").textContent = t("paymentSubmitted");
    scheduleManualPaymentCheck();
  } catch (error) {
    errorElement.textContent = error.message || t("manualReferenceError");
    submitButton.disabled = false;
  }
});

document.querySelector("#checkout-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const items = [...cart].map(([productId, quantity]) => ({ productId, quantity }));
  beginManualCheckout(
    {
      customer: { name: form.get("name"), email: form.get("email"), phone: form.get("phone") },
      address: {
        address: form.get("address"),
        city: form.get("city"),
        state: form.get("state"),
        pincode: form.get("pincode"),
      },
      items,
    },
    event.currentTarget.querySelector(".form-error"),
  );
});

loadCatalog();
loadHealers();
