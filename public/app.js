const currency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});
const translations = window.shaktiTranslations;
const savedLanguage = localStorage.getItem("shakti-language");
let language = savedLanguage === "kn" ? "kn" : "en";
const cart = new Map();
let catalog = { products: [], services: [], razorpayReady: false, shippingFeePaise: null };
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
          <span class="service-photo-number">0${index + 1}</span>
        </figure>
        <h3>${escapeHtml(name)}</h3>
        <p>${escapeHtml(description)}</p>
        <div class="service-meta">
          <span>${service.durationMinutes} ${escapeHtml(t("minutes"))}</span>
          <strong>${currency.format(service.pricePaise / 100)}</strong>
        </div>
        <button class="button button-primary" type="button" data-book="${service.id}">${escapeHtml(t("chooseTime"))}</button>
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
        <img class="product-photo" src="${escapeHtml(productImage(product))}" alt="${escapeHtml(t("productAlt", { category: category.toLowerCase() }))}" loading="lazy">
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
  checkoutButton.disabled = !items.length || shippingFee === null || !catalog.razorpayReady;
  checkoutNote.textContent = !catalog.razorpayReady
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
  const setupNotice = document.querySelector("#setup-notice");
  setupNotice.textContent = setupItems.join(" ");
  setupNotice.hidden = setupItems.length === 0;
}

async function loadCatalog() {
  try {
    const response = await fetch("/api/catalog");
    if (!response.ok) throw new Error(t("shopLoadError"));
    catalog = await response.json();
    renderServices();
    renderProducts();
    renderCart();
    renderSetupNotice();
  } catch (error) {
    document.querySelector("#service-grid").innerHTML = `<p class="loading-note">${escapeHtml(error.message)}</p>`;
    document.querySelector("#product-grid").innerHTML = `<p class="loading-note">${escapeHtml(error.message)}</p>`;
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
  const select = document.querySelector("#booking-time");
  select.innerHTML = `<option value="">${escapeHtml(t("availabilityChecking"))}</option>`;
  if (!date || !serviceId) return;
  try {
    const response = await fetch(`/api/availability?date=${encodeURIComponent(date)}&serviceId=${encodeURIComponent(serviceId)}`);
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
  if (!catalog.razorpayReady) {
    showToast(t("sessionCheckoutUnavailable"));
    return;
  }
  const service = catalog.services.find((item) => item.id === serviceId);
  if (!service) return;
  document.querySelector("#booking-service-id").value = String(service.id);
  updateBookingDetails(service.id);
  document.querySelector("#booking-date").value = tomorrowDate();
  document.querySelector("#booking-date").min = tomorrowDate();
  document.querySelector("#booking-form .form-error").textContent = "";
  document.querySelector("#booking-dialog").showModal();
  loadSlots();
}

async function beginPayment(payload, errorElement, description) {
  errorElement.textContent = "";
  try {
    const response = await fetch("/api/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const order = await response.json();
    if (!response.ok) throw new Error(order.error || t("checkoutStartError"));
    if (typeof window.Razorpay !== "function") {
      throw new Error(t("paymentLoadError"));
    }

    const checkout = new window.Razorpay({
      key: order.keyId,
      amount: order.amount,
      currency: order.currency,
      name: "Shakti Spandana",
      description,
      order_id: order.orderId,
      prefill: {
        name: order.customer.name,
        email: order.customer.email,
        contact: order.customer.phone,
      },
      theme: { color: "#572438" },
      handler: async (payment) => {
        try {
          const result = await fetch("/api/payments/verify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payment),
          });
          const verification = await result.json();
          if (!result.ok) throw new Error(verification.error || t("paymentConfirmError"));
          document.querySelector("#booking-dialog").close();
          document.querySelector("#cart-dialog").close();
          cart.clear();
          renderProducts();
          renderCart();
          await loadCatalog();
          const message = verification.status === "paid_review"
            ? t("paymentReview")
            : verification.shipmentStatus === "needs_setup" || verification.shipmentStatus === "error"
              ? t("shippingNeedsSetup")
              : verification.bookingStatus === "confirmed"
                ? t("bookingConfirmed")
                : t("orderConfirmed");
          showToast(message);
        } catch (error) {
          errorElement.textContent = error.message;
        }
      },
      modal: {
        ondismiss: () => showToast(t("checkoutClosed")),
      },
    });
    checkout.on("payment.failed", (event) => {
      errorElement.textContent = event.error && event.error.description
        ? event.error.description
        : t("paymentFailed");
    });
    checkout.open();
  } catch (error) {
    errorElement.textContent = error.message;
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

document.querySelector("#booking-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const booking = {
    serviceId: Number(document.querySelector("#booking-service-id").value),
    startsAt: `${form.get("date")}T${form.get("time")}`,
  };
  beginPayment(
    {
      customer: { name: form.get("name"), email: form.get("email"), phone: form.get("phone") },
      booking,
    },
    event.currentTarget.querySelector(".form-error"),
    t("bookingOrder"),
  );
});

document.querySelector("#checkout-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const items = [...cart].map(([productId, quantity]) => ({ productId, quantity }));
  beginPayment(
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
    t("shopOrder"),
  );
});

loadCatalog();
