const currency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});
const translations = window.shaktiTranslations;
const savedLanguage = localStorage.getItem("shakti-language");
let language = savedLanguage === "kn" ? "kn" : "en";
const cart = new Map();
let catalog = { products: [], services: [], onlinePaymentReady: false, shippingFeePaise: 0 };
let healers = [];
// Set when a visitor books from a healer's profile, so booking starts with that healer.
let preferredHealerId = 0;
let lastOnlineOrderId = "";
let toastTimer;
let slotRequest = 0;
let addonSlotRequest = 0;
const site = window.shaktiSite;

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
  return translations[language][type][item.name]?.[field] || item[field];
}

// "30 minutes", or for a package "21 days · 30 minutes daily".
function serviceLength(service) {
  return service.days > 1
    ? t("packageLength", { days: service.days, minutes: service.durationMinutes })
    : `${service.durationMinutes} ${t("minutes")}`;
}

function currentService() {
  return catalog.services.find((item) => item.id === Number(document.querySelector("#booking-service-id").value));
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

function serviceCard(service, index) {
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
        <p class="service-online">${escapeHtml(t("sessionOnline"))}</p>
        <div class="service-meta">
          <span>${escapeHtml(serviceLength(service))}</span>
          <strong>${currency.format(service.pricePaise / 100)}</strong>
        </div>
        <button class="button button-primary" type="button" data-book="${service.id}">${escapeHtml(t("bookNow"))}</button>
      </div>
    </article>
  `;
}

// Single sessions and multi-day packages each get their own section.
function renderServices() {
  const grid = document.querySelector("#service-grid");
  const sessions = catalog.services.filter((service) => !(service.days > 1));
  const packages = catalog.services.filter((service) => service.days > 1);
  grid.innerHTML = sessions.length
    ? sessions.map(serviceCard).join("")
    : `<p class="loading-note">${escapeHtml(t("sessionUnavailable"))}</p>`;
  document.querySelector("#package-grid").innerHTML = packages.map(serviceCard).join("");
  showWhenFilled("packages", packages.length > 0);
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
          <ul class="product-facts">
            ${product.size ? `<li>${escapeHtml(t("productSize", { size: product.size }))}</li>` : ""}
            <li>${escapeHtml(t("productShipping", { fee: currency.format(catalog.shippingFeePaise / 100) }))}</li>
            <li>${escapeHtml(t("productDelivery"))}</li>
          </ul>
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

function healerOffers(healer, serviceId) {
  return !healer.serviceIds?.length || healer.serviceIds.includes(serviceId);
}

function healerBio(healer) {
  return translations[language].healerBios?.[healer.bio] || healer.bio;
}

function renderHealers() {
  const grid = document.querySelector("#healer-grid");
  if (!healers.length) {
    grid.innerHTML = `<p class="loading-note">${escapeHtml(t("healerUnavailable"))}</p>`;
    return;
  }
  // The row repeats so the drift never shows a gap; only the first copy of each healer is reachable by keyboard.
  const half = [];
  while (half.length < 8) half.push(...healers);
  const card = (healer, copy) => `
    <article class="healer-card on-dark"${copy ? ' aria-hidden="true"' : ""}>
      <button class="healer-open" type="button" data-healer="${healer.id}" aria-label="${escapeHtml(healer.name)}"${copy ? ' tabindex="-1"' : ""}></button>
      <div class="healer-portrait">${healer.imagePath
        ? `<img class="healer-photo" src="${escapeHtml(healer.imagePath)}" alt="${escapeHtml(healer.name)}" loading="lazy">`
        : `<div class="healer-photo" role="img" aria-label="${escapeHtml(healer.name)}"></div>`}</div>
      <div class="healer-name">
        <h3>${escapeHtml(healer.name)}</h3>
        ${healer.title ? `<p class="healer-title">${escapeHtml(healer.title)}</p>` : ""}
      </div>
      <div class="healer-info">
        ${healer.bio ? `<p class="healer-bio">${escapeHtml(healerBio(healer))}</p>` : ""}
        <a class="text-link" href="#sessions"${copy ? ' tabindex="-1"' : ""}>${escapeHtml(t("findSession"))} <span aria-hidden="true">→</span></a>
      </div>
    </article>`;
  grid.innerHTML = `<div class="healer-row" style="--drift-time: ${half.length * 7}s">${[...half, ...half].map((healer, index) => card(healer, index >= healers.length)).join("")}</div>`;
}

function openHealer(healerId) {
  const healer = healers.find((item) => item.id === healerId);
  if (!healer) return;
  const sessions = catalog.services.filter((service) => healerOffers(healer, service.id));
  document.querySelector("#healer-profile").innerHTML = `
    ${healer.imagePath ? `<img class="healer-profile-photo" src="${escapeHtml(healer.imagePath)}" alt="${escapeHtml(healer.name)}">` : ""}
    <h2>${escapeHtml(healer.name)}</h2>
    ${healer.title ? `<p class="eyebrow">${escapeHtml(healer.title)}</p>` : ""}
    ${healer.bio ? `<p class="healer-profile-bio">${escapeHtml(healerBio(healer))}</p>` : ""}
    ${sessions.length ? `<h3>${escapeHtml(t("healerSessions"))}</h3>
    <ul class="healer-sessions">${sessions.map((service) => `
      <li>
        <span><strong>${escapeHtml(localizedCatalogText(service, "services", "name"))}</strong><small>${escapeHtml(serviceLength(service))} · ${currency.format(service.pricePaise / 100)}</small></span>
        <button class="button button-primary" type="button" data-book-healer="${healer.id}" data-service="${service.id}">${escapeHtml(t("bookNow"))}</button>
      </li>`).join("")}
    </ul>` : ""}
  `;
  document.querySelector("#healer-dialog").showModal();
}

function bookingChoice(name) {
  return new FormData(document.querySelector("#booking-form")).get(name) || "";
}

function renderBookingHealers() {
  const serviceId = Number(document.querySelector("#booking-service-id").value);
  const offering = healers.filter((healer) => healerOffers(healer, serviceId));
  const ids = offering.map((healer) => healer.id);
  const selected = [preferredHealerId, Number(bookingChoice("healerId"))].find((id) => ids.includes(id)) || ids[0];
  document.querySelector("#booking-healers").innerHTML = offering.map((healer) => `
    <label class="choice">
      <input type="radio" name="healerId" value="${healer.id}" ${healer.id === selected ? "checked" : ""} required>
      <span>
        ${healer.imagePath ? `<img src="${escapeHtml(healer.imagePath)}" alt="">` : ""}
        <span><strong>${escapeHtml(healer.name)}</strong>${healer.title ? `<small>${escapeHtml(healer.title)}</small>` : ""}</span>
      </span>
    </label>
  `).join("");
}

function renderBookingDates() {
  const locale = language === "kn" ? "kn-IN" : "en-IN";
  const part = (date, options) => new Intl.DateTimeFormat(locale, options).format(date);
  // Single sessions run Monday to Saturday; packages run every day, so they may start on a Sunday.
  const isPackage = currentService()?.days > 1;
  const days = Array.from({ length: 59 }, (_, index) => {
    const date = new Date();
    date.setDate(date.getDate() + index + 1);
    return date;
  }).filter((date) => isPackage || date.getDay() !== 0);
  const container = document.querySelector("#booking-dates");
  container.innerHTML = days.map((date, index) => `
    <label class="choice">
      <input type="radio" name="date" value="${localDate(date)}" ${index === 0 ? "checked" : ""} required>
      <span><small>${escapeHtml(part(date, { weekday: "short" }))}</small><strong>${date.getDate()}</strong><small>${escapeHtml(part(date, { month: "short" }))}</small></span>
    </label>
  `).join("");
  container.scrollLeft = 0;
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
  const shippingFee = items.length ? catalog.shippingFeePaise : 0;
  document.querySelector("#cart-shipping").textContent = currency.format(shippingFee / 100);
  document.querySelector("#cart-total").textContent = currency.format((totalPaise + shippingFee) / 100);
  document.querySelector("#checkout-submit").disabled = !items.length;
}

function renderPaymentNotes() {
  for (const form of ["checkout", "booking", "workshop"]) {
    document.querySelector(`#${form}-payment-note`).textContent = t("onlinePaymentNote");
    document.querySelector(`#${form}-submit`).textContent = t("continueManualPayment");
  }
}

// Until online payment is set up, booking and buying go through WhatsApp: nothing is booked without a verified payment.
function contactOnWhatsapp() {
  const url = site.whatsappUrl();
  if (!url) {
    showToast(t("bookingOpensSoon"));
    return;
  }
  site.track("Contact", { method: "whatsapp" });
  window.open(url, "_blank", "noopener");
}

async function loadCatalog() {
  try {
    const response = await fetch("/api/catalog");
    if (!response.ok) throw new Error(t("shopLoadError"));
    catalog = await response.json();
    renderWorkshops();
    renderGallery();
    renderServices();
    renderProducts();
    renderHeroTiles();
    renderCart();
    renderPaymentNotes();
  } catch (error) {
    document.querySelector("#service-grid").innerHTML = `<p class="loading-note">${escapeHtml(error.message)}</p>`;
    document.querySelector("#product-grid").innerHTML = `<p class="loading-note">${escapeHtml(error.message)}</p>`;
  }
}

// Sections and links marked data-needs show only when there is something to show.
function showWhenFilled(name, filled) {
  document.querySelectorAll(`[data-needs="${name}"]`).forEach((element) => { element.hidden = !filled; });
}

function workshopWhen(workshop) {
  return new Intl.DateTimeFormat(language === "kn" ? "kn-IN" : "en-IN", {
    dateStyle: "full", timeStyle: "short", timeZone: "Asia/Kolkata",
  }).format(new Date(`${workshop.startsAt}:00+05:30`));
}

function renderWorkshops() {
  const workshops = catalog.workshops || [];
  showWhenFilled("workshops", workshops.length > 0);
  document.querySelector("#workshop-grid").innerHTML = workshops.map((workshop, index) => `
    <article class="service-card">
      <figure class="service-photo">
        <img src="${escapeHtml(workshop.imagePath || (index % 2 ? "/images/meditation.webp" : "/images/reiki-session.webp"))}" alt="" loading="lazy">
        <h3>${escapeHtml(workshop.title)}</h3>
      </figure>
      <div class="service-body">
        <ul class="workshop-facts">
          <li>${escapeHtml(workshopWhen(workshop))}</li>
          <li>${escapeHtml(workshop.venue)}</li>
        </ul>
        ${workshop.description ? `<p>${escapeHtml(workshop.description)}</p>` : ""}
        <div class="service-meta">
          <span>${escapeHtml(workshop.seatsLeft ? t("seatsLeft", { count: workshop.seatsLeft }) : t("workshopFull"))}</span>
          <strong>${currency.format(workshop.pricePaise / 100)}</strong>
        </div>
        ${workshop.seatsLeft
          ? `<button class="button button-primary" type="button" data-workshop="${workshop.id}">${escapeHtml(t("bookSeat"))}</button>`
          : `<p class="workshop-full">${escapeHtml(t("workshopFull"))}</p>`}
      </div>
    </article>
  `).join("");
}

function renderGallery() {
  const photos = catalog.gallery || [];
  showWhenFilled("gallery", photos.length > 0);
  document.querySelector("#gallery-grid").innerHTML = photos.map((photo) => `
    <button class="gallery-item" type="button" data-photo="${photo.id}" aria-label="${escapeHtml(photo.caption || t("galleryTitle"))}">
      <img src="${escapeHtml(photo.imagePath)}" alt="" loading="lazy">
      ${photo.caption ? `<span>${escapeHtml(photo.caption)}</span>` : ""}
    </button>
  `).join("");
}

function updateWorkshopTotal() {
  const workshop = catalog.workshops.find((item) => item.id === Number(document.querySelector("#workshop-id").value));
  if (!workshop) return;
  const seats = Number(document.querySelector("#workshop-seats").value) || 1;
  document.querySelector("#workshop-total").textContent = currency.format((workshop.pricePaise * seats) / 100);
}

function openWorkshop(workshopId) {
  const workshop = catalog.workshops.find((item) => item.id === workshopId);
  if (!workshop || !workshop.seatsLeft) return;
  if (!catalog.onlinePaymentReady) {
    contactOnWhatsapp();
    return;
  }
  const form = document.querySelector("#workshop-form");
  document.querySelector("#workshop-id").value = String(workshop.id);
  document.querySelector("#workshop-title").textContent = workshop.title;
  document.querySelector("#workshop-details").textContent = `${workshopWhen(workshop)} · ${workshop.venue}`;
  document.querySelector("#workshop-seats").innerHTML = Array.from({ length: Math.min(workshop.seatsLeft, 10) }, (_, index) =>
    `<option value="${index + 1}">${index + 1}</option>`).join("");
  form.querySelector(".form-error").textContent = "";
  form.querySelector('button[type="submit"]').disabled = false;
  updateWorkshopTotal();
  document.querySelector("#workshop-dialog").showModal();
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
  }
}

function localDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

async function loadSlots() {
  const date = bookingChoice("date");
  const serviceId = document.querySelector("#booking-service-id").value;
  const healerId = bookingChoice("healerId");
  const container = document.querySelector("#booking-times");
  const request = (slotRequest += 1);
  const note = (message) => {
    container.innerHTML = `<p class="form-note">${escapeHtml(message)}</p>`;
  };
  note(t("availabilityChecking"));
  if (!date || !serviceId || !healerId) return;
  try {
    const response = await fetch(`/api/availability?date=${encodeURIComponent(date)}&serviceId=${encodeURIComponent(serviceId)}&healerId=${encodeURIComponent(healerId)}`);
    const result = await response.json();
    if (request !== slotRequest) return;
    if (!response.ok) throw new Error(result.error || t("timesError"));
    if (!result.slots.length) {
      note(t("noTimesAvailable"));
      return;
    }
    container.innerHTML = result.slots.map((slot) => `
      <label class="choice">
        <input type="radio" name="time" value="${escapeHtml(slot)}" ${result.slots.length === 1 ? "checked" : ""} required>
        <span><strong>${escapeHtml(formatSlot(slot))}</strong></span>
      </label>
    `).join("");
  } catch (error) {
    if (request === slotRequest) note(error.message);
  }
}

function formatSlot(slot) {
  return new Intl.DateTimeFormat(language === "kn" ? "kn-IN" : "en-IN", {
    hour: "numeric", minute: "2-digit", hour12: true, timeZone: "UTC",
  }).format(new Date(`1970-01-01T${slot}:00Z`));
}

function updateBookingDetails(serviceId) {
  const service = catalog.services.find((item) => item.id === serviceId);
  if (!service) return;
  if (!healers.some((healer) => healerOffers(healer, serviceId))) {
    showToast(t("sessionCheckoutUnavailable"));
    return;
  }
  const name = localizedCatalogText(service, "services", "name");
  const description = localizedCatalogText(service, "services", "description");
  const duration = serviceLength(service);
  document.querySelector("#booking-title").textContent = name;
  document.querySelector("#booking-description").textContent =
    `${duration} · ${currency.format(service.pricePaise / 100)}. ${description}`;
}

function openBooking(serviceId) {
  if (!catalog.onlinePaymentReady) {
    contactOnWhatsapp();
    return;
  }
  if (!healers.length) {
    showToast(t("sessionCheckoutUnavailable"));
    return;
  }
  const service = catalog.services.find((item) => item.id === serviceId);
  if (!service) return;
  document.querySelector("#booking-service-id").value = String(service.id);
  document.querySelector("#addon-check").checked = false;
  renderBookingHealers();
  updateBookingDetails(service.id);
  document.querySelector("#booking-form button[type=submit]").disabled = false;
  document.querySelector("#booking-form .form-error").textContent = "";
  document.querySelector("#booking-dialog").showModal();
  renderBookingDates();
  loadSlots();
  renderAddon();
}

// The package a session offers as an add-on, if it is still listed.
function addonService() {
  const service = currentService();
  return service?.addonServiceId
    ? catalog.services.find((item) => item.id === service.addonServiceId && item.days > 1) || null
    : null;
}

function nextDay(date) {
  const day = new Date(`${date}T12:00:00`);
  day.setDate(day.getDate() + 1);
  return localDate(day);
}

function updateBookingTotal() {
  const service = currentService();
  if (!service) return;
  const addon = addonService();
  const withAddon = addon && document.querySelector("#addon-check").checked;
  document.querySelector("#booking-total").textContent =
    currency.format((service.pricePaise + (withAddon ? addon.pricePaise : 0)) / 100);
}

function renderAddon() {
  const addon = addonService();
  const box = document.querySelector("#booking-addon");
  const check = document.querySelector("#addon-check");
  box.hidden = !addon;
  if (!addon) {
    check.checked = false;
    updateBookingTotal();
    return;
  }
  const healer = healers.find((item) => item.id === Number(bookingChoice("healerId")));
  const offered = Boolean(healer && healerOffers(healer, addon.id));
  check.disabled = !offered;
  if (!offered) check.checked = false;
  document.querySelector("#addon-label").textContent = offered
    ? t("addonOffer", {
      name: localizedCatalogText(addon, "services", "name"),
      minutes: addon.durationMinutes,
      price: currency.format(addon.pricePaise / 100),
    })
    : t("addonHealerUnavailable", { name: localizedCatalogText(addon, "services", "name") });
  document.querySelector("#addon-times-group").hidden = !check.checked;
  if (check.checked) loadAddonSlots();
  updateBookingTotal();
}

// The package starts the day after the session, at one of the package times, with the same healer.
async function loadAddonSlots() {
  const addon = addonService();
  const date = bookingChoice("date");
  const healerId = bookingChoice("healerId");
  const container = document.querySelector("#addon-times");
  const request = (addonSlotRequest += 1);
  const note = (message) => {
    container.innerHTML = `<p class="form-note">${escapeHtml(message)}</p>`;
  };
  if (!addon || !date || !healerId) return;
  const start = nextDay(date);
  document.querySelector("#addon-times-legend").textContent = t("addonTimeLabel", {
    days: addon.days,
    date: new Intl.DateTimeFormat(language === "kn" ? "kn-IN" : "en-IN", { day: "numeric", month: "long" })
      .format(new Date(`${start}T12:00:00`)),
  });
  note(t("availabilityChecking"));
  try {
    const response = await fetch(`/api/availability?date=${encodeURIComponent(start)}&serviceId=${addon.id}&healerId=${encodeURIComponent(healerId)}`);
    const result = await response.json();
    if (request !== addonSlotRequest) return;
    if (!response.ok) throw new Error(result.error || t("timesError"));
    if (!result.slots.length) {
      note(t("noTimesAvailable"));
      return;
    }
    container.innerHTML = result.slots.map((slot) => `
      <label class="choice">
        <input type="radio" name="addonTime" value="${escapeHtml(slot)}" required>
        <span><strong>${escapeHtml(formatSlot(slot))}</strong></span>
      </label>
    `).join("");
  } catch (error) {
    if (request === addonSlotRequest) note(error.message);
  }
}

function bookingConfirmedMessage(healer, startsAt) {
  return t("bookingConfirmedWithHealer", {
    healer,
    date: new Intl.DateTimeFormat(language === "kn" ? "kn-IN" : "en-IN", {
      dateStyle: "long",
      timeZone: "Asia/Kolkata",
    }).format(new Date(`${startsAt}:00+05:30`)),
    time: startsAt.slice(11, 16),
  });
}

function startCheckout(payload, errorElement) {
  if (!catalog.onlinePaymentReady) {
    contactOnWhatsapp();
    return undefined;
  }
  return beginOnlineCheckout(payload, errorElement);
}

function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = resolve;
    script.onerror = () => {
      script.remove();
      reject(new Error(t("paymentLoadError")));
    };
    document.head.append(script);
  });
}

async function beginOnlineCheckout(payload, errorElement) {
  const form = errorElement.closest("form");
  const dialog = form.closest("dialog");
  const submitButton = form.querySelector('button[type="submit"]');
  errorElement.textContent = "";
  submitButton.disabled = true;
  try {
    await loadRazorpay();
    const response = await fetch("/api/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, previousOrderId: lastOnlineOrderId }),
    });
    const order = await response.json();
    if (!response.ok) throw new Error(order.error || t("checkoutStartError"));
    lastOnlineOrderId = order.internalOrderId;
    let paid = false;
    const payment = new window.Razorpay({
      key: order.keyId,
      order_id: order.orderId,
      amount: order.amount,
      currency: order.currency,
      name: "Shakti Spandana",
      description: t(payload.booking ? "bookingOrder" : payload.workshop ? "workshopOrder" : "shopOrder"),
      prefill: { name: order.customer.name, email: order.customer.email, contact: order.customer.phone },
      theme: { color: "#6a4630" },
      handler: (result) => {
        paid = true;
        finishOnlinePayment(result, payload);
      },
      modal: {
        ondismiss: () => {
          if (paid) return;
          submitButton.disabled = false;
          errorElement.textContent = t("checkoutClosed");
          if (!dialog.open) dialog.showModal();
        },
      },
    });
    site.track("InitiateCheckout", {
      value: order.amount / 100,
      currency: order.currency,
      content_category: payload.booking ? "reiki_session" : payload.workshop ? "workshop" : "shop",
    });
    // An open <dialog> sits above everything, including Razorpay's window.
    dialog.close();
    payment.open();
  } catch (error) {
    errorElement.textContent = error.message || t("checkoutStartError");
    submitButton.disabled = false;
    if (!dialog.open) dialog.showModal();
  }
}

// Sent only after the server has verified the payment with Razorpay, with the amount the server charged.
function trackPurchase(result) {
  if (!result.paid || !result.amountPaise) return;
  const key = `purchase-tracked:${result.orderId}`;
  if (sessionStorage.getItem(key)) return;
  sessionStorage.setItem(key, "1");
  site.track("Purchase", { value: result.amountPaise / 100, currency: "INR" }, result.orderId);
}

function showPaymentResult(eyebrow, title, message) {
  const dialog = document.querySelector("#manual-payment-dialog");
  document.querySelector("#manual-payment-eyebrow").textContent = eyebrow;
  document.querySelector("#manual-payment-title").textContent = title;
  document.querySelector("#manual-payment-status").textContent = message;
  if (!dialog.open) dialog.showModal();
}

async function finishOnlinePayment(payment, payload) {
  lastOnlineOrderId = "";
  showPaymentResult(t("paymentCompleteEyebrow"), t("paymentCompleteTitle"), t("paymentStatusRetry"));
  const status = document.querySelector("#manual-payment-status");
  try {
    const response = await fetch("/api/payments/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        razorpay_order_id: payment.razorpay_order_id,
        razorpay_payment_id: payment.razorpay_payment_id,
        razorpay_signature: payment.razorpay_signature,
      }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    trackPurchase(result);
    if (result.status === "paid_review") status.textContent = t("paymentReview");
    else if (payload.booking) {
      const healer = healers.find((item) => item.id === payload.booking.healerId);
      status.textContent = bookingConfirmedMessage(healer ? healer.name : "", payload.booking.startsAt);
    } else if (payload.workshop) status.textContent = t("workshopConfirmed");
    else status.textContent = t("orderConfirmed");
    if (payload.items) cart.clear();
    await loadCatalog();
  } catch {
    status.textContent = t("paymentNeedsHelp", { id: payment.razorpay_payment_id });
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
  renderPaymentNotes();
  renderHealers();
  renderHeroTiles();
  renderWorkshops();
  renderGallery();

  const serviceId = Number(document.querySelector("#booking-service-id").value);
  if (serviceId) updateBookingDetails(serviceId);
  if (document.querySelector("#booking-dialog").open) {
    loadSlots();
    renderAddon();
  }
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

document.querySelector("#healer-grid").addEventListener("click", (event) => {
  const card = event.target.closest("[data-healer]");
  if (card) openHealer(Number(card.dataset.healer));
});

document.querySelector("#healer-profile").addEventListener("click", (event) => {
  const button = event.target.closest("[data-book-healer]");
  if (!button) return;
  preferredHealerId = Number(button.dataset.bookHealer);
  document.querySelector("#healer-dialog").close();
  openBooking(Number(button.dataset.service));
});

document.querySelector("#workshop-grid").addEventListener("click", (event) => {
  const button = event.target.closest("[data-workshop]");
  if (button) openWorkshop(Number(button.dataset.workshop));
});

document.querySelector("#workshop-seats").addEventListener("change", updateWorkshopTotal);

document.querySelector("#workshop-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  startCheckout(
    {
      customer: { name: form.get("name"), email: form.get("email"), phone: form.get("phone") },
      workshop: { workshopId: Number(document.querySelector("#workshop-id").value), seats: Number(form.get("seats")) },
    },
    event.currentTarget.querySelector(".form-error"),
  );
});

document.querySelector("#gallery-grid").addEventListener("click", (event) => {
  const item = event.target.closest("[data-photo]");
  if (!item) return;
  const photo = catalog.gallery.find((entry) => entry.id === Number(item.dataset.photo));
  document.querySelector("#photo-large").src = photo.imagePath;
  document.querySelector("#photo-large").alt = photo.caption;
  document.querySelector("#photo-caption").textContent = photo.caption;
  document.querySelector("#photo-dialog").showModal();
});

for (const grid of ["#service-grid", "#package-grid"]) {
  document.querySelector(grid).addEventListener("click", (event) => {
    const button = event.target.closest("[data-book]");
    if (!button) return;
    preferredHealerId = 0;
    openBooking(Number(button.dataset.book));
  });
}

function addToBag(productId) {
  const product = catalog.products.find((item) => item.id === productId);
  if (!product) return;
  if (!catalog.onlinePaymentReady) {
    contactOnWhatsapp();
    return;
  }
  const nextQuantity = (cart.get(product.id) || 0) + 1;
  if (nextQuantity > product.stock || nextQuantity > 10) {
    showToast(t("availableOnly", { count: Math.min(product.stock, 10) }));
    return;
  }
  cart.set(product.id, nextQuantity);
  renderCart();
  document.querySelector("#checkout-form .form-error").textContent = "";
  document.querySelector("#cart-dialog").showModal();
}

document.querySelector("#product-grid").addEventListener("click", (event) => {
  const buy = event.target.closest("[data-buy]");
  if (buy) addToBag(Number(buy.dataset.buy));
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

document.querySelector("#booking-form").addEventListener("change", (event) => {
  if (event.target.name === "date" || event.target.name === "healerId") {
    loadSlots();
    renderAddon();
  }
  if (event.target.name === "addon") renderAddon();
});

document.querySelector("#booking-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  if (!form.get("time")) {
    event.currentTarget.querySelector(".form-error").textContent = t("noTimesAvailable");
    return;
  }
  const booking = {
    serviceId: Number(document.querySelector("#booking-service-id").value),
    healerId: Number(form.get("healerId")),
    startsAt: `${form.get("date")}T${form.get("time")}`,
  };
  if (addonService() && form.get("addon")) {
    if (!form.get("addonTime")) {
      event.currentTarget.querySelector(".form-error").textContent = t("addonChooseTime");
      return;
    }
    booking.addon = { time: form.get("addonTime") };
  }
  startCheckout(
    {
      customer: { name: form.get("name"), email: form.get("email"), phone: form.get("phone") },
      booking,
    },
    event.currentTarget.querySelector(".form-error"),
  );
});

document.querySelector("#checkout-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const items = [...cart].map(([productId, quantity]) => ({ productId, quantity }));
  startCheckout(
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
