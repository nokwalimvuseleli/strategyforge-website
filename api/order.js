/* Sends the Coachbooks in a paid order, one email for each book, because together they can be too big for one email. Called twice for most orders: by the thank-you page with { reference }, and by Paystack's webhook
   with { event, data: { reference } }, so the book still goes out if the buyer closes the page.
   Nothing in the request is trusted. The payment is looked up at Paystack every time, so a made-up request does nothing. */
const { randomBytes } = require("crypto");
const nodemailer = require("nodemailer");
const { MAILBOX, transport } = require("./_mail");
const { open } = require("./_list");
const { paidBook } = require("./_book");
const { pick, usd, mode, paystack, signed } = require("./_shop");

/* Every order leaves one small message in this folder of the info@ mailbox. It is the sales record, and it is how the
   website knows that a book has already gone out. */
const FOLDER = "SFF orders", CLAIM = 6 * 60 * 1000;

const note = async (box, subject, text) => {
  const { message } = await nodemailer.createTransport({ streamTransport: true, buffer: true }).sendMail({ from: MAILBOX, to: MAILBOX, subject, text });
  if (!await box.append(FOLDER, message, ["\\Seen"])) throw new Error("append");
};
const notes = async (box, reference) => {
  const lock = await box.getMailboxLock(FOLDER);
  try {
    /* The last few days are read in full as well, because the mail server's search can miss subjects. */
    const found = [], uids = [...new Set([
      ...await box.search({ subject: reference }, { uid: true }) || [],
      ...await box.search({ since: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000) }, { uid: true }) || [],
    ])];
    if (uids.length) for await (const m of box.fetch(uids, { envelope: true, internalDate: true }, { uid: true })) if ((m.envelope.subject || "").includes(reference))
      found.push({ uid: m.uid, subject: m.envelope.subject || "", at: +new Date(m.internalDate) });
    return found.sort((a, b) => a.uid - b.uid);
  } finally { lock.release(); }
};
const drop = async (box, uid) => {
  const lock = await box.getMailboxLock(FOLDER);
  try { await box.messageDelete(uid, { uid: true }); } finally { lock.release(); }
};

/* Two calls can arrive together. Each leaves a claim, and only the oldest fresh claim may send. Returns "sent", "busy" or { uid }. */
const claim = reference => open(async box => {
  await box.mailboxCreate(FOLDER);
  const mine = `Sending ${reference} ${randomBytes(6).toString("hex")}`;
  await note(box, mine, "The website is sending this order. This message goes away by itself.\n");
  const all = await notes(box, reference), me = all.find(n => n.subject === mine);
  if (!me) throw new Error("claim");
  const sent = all.some(n => n.subject.startsWith("Order "));
  const first = all.find(n => n.subject.startsWith("Sending ") && me.at - n.at < CLAIM);
  if (!sent && first.uid === me.uid) return {
    uid: me.uid, warned: all.some(n => n.subject.startsWith("Problem ")),
    done: all.filter(n => n.subject.startsWith("Emailed ")).map(n => n.subject.split(": ")[1]),
  };
  await drop(box, me.uid);
  return sent ? "sent" : "busy";
});

const bookEmail = (order, book, pdf) => ({
  from: { name: "StrategyForge Football", address: MAILBOX }, to: order.email,
  subject: `Your book: ${book.name}`,
  text: `Hi,

Thank you for your order. Your copy of ${book.name} is attached to this email as a PDF.${order.books.length > 1 ? ` You ordered ${order.books.length} books, and each one comes in its own email.` : ""}

It's licensed for you and your team. For a school or club library, reply to this email and we'll quote a licence.

Your order number is ${order.reference}. If anything is wrong with your book or your payment, reply to this email and we'll help.

At checkout you asked us to send your order straight away, and accepted that you can't cancel it for a change of mind once it's sent. You still get a replacement or a refund if a book is faulty, missing or not as described.
Terms: https://www.strategyforgefootball.com/terms
Refunds: https://www.strategyforgefootball.com/refunds

StrategyForge Football
https://www.strategyforgefootball.com/`,
  attachments: [{ filename: book.file, content: pdf, contentType: "application/pdf" }],
});
const names = o => o.books.map(b => b.name).join(", ");
const details = o => `${o.books.length === 1 ? "Coachbook" : "Coachbooks"}: ${names(o) || "Unknown"}\nEmail: ${o.email}\nPrice: $${usd(o.books.length)}, charged as ${o.currency} ${(o.amount / 100).toFixed(2)}\nOrder number: ${o.reference}\nPaid: ${o.paid}${mode() === "test" ? "\nThis was a test. No money was paid." : ""}\n`;
const tell = (subject, text) => transport().sendMail({ from: { name: "StrategyForge website", address: MAILBOX }, to: MAILBOX, subject, text });

const deliver = async order => {
  const mine = await claim(order.reference);
  if (typeof mine === "string") return mine;
  try {
    if (!order.ours) throw Object.assign(new Error("not ours"), { code: "ORDER_UNKNOWN" });
    /* Each book is ticked off as it goes, so a later try sends only the books that are still missing. */
    for (const book of order.books.filter(b => !mine.done.includes(b.name))) {
      await transport().sendMail(bookEmail(order, book, await paidBook(book)));
      const tick = () => open(box => note(box, `Emailed ${order.reference}: ${book.name}`, "The website has emailed this book to the buyer.\n"));
      await tick().catch(tick).catch(e => console.error("order: not ticked off", order.reference, e.code || e.name));
    }
  } catch (e) {
    console.error("order: not sent", order.reference, e.code || e.name, e.responseCode || "");
    /* The owner is told once. The claim is removed, so Paystack's next try can send the rest. */
    await open(async box => {
      if (!mine.warned) {
        await tell("ACTION NEEDED: a paid Coachbook order was not sent in full", `${details(order)}\nThe website will keep trying for up to three days. If "Order ${order.reference}" does not appear in the "${FOLDER}" folder, please check the payment in Paystack and email the missing books yourself. "Emailed" messages in that folder show which ones went out.`);
        await note(box, `Problem ${order.reference}`, details(order));
      }
    }).catch(() => {});
    await open(box => drop(box, mine.uid)).catch(() => {});
    throw e;
  }
  /* Everything is out. A failure from here on must not send it again, so the claim stays until the order is on record. */
  const record = () => open(async box => { await note(box, `Order ${order.reference}: ${names(order)}`, details(order)); await drop(box, mine.uid).catch(() => {}); });
  await record().catch(record).catch(e => console.error("order: not recorded", order.reference, e.code || e.name));
  await tell(`New order: ${names(order)}`, `${details(order)}\nEvery book was emailed to the buyer.`).catch(e => console.error("order: owner not told", e.code || e.name));
  return "sent";
};

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "method" });
  }
  let b;
  try { b = req.body; } catch { b = null; }
  const hook = Boolean(b && b.event), reference = String((hook ? b.data && b.data.reference : b && b.reference) || "");
  /* Paystack also reports other events and payments. They are accepted and ignored, so that it doesn't send them again. */
  if (hook && (b.event !== "charge.success" || !/^SFF-[0-9a-f]{24}$/.test(reference))) return res.status(200).json({ ok: true });
  if (!/^SFF-[0-9a-f]{24}$/.test(reference)) return res.status(400).json({ ok: false, error: "invalid" });
  if (mode() === "off") return res.status(503).json({ ok: false, error: "closed" });

  let p;
  try { p = await paystack(`/transaction/verify/${reference}`); } catch (e) {
    console.error("order: no answer from Paystack", reference, e.code || e.name);
    return e.status === 400 || e.status === 404 ? res.status(404).json({ ok: false, error: "unknown" }) : res.status(502).json({ ok: false, error: "try_again" });
  }
  if (p.reference !== reference) return res.status(404).json({ ok: false, error: "unknown" });
  if (p.status !== "success") return res.status(200).json({ ok: true, state: ["failed", "abandoned", "reversed"].includes(p.status) ? "unpaid" : "waiting" });

  let m = p.metadata;
  if (typeof m === "string") try { m = JSON.parse(m); } catch { m = null; }
  m = m && typeof m === "object" ? m : {};
  const books = pick(m.books) || [];
  const ours = books.length > 0 && p.currency === "ZAR" && Number(p.amount) >= Number(m.amount) && signed(m.sign, reference, m.books, m.email, m.amount);
  const order = { reference, books, ours, email: String(ours ? m.email : p.customer && p.customer.email || "Unknown"), amount: Number(p.amount), currency: p.currency, paid: p.paid_at || "Unknown" };
  try {
    const state = await deliver(order);
    /* Not finished yet: a webhook gets an error, so that Paystack checks again later. */
    return res.status(state === "busy" && hook ? 503 : 200).json({ ok: true, state: state === "busy" ? "sending" : "sent", books: books.map(x => x.name) });
  } catch (e) {
    return res.status(502).json({ ok: false, error: "not_sent" });
  }
};
