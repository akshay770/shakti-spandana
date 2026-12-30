// The Reiki Level 1 landing page for ads. Booking, payment and the Meta Pixel are the same as on the main site.

// One headline per ad: [headline, intro]. Link an ad to https://app.reikishakthi.com/?ad=name, such as ?ad=offer-kn.
// Names ending in -kn are Kannada. Without an intro, the standard one is used.
const INTRO_KN = 'ಕನ್ನಡದಲ್ಲಿ 60 ನಿಮಿಷಗಳ ಲೈವ್ ಆನ್‌ಲೈನ್ ಸೆಷನ್. ದೀಕ್ಷೆ, ಕೈಗಳ ಸ್ಥಾನಗಳು ಮತ್ತು ಸ್ವಯಂ ಅಭ್ಯಾಸದ ಮಾರ್ಗದರ್ಶನ.';
const ADS = {
  beginner: ['New to Reiki? Start with Level 1', 'One live hour online: your Level 1 attunement, the hand positions, and how to practise on your own.'],
  quiet: ['Make space for stillness, one hour at a time', 'Learn a simple self-practice you can return to at home, beginning with your Reiki Level 1 attunement.'],
  kannada: ['ಮನೆಯಿಂದಲೇ ರೇಖಿ ಲೆವೆಲ್ 1 ಕಲಿಯಿರಿ', INTRO_KN],
  offer: ['Reiki Level 1 Initiation'],
  'offer-kn': ['ರೇಖಿ ಲೆವೆಲ್ 1 ದೀಕ್ಷೆ', INTRO_KN],
  'kannada-en': ['Learn Reiki Level 1 in Kannada or English'],
  'kannada-kn': ['ಕನ್ನಡದಲ್ಲಿ ರೇಖಿ ಲೆವೆಲ್ 1 ಕಲಿಯಿರಿ', INTRO_KN],
  hour: ['What happens in the hour'],
  'hour-kn': ['ಒಂದು ಗಂಟೆಯಲ್ಲಿ ಏನಿದೆ?', INTRO_KN],
  hands: ['A practice that stays in your hands'],
  'hands-kn': ['ನಿಮ್ಮ ಕೈಯಲ್ಲೇ ಇರುವ ಅಭ್ಯಾಸ', INTRO_KN],
  home: ['Learn Reiki from your living room'],
  'home-kn': ['ಮನೆಯಲ್ಲೇ ಕುಳಿತು ರೇಖಿ ಲೆವೆಲ್ 1 ಕಲಿಯಿರಿ', INTRO_KN]
};

const $ = (id) => document.getElementById(id);
const rupees = (paise) => `₹${(paise / 100).toLocaleString("en-IN")}`;
const site = window.shaktiSite || { track() {} };
const adParam = new URLSearchParams(window.location.search).get("ad") || "";
const ad = Object.hasOwn(ADS, adParam) ? adParam : "";
let offer = null;
let slotRequest = 0;
let lastOrderId = "";

if (ad) {
  const [headline, intro] = ADS[ad];
  $("headline").textContent = headline;
  if (intro) $("lead").textContent = intro;
  if (intro === INTRO_KN) {
    for (const id of ["headline", "lead"]) $(id).lang = "kn";
    $("headline").style.lineHeight = 1.25;
  }
}

function total() {
  return offer.service.pricePaise + ($("guide").checked ? offer.guideBookPricePaise : 0);
}

function renderTotal() {
  $("total").textContent = $("bar-total").textContent = rupees(total());
  $("pay").textContent = `Pay ${rupees(total())} and book`;
}

function showWhatsapp() {
  const number = site.whatsappNumber || "918523083576";
  const message = `Hello, I'd like to book the Reiki Level 1 Initiation.${ad ? ` (Ref: ${ad})` : ""}`;
  $("ask-link").href = `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
  $("form").hidden = true;
  $("ask").hidden = false;
}

function dateValue(date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

function formatDate(date, options = { weekday: "long", day: "numeric", month: "long" }) {
  return new Intl.DateTimeFormat("en-IN", options).format(date);
}

function formatTime(time) {
  return new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "UTC" })
    .format(new Date(`1970-01-01T${time}:00Z`));
}

// Sessions run Monday to Saturday, up to 60 days ahead, as on the main site.
function renderDates() {
  for (let days = 1; days < 60; days += 1) {
    const date = new Date();
    date.setDate(date.getDate() + days);
    if (date.getDay() !== 0) $("date").add(new Option(formatDate(date), dateValue(date)));
  }
}

async function loadTimes() {
  const request = (slotRequest += 1);
  const box = $("times");
  box.textContent = "Checking times…";
  try {
    const query = new URLSearchParams({ date: $("date").value, serviceId: offer.service.id, healerId: $("healer").value });
    const response = await fetch(`/api/availability?${query}`);
    const result = await response.json();
    if (request !== slotRequest) return;
    if (!response.ok) throw new Error(result.error);
    if (!result.slots.length) {
      box.textContent = "No times are open on this day. Please choose another date.";
      return;
    }
    box.replaceChildren(...result.slots.map((slot) => {
      const label = document.createElement("label");
      const input = Object.assign(document.createElement("input"), { type: "radio", name: "time", value: slot, required: true });
      const text = document.createElement("span");
      text.textContent = formatTime(slot);
      label.append(input, text);
      return label;
    }));
  } catch (error) {
    if (request === slotRequest) box.textContent = error.message || "Times could not be loaded. Please try again.";
  }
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
  const time = document.querySelector('input[name="time"]:checked');
  $("error").textContent = "";
  if (!time) {
    $("error").textContent = "Please choose a time.";
    return;
  }
  const startsAt = `${$("date").value}T${time.value}`;
  button.disabled = true;
  try {
    await loadRazorpay();
    const order = await post("/api/checkout", {
      customer: { name: $("name").value, email: $("email").value, phone: $("phone").value },
      booking: { serviceId: offer.service.id, healerId: Number($("healer").value), startsAt },
      guideBook: $("guide").checked,
      ad,
      previousOrderId: lastOrderId,
    });
    lastOrderId = order.internalOrderId;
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
        finishPayment(result, startsAt);
      },
      modal: {
        ondismiss: () => {
          if (paid) return;
          button.disabled = false;
          $("error").textContent = "Payment was not completed, so nothing is booked yet. You can try again.";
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

async function finishPayment(payment, startsAt) {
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
    site.track("Purchase", { value: result.amountPaise / 100, currency: "INR" }, result.orderId);
    const when = `${formatDate(new Date(`${startsAt.slice(0, 10)}T12:00:00`))}, ${formatTime(startsAt.slice(11))}`;
    if (result.status === "paid") {
      $("done-title").textContent = "Your session is booked";
      $("done-text").textContent = `Reiki Level 1 with ${$("healer").selectedOptions[0].text}, ${when}.`;
    } else {
      $("done-title").textContent = "Payment received";
      $("done-text").textContent = `The time you chose (${when}) needs to be confirmed by us. We will contact you shortly.`;
    }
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
    showWhatsapp();
    return;
  }
  const { service, healers } = offer;
  if (service) {
    for (const element of document.querySelectorAll("[data-price]")) element.textContent = rupees(service.pricePaise);
    $("bar-total").textContent = rupees(service.pricePaise);
    if (service.imagePath) {
      // The session's own photo from Admin, once it has loaded.
      const photo = new Image();
      photo.onload = () => { document.querySelector(".hero > figure").style.backgroundImage = `url("${encodeURI(service.imagePath)}")`; };
      photo.src = service.imagePath;
    }
  }
  if (!service || !healers.length || !offer.onlinePaymentReady) {
    showWhatsapp();
    return;
  }
  $("service-name").textContent = service.name;
  $("service-length").textContent = `${service.durationMinutes} minutes`;
  for (const healer of healers) $("healer").add(new Option(healer.name, healer.id));
  $("guide-field").hidden = !offer.guideBookPricePaise;
  $("guide-price").textContent = rupees(offer.guideBookPricePaise || 0);
  renderDates();
  renderTotal();
  loadTimes();
  $("healer").addEventListener("change", loadTimes);
  $("date").addEventListener("change", loadTimes);
  $("guide").addEventListener("change", renderTotal);
  $("form").addEventListener("submit", startPayment);
}

// The bottom bar and the WhatsApp button would cover the form.
new IntersectionObserver(([entry]) => {
  document.body.classList.toggle("booking", entry.isIntersecting);
}).observe($("book"));
start();
