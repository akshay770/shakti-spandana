// Shared by every page: the Meta Pixel and the floating WhatsApp button.
// Both read their IDs from /site-config.js, which the server fills from environment variables.
(() => {
  const config = window.shaktiSite || {};
  const whatsappMessage = "REIKI";

  function whatsappUrl() {
    return config.whatsappNumber
      ? `https://wa.me/${config.whatsappNumber}?text=${encodeURIComponent(whatsappMessage)}`
      : "";
  }

  // Loads the Pixel the same way Meta's snippet does, without an inline script (the page's CSP forbids those).
  if (config.pixelId) {
    const fbq = function fbq(...args) {
      if (fbq.callMethod) fbq.callMethod(...args);
      else fbq.queue.push(args);
    };
    fbq.push = fbq;
    fbq.loaded = true;
    fbq.version = "2.0";
    fbq.queue = [];
    window.fbq = window.fbq || fbq;
    window._fbq = window._fbq || window.fbq;
    const script = document.createElement("script");
    script.async = true;
    script.src = "https://connect.facebook.net/en_US/fbevents.js";
    document.head.append(script);
    window.fbq("init", config.pixelId);
    window.fbq("track", "PageView");
  }

  // eventID lets Meta drop a duplicate, for example a Purchase sent twice for one order.
  function track(event, params = {}, eventId = "") {
    if (!config.pixelId || !window.fbq) return;
    window.fbq("track", event, params, eventId ? { eventID: eventId } : {});
  }

  function addWhatsappButton() {
    const url = whatsappUrl();
    if (!url || document.querySelector(".whatsapp-float")) return;
    const link = document.createElement("a");
    link.className = "whatsapp-float";
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener";
    link.dataset.i18nAria = "whatsappChat";
    link.setAttribute("aria-label", "Chat with us on WhatsApp");
    link.innerHTML = '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 3.5A12.4 12.4 0 0 0 5.3 22.2L3.6 28.4l6.4-1.7A12.4 12.4 0 1 0 16 3.5zm0 22.6c-1.9 0-3.7-.5-5.3-1.4l-.4-.2-3.8 1 1-3.7-.2-.4A10.3 10.3 0 1 1 16 26.1zm5.6-7.7c-.3-.2-1.8-.9-2.1-1s-.5-.2-.7.2-.8 1-1 1.2-.4.2-.7.1a8.4 8.4 0 0 1-4.2-3.7c-.3-.5.3-.5.9-1.6.1-.2 0-.4 0-.5l-1-2.3c-.2-.6-.5-.5-.7-.5h-.6c-.2 0-.5.1-.8.4s-1 1-1 2.5 1.1 2.9 1.2 3.1 2.1 3.2 5.1 4.5c1.9.8 2.6.9 3.6.7.6-.1 1.8-.7 2-1.4s.3-1.3.2-1.4-.2-.2-.5-.3z"/></svg>';
    document.body.append(link);
  }

  // Every WhatsApp link counts as a Contact, the floating button and any other.
  document.addEventListener("click", (event) => {
    if (event.target.closest('a[href^="https://wa.me/"]')) track("Contact", { method: "whatsapp" });
  });

  window.shaktiSite = { ...config, whatsappUrl, track };
  addWhatsappButton();
})();
