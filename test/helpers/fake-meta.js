// Preloaded by checkout.test.js: answers Conversions API calls and keeps them in a file, so nothing reaches Meta.
const fs = require("node:fs");
const realFetch = globalThis.fetch;

globalThis.fetch = async (input, options = {}) => {
  const url = new URL(String(input));
  if (url.hostname !== "graph.facebook.com") return realFetch(input, options);
  const reply = (status, body) => new Response(JSON.stringify(body), { status });
  const { data, access_token: token } = JSON.parse(options.body);
  if (fs.existsSync(`${process.env.FAKE_META_FILE}.down`)) throw new TypeError("fetch failed");
  if (token !== "fake-meta-token") return reply(400, { error: { code: 190, message: "Invalid OAuth access token." } });
  fs.appendFileSync(process.env.FAKE_META_FILE, `${JSON.stringify({ path: url.pathname, ...data[0] })}\n`);
  return reply(200, { events_received: data.length });
};
