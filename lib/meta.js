// Reports landing page purchases to Meta from the server (the Conversions API). The browser's Pixel reports the same
// purchase with the same event ID, and Meta counts the two as one. No name, email or phone number is sent.
const endpoint = "https://graph.facebook.com/v26.0";

// What Meta needs to match a purchase to an ad: its own two cookies, the address and the browser.
function visitDetails(req, address) {
  const cookies = Object.fromEntries((req.headers.cookie || "").split(";").map((part) => part.trim().split(/=(.*)/s).slice(0, 2)));
  const metaCookie = (name) => (/^fb\.\d\.\d+\.[\w.-]{1,500}$/.test(cookies[name] || "") ? cookies[name] : undefined);
  return {
    client_ip_address: address || undefined,
    client_user_agent: String(req.headers["user-agent"] || "unknown").slice(0, 500),
    fbp: metaCookie("_fbp"),
    fbc: metaCookie("_fbc"),
  };
}

async function sendMetaEvent({ token, pixelId }, event) {
  const response = await fetch(`${endpoint}/${pixelId}/events`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ data: [{ action_source: "website", ...event }], access_token: token }),
    signal: AbortSignal.timeout(10000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.events_received) {
    const error = new Error(result.error?.error_user_msg || result.error?.message || `Meta answered ${response.status}.`);
    error.refused = Boolean(result.error);
    throw error;
  }
}

module.exports = { sendMetaEvent, visitDetails };
