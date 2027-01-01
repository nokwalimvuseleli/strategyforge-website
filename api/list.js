/* Gives the sign-up list, as CSV, to the private Google Sheet "Data base for SFF" and to nobody else.
   The sheet holds the secret key. Only the key's fingerprint is here, and the key cannot be worked out from it. */
const { createHash, timingSafeEqual } = require("crypto");
const { read } = require("./_list");

const KEY_SHA256 = "916904237f31d2963fd78341fa69a27c439d0757be27ce41c37d12fe2b37e13d";

/* The form no longer asks for a number, but the column stays for the people who gave one.
   Grouping the digits keeps a spreadsheet from turning the number into a sum and dropping its + or its first 0. */
const phone = v => {
  const d = v.replace(/\D/g, "");
  return (v.startsWith("+") ? "+" : "") + [d.slice(0, -7), d.slice(-7, -4), d.slice(-4)].filter(Boolean).join(" ");
};
const csv = v => `"${v.replace(/"/g, '""')}"`;

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex");
  const key = createHash("sha256").update(String(req.query.key || "")).digest();
  if (req.method !== "GET" || !timingSafeEqual(key, Buffer.from(KEY_SHA256, "hex"))) return res.status(404).send("Not found");
  try {
    const rows = (await read()).map(p => [p.name, p.club, p.email, phone(p.phone), p.at.slice(0, 10)]);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    return res.status(200).send([["Name", "Club", "Email address", "Cellphone number", "Signed up"], ...rows].map(r => r.map(csv).join(",")).join("\n") + "\n");
  } catch (e) {
    console.error("list: failed", e.code || e.name, e.authenticationFailed ? "login" : "");
    return res.status(503).send("Try again later");
  }
};
