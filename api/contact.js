/* Contact form: emails each enquiry to the info@ mailbox, sent from that same mailbox.
   Needs one environment variable, MAIL_PASSWORD (the info@ mailbox password). Never put it in this repository. */
const nodemailer = require("nodemailer");

const MAILBOX = "info@strategyforgefootball.com";
const TOPICS = {
  coaching: "1-on-1 coaching call",
  report: "Custom opposition report",
  workshop: "Team or school workshop",
  licence: "School or club licence",
  partner: "Partnership or sponsorship",
  other: "Something else",
};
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

module.exports = async (req, res) => {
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

  const name = line(b.name, 100), email = line(b.email, 254), org = line(b.org, 150);
  const topic = Object.hasOwn(TOPICS, b.topic) ? TOPICS[b.topic] : TOPICS.other;
  const message = String(b.message ?? "").trim();
  if (!name || !okEmail(email) || !message || message.length > 5000)
    return res.status(400).json({ ok: false, error: "invalid" });

  if (!process.env.MAIL_PASSWORD) {
    console.error("contact: MAIL_PASSWORD is not set");
    return res.status(503).json({ ok: false, error: "not_configured" });
  }
  if (tooMany(String(req.headers["x-forwarded-for"] || "").split(",")[0].trim()))
    return res.status(429).json({ ok: false, error: "busy" });

  try {
    await nodemailer.createTransport({
      host: "mail.spacemail.com", port: 465, secure: true,
      auth: { user: MAILBOX, pass: process.env.MAIL_PASSWORD },
      connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 8000,
    }).sendMail({
      from: { name: "StrategyForge website", address: MAILBOX },
      to: MAILBOX,
      replyTo: { name, address: email },
      subject: `Website enquiry: ${topic} (${name})`,
      text: `Name: ${name}\nEmail: ${email}\nAbout: ${topic}\nClub, school or organisation: ${org || "Not given"}\n\n${message}\n\n--\nSent from the contact form on strategyforgefootball.com. Reply to this email to answer ${name}.`,
    });
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error("contact: send failed", e.code || "", e.responseCode || "");
    return res.status(502).json({ ok: false, error: e.code === "EAUTH" ? "mailbox_login" : "mail_server" });
  }
};
