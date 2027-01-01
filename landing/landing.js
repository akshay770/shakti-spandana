// The Reiki Level 1 landing page for ads. Payment and the Meta Pixel are the same as on the main site.

// One headline per ad, to match its picture. Link an ad to https://app.reikishakthi.com/?ad=name, such as ?ad=recharge.
// The US ads add -us to the name and the Kannada ads add -kn, which show the same headline. The full name is kept with the order.
const ADS = {
  recharge: "Your phone recharges in an hour. Learn Reiki in one.",
  "just-hands": "Reiki needs no equipment. Just these.",
  meeting: "Finally, a meeting for you: Reiki.",
  "since-1922": "Reiki began in Japan in 1922. Yours can begin in an hour.",
  "first-stamp": "Every Reiki journey starts with one stamp.",
  suitcase: "Learn Reiki. Leave the suitcase.",
  "new-year": "New year. New habit. This time, Reiki.",
  "in-kannada": "Learn Reiki in Kannada.",
  "class-of-one": "In this class, you are the only student.",
  "26-hands": "26 hand postures. Learn them one by one.",
  "21-days": "One hour of learning. 21 days of practice.",
  "inside-the-hour": "What happens in those 60 minutes?",
  "first-step": "The first step needs no experience.",
  "what-you-get": "What do you get in Reiki Level 1?",
  "phone-class": "Your phone is your Reiki classroom.",
  "coffee-break": "Ten minutes for coffee. One hour for Reiki.",
  "two-characters": "Rei + Ki = Reiki.",
};

const $ = (id) => document.getElementById(id);
// Prices come from the server in paise or cents: rupees in India, dollars elsewhere.
const money = (amount) => (offer.currency === "USD" ? `$${(amount / 100).toLocaleString("en-US")}` : `₹${(amount / 100).toLocaleString("en-IN")}`);
const site = window.shaktiSite || { track() {} };
const adParam = new URLSearchParams(window.location.search).get("ad") || "";
const angle = adParam.replace(/-(us|kn)$/, "");
const ad = Object.hasOwn(ADS, angle) ? adParam : "";
// Facebook and Instagram open links in their own browser, where Razorpay's pop-up pages do not work.
const inApp = /FBAN|FBAV|FB_IAB|Instagram/.test(navigator.userAgent);
const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
let offer = null;

if (ad) $("headline").textContent = ADS[angle];

// Counts how far visitors get, in Meta Events Manager, next to the page views and purchases.
const counted = new Set();
function countStep(name) {
  if (counted.has(name) || !window.fbq) return;
  counted.add(name);
  window.fbq("trackCustom", name, { content_name: ad || "direct" });
}

function total() {
  return offer.offerPrice + ($("guide").checked ? offer.guideBookPrice : 0);
}

let shownTotal = 0;
let totalFrame = 0;
function renderTotal() {
  // The total counts up or down to its new value; the button always shows the exact amount.
  const from = shownTotal || total();
  const to = total();
  const start = performance.now();
  shownTotal = to;
  cancelAnimationFrame(totalFrame);
  const step = (now) => {
    const part = calm.matches ? 1 : Math.min((now - start) / 500, 1);
    const value = Math.round((from + (to - from) * (1 - (1 - part) ** 3)) / 100) * 100;
    $("total").textContent = $("bar-total").textContent = money(part < 1 ? value : to);
    if (part < 1) totalFrame = requestAnimationFrame(step);
  };
  step(start);
  $("pay").textContent = `Buy now for ${money(total())}`;
}

function whatsappLink(message) {
  return `https://wa.me/${site.whatsappNumber || "918523083576"}?text=${encodeURIComponent(message)}`;
}

function showWhatsapp() {
  $("ask-link").href = whatsappLink(`Hello, I'd like to buy the Reiki Level 1 Initiation.${ad ? ` (Ref: ${ad})` : ""}`);
  $("form").hidden = true;
  $("ask").hidden = false;
}

// For information only: nobody is chosen when buying.
function renderHealers(healers) {
  $("healer-list").replaceChildren(...healers.map((healer) => {
    const card = document.createElement("article");
    const text = document.createElement("div");
    const title = healer.title.replace(/\s*,\s*/g, ", ");
    for (const [tag, value] of [["h3", healer.name], ["strong", title], ["p", healer.bio]]) {
      if (value) text.append(Object.assign(document.createElement(tag), { textContent: value }));
    }
    const photo = document.createElement("figure");
    photo.append(Object.assign(new Image(), { src: healer.imagePath || "/lotus.webp", alt: "", loading: "lazy" }));
    card.append(photo, text);
    return card;
  }));
  $("healer-list").classList.toggle("fits", healers.length <= 4);
  $("healers").hidden = !healers.length;
}

let loadingRazorpay = null;
function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve();
  loadingRazorpay ||= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = resolve;
    script.onerror = () => {
      script.remove();
      loadingRazorpay = null;
      reject(new Error("The payment window could not load. Check your connection and try again."));
    };
    document.head.append(script);
  });
  return loadingRazorpay;
}

// The opening time tells the server when this visit's five minutes began. Opening the page again starts new ones.
const opening = () => (offer?.opening ? { "X-Level-One-Opening": offer.opening } : {});

async function loadOffer() {
  const response = await fetch("/api/level-1", { headers: opening() });
  if (!response.ok) throw new Error();
  return response.json();
}

async function post(url, body) {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...opening() }, body: JSON.stringify(body) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

async function startPayment(event) {
  event.preventDefault();
  const button = $("pay");
  $("error").textContent = "";
  button.disabled = true;
  // The price at the moment of pressing counts, even if the time runs out while the payment window opens.
  const purchase = {
    customer: { name: $("name").value, email: $("email").value, phone: $("phone").value },
    levelOne: { guideBook: $("guide").checked, ad, currency: offer.currency, price: total() },
  };
  try {
    const order = await post("/api/checkout", purchase);
    await loadRazorpay();
    let paid = false;
    const payment = new window.Razorpay({
      key: order.keyId,
      order_id: order.orderId,
      amount: order.amount,
      currency: order.currency,
      name: "Shakti Spandana",
      description: offer.service.name,
      prefill: { name: order.customer.name, email: order.customer.email, contact: order.customer.phone },
      theme: { color: "#6a4630" },
      handler: (result) => {
        paid = true;
        finishPayment(result);
      },
      modal: {
        ondismiss: () => {
          if (paid) return;
          button.disabled = false;
          notPaid();
        },
      },
      // There the whole page goes to the bank or UPI app and comes back through /api/payments/return.
      ...(inApp ? { redirect: true, callback_url: `${window.location.origin}/api/payments/return${ad ? `?ad=${ad}` : ""}` } : {}),
    });
    if (inApp) keepDetails();
    site.track("InitiateCheckout", { value: order.amount / 100, currency: order.currency, content_category: "reiki_level_1", content_name: ad || "direct" });
    payment.open();
  } catch (error) {
    $("error").textContent = error.message || "Something went wrong. Please try again.";
    button.disabled = false;
  }
}

function notPaid() {
  $("error").textContent = "Payment was not completed, so nothing has been bought yet. You can try again.";
  countStep("LevelOnePaymentNotCompleted");
}

// What was typed stays in this tab while the payment page is open.
const fields = ["name", "phone", "email"];
function keepDetails() {
  try {
    sessionStorage.setItem("details", JSON.stringify([...fields.map((id) => $(id).value), $("guide").checked]));
  } catch { /* Without storage they are typed again. */ }
}

// Back from a payment page that replaced this one.
function returnFromPayment() {
  const { hash } = window.location;
  if (hash !== "#paid" && hash !== "#not-paid") return;
  try {
    const details = JSON.parse(sessionStorage.getItem("details")) || [];
    fields.forEach((id, index) => { $(id).value = details[index] || ""; });
    $("guide").checked = details[3] === true;
  } catch { /* Shown without them. */ }
  renderTotal();
  $("book").scrollIntoView();
  if (hash === "#paid") finishPayment({ returned: true });
  else notPaid();
}

// A page that was paid for can be opened again, and counts as one purchase.
function trackPurchase({ orderId, amountPaise, currency }) {
  try {
    if (localStorage.getItem("purchase") === orderId) return;
    localStorage.setItem("purchase", orderId);
  } catch { /* Without storage it is counted as usual. */ }
  site.track("Purchase", { value: amountPaise / 100, currency }, orderId);
}

async function finishPayment(payment) {
  document.body.classList.add("bought");
  $("form").hidden = true;
  $("done").hidden = false;
  $("done-title").textContent = "Checking your payment…";
  $("done").focus();
  try {
    const result = await post("/api/payments/verify", {
      razorpay_order_id: payment.razorpay_order_id,
      razorpay_payment_id: payment.razorpay_payment_id,
      razorpay_signature: payment.razorpay_signature,
      returned: payment.returned,
    });
    trackPurchase(result);
    $("done-title").textContent = "Your booking is confirmed";
    $("done-text").textContent = `Thank you, we have received your payment of ${money(result.amountPaise)} for the Reiki Level 1 Initiation. Our team will contact you on ${$("phone").value.trim() || "your phone number"} or ${$("email").value.trim() || "your email"} to agree your session time.${result.guideBookPath ? " Please download your guide book now and keep it." : ""}`;
    $("done-note").textContent = `Booking reference: ${result.orderId}. Please take a screenshot of this page to keep it.`;
    if (result.guideBookPath) {
      $("done-guide").href = result.guideBookPath;
      $("done-guide").hidden = false;
    }
  } catch {
    $("done-title").textContent = "We are still checking your payment";
    $("done-text").textContent = "If money left your account, please don't pay again. Contact us and we will check it.";
    $("done-note").textContent = payment.razorpay_payment_id ? `Payment ID: ${payment.razorpay_payment_id}` : "";
  }
}

function showPrices() {
  const { offerPrice, regularPrice } = offer;
  for (const element of document.querySelectorAll("[data-price]")) element.textContent = money(offerPrice);
  for (const element of document.querySelectorAll("[data-was]")) {
    if (regularPrice) element.textContent = money(regularPrice);
    (element.closest(".was") || element).hidden = !regularPrice;
  }
  for (const element of document.querySelectorAll("[data-save]")) {
    element.hidden = !regularPrice;
    if (regularPrice) element.textContent = `You save ${money(regularPrice - offerPrice)}`;
  }
  for (const element of document.querySelectorAll("[data-offer]")) element.hidden = !regularPrice;
  for (const element of document.querySelectorAll("[data-regular]")) element.hidden = Boolean(regularPrice) && !element.closest(".bar");
  $("bar-total").textContent = money(offerPrice);
  startCountdown();
}

// Counts down this visit's five minutes at the offer price. Afterwards nothing of it shows.
let countdown = 0;
function startCountdown() {
  clearInterval(countdown);
  const running = Boolean(offer.offerEndsAt);
  const long = document.querySelectorAll('[data-timer=""]');
  for (const element of [...long, $("strip"), $("bar-timer")]) element.hidden = !running;
  document.querySelector(".bar [data-regular]").hidden = running;
  if (!running) return;
  const end = offer.offerEndsAt;
  const ahead = offer.now - Date.now();
  for (const element of long) {
    element.replaceChildren(Object.assign(document.createElement("p"), { textContent: `${money(offer.offerPrice)} on this visit for` }));
    const row = Object.assign(document.createElement("div"), { ariaHidden: "true" });
    for (const name of ["minutes", "seconds"]) {
      const cell = document.createElement("span");
      cell.append(document.createElement("b"), name);
      row.append(cell);
    }
    element.append(row);
  }
  const tick = () => {
    const left = Math.ceil((end - Date.now() - ahead) / 1000);
    if (left <= 0) {
      clearInterval(countdown);
      endOffer();
      return;
    }
    const parts = [Math.floor(left / 60), left % 60].map((part) => String(part).padStart(2, "0"));
    for (const element of long) {
      element.querySelectorAll("b").forEach((cell, index) => {
        if (cell.textContent === parts[index]) return;
        cell.textContent = parts[index];
        if (!calm.matches) cell.animate([{ transform: "translateY(-35%)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 260, easing: "ease-out" });
      });
    }
    for (const element of document.querySelectorAll('[data-timer="short"]')) element.textContent = parts.join(":");
  };
  countdown = setInterval(tick, 1000);
  tick();
}

// The server decides the price, so the page asks it again. The customer's details stay filled in.
async function endOffer() {
  try {
    const next = await loadOffer();
    if (!next.service) throw new Error();
    const before = offer.offerPrice;
    offer = next;
    showPrices();
    renderTotal();
    if (offer.regularPrice) return;
    const again = Object.assign(document.createElement("a"), { href: window.location.pathname + window.location.search, textContent: `Open the page again for ${money(before)}` });
    $("over").replaceChildren(`Your 5 minutes are over, so Level 1 is now ${money(offer.offerPrice)}. `, again, ".");
  } catch {
    setTimeout(endOffer, 5000);
  }
}

async function start() {
  try {
    offer = await loadOffer();
  } catch {
    document.body.classList.replace("pricing", "unpriced");
    showWhatsapp();
    return;
  }
  const { service } = offer;
  renderHealers(offer.healers);
  if (service) {
    showPrices();
    if (offer.currency !== "INR") {
      document.body.classList.add("abroad");
      for (const element of document.querySelectorAll("[data-abroad]")) element.textContent = element.dataset.abroad;
      $("phone").placeholder = "+1 555 123 4567";
    }
    document.body.classList.remove("pricing");
  } else {
    document.body.classList.replace("pricing", "unpriced");
  }
  if (!service || !offer.onlinePaymentReady) {
    showWhatsapp();
    return;
  }
  $("service-name").textContent = service.name;
  $("service-length").textContent = `${service.durationMinutes} minutes`;
  $("guide-field").hidden = offer.guideBookPrice === null;
  $("test-note").hidden = !offer.test;
  $("guide-price").textContent = money(offer.guideBookPrice || 0);
  renderTotal();
  $("guide").addEventListener("change", renderTotal);
  $("form").addEventListener("submit", startPayment);
  $("form").addEventListener("input", () => {
    countStep("LevelOneFormStarted");
    loadRazorpay().catch(() => {}); // Ready by the time Buy now is pressed, which tries again if this fails.
  }, { once: true });
  new IntersectionObserver((entries, observer) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    observer.disconnect();
    countStep("LevelOneFormSeen");
  }).observe($("name"));
  returnFromPayment();
}

// The bottom bar appears once the first button has been scrolled past.
new IntersectionObserver(([entry]) => {
  document.body.classList.toggle("first", entry.isIntersecting);
}).observe(document.querySelector(".hero .cta"));
// The bottom bar and the WhatsApp button would cover the form.
new IntersectionObserver(([entry]) => {
  document.body.classList.toggle("booking", entry.isIntersecting);
}).observe($("book"));
// A browser can bring back an old page as it was left. That counts as opening it again.
window.addEventListener("pageshow", (event) => {
  if (event.persisted && $("over").textContent) window.location.reload();
});
start();
