/* Shared by the website forms: emails each one to the info@ mailbox, sent from that same mailbox.
   A form can also send an email to the person who filled it in.
   Needs one environment variable, MAIL_PASSWORD (the info@ mailbox password). Never put it in this repository.
   The leading underscore keeps this file from becoming a public address of its own. */
const nodemailer = require("nodemailer");

const MAILBOX = "info@strategyforgefootball.com";
const okEmail = v => /^[^\s@<>,;:"()\[\]\\]+@[^\s@<>,;:"()\[\]\\]+\.[^\s@<>,;:"()\[\]\\]+$/.test(v);
const line = (v, max) => String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max);

/* Slows down repeat senders. Kept in memory, so it is a light brake and not a hard limit. */
const recent = new Map(), WINDOW = 10 * 60 * 1000, MAX = 5;
const tooMany = ip => {
  const now = Date.now();
  if (recent.size > 1000) recent.clear();
  const hits = (recent.get(ip) || []).filter(t => now - t < WINDOW);
  hits.push(now);
  recent.set(ip, hits);
  return hits.length > MAX;
};

const transport = () => nodemailer.createTransport({
  host: "mail.spacemail.com", port: 465, secure: true,
  auth: { user: MAILBOX, pass: process.env.MAIL_PASSWORD },
  connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 8000,
});
const address = req => String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();

/* Wraps one form. read(body) returns null when the details are not valid, or else the emails to send:
   owner(delivered) is the email to the info@ mailbox, and visitor(), if given, makes the email that is sent to the person first.
   save, if given, stores the details while the visitor email is sent.
   A failed visitor email never loses the sign-up: the owner is still told, with delivered set to false. */
module.exports = { MAILBOX, okEmail, line, transport, tooMany, address, handler: (form, read) => async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "method" });
  }
  let b;
  try { b = req.body; } catch { b = null; }
  /* Only JSON is accepted, so other websites cannot post here from a visitor's browser. */
  if (!/^application\/json/i.test(req.headers["content-type"] || "") || !b || typeof b !== "object")
    return res.status(400).json({ ok: false, error: "invalid" });
  /* Hidden field: people never see it, bots fill it in. */
  if (b.website) return res.status(200).json({ ok: true });

  const mails = read(b);
  if (!mails) return res.status(400).json({ ok: false, error: "invalid" });

  if (!process.env.MAIL_PASSWORD) {
    console.error(`${form}: MAIL_PASSWORD is not set`);
    return res.status(503).json({ ok: false, error: "not_configured" });
  }
  if (tooMany(address(req)))
    return res.status(429).json({ ok: false, error: "busy" });

  const failed = e => console.error(`${form}: send failed`, e.code || "", e.responseCode || "");
  const post = transport();
  const send = async () => {
    if (!mails.visitor) return false;
    try {
      await post.sendMail({ from: { name: "StrategyForge Football", address: MAILBOX }, ...await mails.visitor() });
      return true;
    } catch (e) { failed(e); return false; }
  };
  const [delivered] = await Promise.all([send(), mails.save ? mails.save() : null]);
  try {
    await post.sendMail({ from: { name: "StrategyForge website", address: MAILBOX }, to: MAILBOX, ...mails.owner(delivered) });
  } catch (e) {
    failed(e);
    if (!delivered) return res.status(502).json({ ok: false, error: e.code === "EAUTH" ? "mailbox_login" : "mail_server" });
  }
  return res.status(200).json(mails.visitor ? { ok: true, delivered } : { ok: true });
} };
