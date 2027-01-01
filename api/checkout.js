/* GET tells the page whether the shop is open and the price of one book in rand. POST starts one payment for the whole cart and returns its address.
   The books go out from order.js, and only after Yoco confirms the payment. */
const { MAILBOX, okEmail, line, tooMany, address } = require("./_mail");
const { ready } = require("./_book");
const { pick, mode, zar, start } = require("./_shop");

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "GET") return res.status(200).json({ mode: mode(), zar: mode() === "off" ? null : await zar(1) });
  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ ok: false, error: "method" });
  }
  let b;
  try { b = req.body; } catch { b = null; }
  if (!/^application\/json/i.test(req.headers["content-type"] || "") || !b || typeof b !== "object")
    return res.status(400).json({ ok: false, error: "invalid" });
  const books = pick(b.books), email = line(b.email, 254);
  if (!Array.isArray(b.books) || !books || !okEmail(email)) return res.status(400).json({ ok: false, error: "invalid" });
  /* The buyer ticks a box: send the books at once, and accept the terms and the refund policy. */
  if (b.agreed !== true) return res.status(400).json({ ok: false, error: "not_agreed" });
  if (mode() === "test" && email.toLowerCase() !== MAILBOX) return res.status(403).json({ ok: false, error: "test_only" });
  if (tooMany(address(req))) return res.status(429).json({ ok: false, error: "busy" });

  const slugs = b.books.join(",");
  try {
    /* Never take money for a book that can't be sent. */
    await ready(books);
    /* Checked only now, so that new books can be filed and checked before payments open. */
    if (mode() === "off") return res.status(503).json({ ok: false, error: "closed" });
    const url = await start({ slugs, books, email, amount: await zar(books.length) * 100 });
    return res.status(200).json({ ok: true, url });
  } catch (e) {
    console.error("checkout: failed", slugs, e.code || e.name);
    return res.status(502).json({ ok: false, error: "unavailable" });
  }
};
