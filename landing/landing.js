// The Reiki Level 1 landing page for ads. Payment and the Meta Pixel are the same as on the main site.

// One headline per ad, to match its picture. Link an ad to https://app.reikishakthi.com/?ad=name, such as ?ad=recharge.
// The US ads add -us to the name, which shows the same headline. The Kannada ads add -kn. The full name is kept with the order.
const ADS = {
  recharge: "Your phone recharges in an hour. Learn Reiki in one.",
  "just-hands": "Reiki needs no equipment. Just these.",
  meeting: "Finally, a meeting for you: Reiki.",
  "since-1922": "Reiki began in Japan in 1922. Yours can begin in an hour.",
  "first-stamp": "Every Reiki journey starts with one stamp.",
  suitcase: "Learn Reiki. Leave the suitcase.",
};

const INTRO_KN = "ಕನ್ನಡದಲ್ಲಿ 60 ನಿಮಿಷಗಳ ಲೈವ್ ಆನ್‌ಲೈನ್ ಸೆಷನ್. ದೀಕ್ಷೆ, ಕೈಗಳ ಸ್ಥಾನಗಳು ಮತ್ತು ಸ್ವಯಂ ಅಭ್ಯಾಸದ ಮಾರ್ಗದರ್ಶನ.";
const ADS_KN = {
  recharge: "ಫೋನ್ ಚಾರ್ಜ್ ಆಗಲು ಒಂದು ಗಂಟೆ. ರೇಖಿ ಕಲಿಯಲೂ ಒಂದೇ ಗಂಟೆ.",
  "just-hands": "ರೇಖಿಗೆ ಉಪಕರಣ ಬೇಡ. ಈ ಕೈಗಳೇ ಸಾಕು.",
  meeting: "ಕೊನೆಗೂ ನಿಮಗಾಗಿ ಒಂದು ಮೀಟಿಂಗ್: ರೇಖಿ.",
  "since-1922": "ರೇಖಿ ಶುರುವಾದದ್ದು 1922ರಲ್ಲಿ, ಜಪಾನ್‌ನಲ್ಲಿ. ನಿಮ್ಮದು ಒಂದೇ ಗಂಟೆಯಲ್ಲಿ.",
  "first-stamp": "ಪ್ರತಿ ರೇಖಿ ಪಯಣವೂ ಒಂದು ಮುದ್ರೆಯಿಂದ ಶುರು.",
  suitcase: "ರೇಖಿ ಕಲಿಯಿರಿ. ಸೂಟ್‌ಕೇಸ್ ಬೇಡ.",
};

const $ = (id) => document.getElementById(id);
// Prices come from the server in paise or cents: rupees in India, dollars elsewhere.
const money = (amount) => (offer.currency === "USD" ? `$${(amount / 100).toLocaleString("en-US")}` : `₹${(amount / 100).toLocaleString("en-IN")}`);
const site = window.shaktiSite || { track() {} };
const adParam = new URLSearchParams(window.location.search).get("ad") || "";
const angle = adParam.replace(/-(us|kn)$/, "");
const ad = Object.hasOwn(ADS, angle) ? adParam : "";
const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
let offer = null;

const introEnglish = $("lead").textContent;
function showHeadline(kannada) {
  if (!ad) return;
  $("headline").textContent = (kannada ? ADS_KN : ADS)[angle];
  $("lead").textContent = kannada ? INTRO_KN : introEnglish;
  for (const id of ["headline", "lead"]) $(id).lang = kannada ? "kn" : "en";
  $("headline").style.lineHeight = kannada ? 1.25 : "";
}
showHeadline(ad.endsWith("-kn"));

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

function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = resolve;
    script.onerror = () => {
      script.remove();
      reject(new Error("The payment window could not load. Check your connection and try again."));
    };
    document.head.append(script);
  });
}

async function post(url, body) {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

async function startPayment(event) {
  event.preventDefault();
  const button = $("pay");
  $("error").textContent = "";
  button.disabled = true;
  try {
    await loadRazorpay();
    const order = await post("/api/checkout", {
      customer: { name: $("name").value, email: $("email").value, phone: $("phone").value },
      levelOne: { guideBook: $("guide").checked, ad, currency: offer.currency },
    });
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
          $("error").textContent = "Payment was not completed, so nothing has been bought yet. You can try again.";
        },
      },
    });
    site.track("InitiateCheckout", { value: order.amount / 100, currency: order.currency, content_category: "reiki_level_1", content_name: ad || "direct" });
    payment.open();
  } catch (error) {
    $("error").textContent = error.message || "Something went wrong. Please try again.";
    button.disabled = false;
  }
}

async function finishPayment(payment) {
  $("form").hidden = true;
  $("done").hidden = false;
  $("done-title").textContent = "Checking your payment…";
  $("done").focus();
  try {
    const result = await post("/api/payments/verify", {
      razorpay_order_id: payment.razorpay_order_id,
      razorpay_payment_id: payment.razorpay_payment_id,
      razorpay_signature: payment.razorpay_signature,
    });
    site.track("Purchase", { value: result.amountPaise / 100, currency: result.currency }, result.orderId);
    $("done-title").textContent = "Thank you, your payment is received";
    $("done-text").textContent = offer.currency === "USD"
      ? "Now message us on WhatsApp, or email reikishakthi01@gmail.com, to choose your session time."
      : "Now message us on WhatsApp to choose your session time.";
    $("done-time").href = whatsappLink(`Hello, I have paid for the Reiki Level 1 Initiation. I'd like to choose my session time. Booking reference: ${result.orderId}`);
    $("done-time").hidden = false;
    $("done-note").textContent = `Booking reference: ${result.orderId}`;
    if (result.guideBookPath) {
      $("done-guide").href = result.guideBookPath;
      $("done-guide").hidden = false;
    }
  } catch {
    $("done-title").textContent = "We are still checking your payment";
    $("done-text").textContent = "If money left your account, please don't pay again. Contact us with the payment ID below.";
    $("done-note").textContent = `Payment ID: ${payment.razorpay_payment_id}`;
  }
}

async function start() {
  try {
    const response = await fetch("/api/level-1");
    if (!response.ok) throw new Error();
    offer = await response.json();
  } catch {
    document.body.classList.replace("pricing", "unpriced");
    showWhatsapp();
    return;
  }
  const { service } = offer;
  renderHealers(offer.healers);
  if (service) {
    for (const element of document.querySelectorAll("[data-price]")) element.textContent = money(offer.offerPrice);
    for (const element of document.querySelectorAll("[data-was]")) {
      if (offer.regularPrice) element.textContent = money(offer.regularPrice);
      element.parentElement.hidden = !offer.regularPrice;
    }
    $("bar-total").textContent = money(offer.offerPrice);
    if (offer.currency !== "INR") {
      document.body.classList.add("abroad");
      showHeadline(false); // No Kannada abroad.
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
  $("guide-field").hidden = !offer.guideBookPrice;
  $("guide-price").textContent = money(offer.guideBookPrice || 0);
  renderTotal();
  $("guide").addEventListener("change", renderTotal);
  $("form").addEventListener("submit", startPayment);
}

// The bottom bar and the WhatsApp button would cover the form.
new IntersectionObserver(([entry]) => {
  document.body.classList.toggle("booking", entry.isIntersecting);
}).observe($("book"));
start();
