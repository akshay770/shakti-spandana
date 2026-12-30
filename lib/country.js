// Works out which country a visitor is in from their address, using a database installed with the site.
// Nothing about the visitor is sent anywhere.
const fs = require("node:fs");
const net = require("node:net");
const { Reader } = require("mmdb-lib");

const internal = new net.BlockList();
for (const [address, prefix] of [["10.0.0.0", 8], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.168.0.0", 16]]) {
  internal.addSubnet(address, prefix, "ipv4");
}
for (const [address, prefix] of [["::1", 128], ["fc00::", 7], ["fe80::", 10]]) internal.addSubnet(address, prefix, "ipv6");

function cleanAddress(value) {
  const address = String(value || "").trim().replace(/^::ffff:(?=\d+\.)/i, "");
  return net.isIP(address) ? address : null;
}

const isInternal = (address) => internal.check(address, net.isIPv6(address) ? "ipv6" : "ipv4");

// Behind the reverse proxy, the connection comes from the proxy and the visitor's address is in X-Forwarded-For.
// A proxy adds to the end of that list, so the last outside address is the one a visitor cannot make up.
function visitorAddress(req) {
  const direct = cleanAddress(req.socket.remoteAddress);
  if (!direct || !isInternal(direct)) return direct;
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",").map(cleanAddress).filter(Boolean);
  return forwarded.reverse().find((address) => !isInternal(address)) || direct;
}

let reader = null;
try {
  reader = new Reader(fs.readFileSync(require.resolve("@ip-location-db/geo-whois-asn-country-mmdb/geo-whois-asn-country.mmdb")));
} catch (error) {
  console.error(`Visitor countries are unknown, so everyone sees rupees: ${error.message}`);
}

// A two-letter country code such as "IN", or null when it is not known.
function visitorCountry(req) {
  const address = visitorAddress(req);
  const found = reader && address && !isInternal(address) ? reader.get(address) : null;
  return (found && found.country_code) || null;
}

module.exports = { visitorAddress, visitorCountry };
