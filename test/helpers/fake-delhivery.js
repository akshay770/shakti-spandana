// Preloaded by checkout.test.js: answers Delhivery calls so no real shipment is ever created.
const realFetch = globalThis.fetch;
let waybill = 1000;

globalThis.fetch = async (input, options = {}) => {
  const url = new URL(String(input));
  if (!url.hostname.endsWith("delhivery.com")) return realFetch(input, options);
  const reply = (status, body) => new Response(JSON.stringify(body), { status });
  const token = url.hostname.startsWith("staging") ? "fake-test-token" : "fake-token";
  if (options.headers.Authorization !== `Token ${token}`) return new Response("Login or API Key Required", { status: 401 });
  if (url.pathname.includes("pin-codes")) {
    const pin = url.searchParams.get("filter_codes");
    return reply(200, { delivery_codes: pin === "999999" ? [] : [{ postal_code: { pin: Number(pin), pre_paid: "Y" } }] });
  }
  const { shipments, pickup_location: pickup } = JSON.parse(options.body.get("data"));
  if (/[&#%;\\]/.test(JSON.stringify(shipments))) return reply(200, { success: false, rmk: "Bad characters" });
  if (pickup.name !== "Main Store") {
    return reply(200, { success: false, packages: [{ status: "Fail", waybill: "", remarks: ["ClientWarehouse matching query does not exist."] }] });
  }
  return reply(200, { success: true, packages: [{ status: "Success", waybill: String((waybill += 1)), remarks: [""] }] });
};
