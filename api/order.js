/* Sends the Coachbooks in a paid order, one email for each book, because together they can be too big for one email.
   Yoco calls this address when a payment goes through (a webhook), and that call sends the books. Yoco calls again later if it gets an error.
   The thank-you page also calls it, with { reference }, only to ask whether the books have gone out.
   With Paystack, either call sends the books, and the payment is looked up at Paystack every time. */
const { randomBytes } = require("crypto");
const nodemailer = require("nodemailer");
const { MAILBOX, transport } = require("./_mail");
const { open } = require("./_list");
const { paidBook } = require("./_book");
const { pick, usd, mode, provider, paystack, signed, isReference } = require("./_shop");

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
    /* The owner is told once. The claim is removed, so the next webhook call can send the rest. */
    await open(async box => {
      if (!mine.warned) {
        await tell("ACTION NEEDED: a paid Coachbook order was not sent in full", `${details(order)}\nThe website will keep trying for about a day. If "Order ${order.reference}" does not appear in the "${FOLDER}" folder, please check the payment in ${provider()} and email the missing books yourself. "Emailed" messages in that folder show which ones went out.`);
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
  b = b && typeof b === "object" ? b : {};
  if (mode() === "off") return res.status(503).json({ ok: false, error: "closed" });
  return provider() === "Yoco" ? (b.type ? yocoPaid : yocoState)(req, res, b) : paystackOrder(req, res, b);
};

const answer = async (res, order, hook) => {
  try {
    const state = await deliver(order);
    /* Not finished yet: a webhook gets an error, so that it is sent again later. */
    return res.status(state === "busy" && hook ? 503 : 200).json({ ok: true, state: state === "busy" ? "sending" : "sent", books: order.books.map(x => x.name) });
  } catch (e) {
    return res.status(502).json({ ok: false, error: "not_sent" });
  }
};

/* Yoco's call. It counts only if it came to our secret address, and the order in it must carry our own signature. */
const yocoPaid = async (req, res, b) => {
  if (!signed(req.query && req.query.from, "webhook")) return res.status(401).json({ ok: false, error: "unknown" });
  const p = b.payload && typeof b.payload === "object" ? b.payload : {}, m = p.metadata && typeof p.metadata === "object" ? p.metadata : {};
  const pretend = [p.mode, p.processingMode, b.mode].includes("test");
  /* Yoco reports every payment on the account. Anything else is accepted and ignored, so that it isn't sent again. */
  if (b.type !== "payment.succeeded" || pretend !== (mode() === "test")) return res.status(200).json({ ok: true });
  const reference = String(m.reference || ""), books = pick(m.books) || [];
  const ours = isReference(reference) && books.length > 0 && p.currency === "ZAR" && Number(p.amount) >= Number(m.amount) && signed(m.sign, reference, m.books, m.email, m.amount);
  if (!ours) {
    /* An online payment that is not one of our orders, or one that was changed. The owner is told and nothing is sent. */
    console.error("order: payment does not match an order", String(p.id || ""));
    if (m.checkoutId || m.reference) await tell("ACTION NEEDED: a Yoco payment did not match a Coachbook order", `The website sent no books for this payment.\n\nYoco payment: ${p.id || "Unknown"}\nAmount: ${p.currency || ""} ${(Number(p.amount) / 100).toFixed(2)}\nOrder number: ${reference || "None"}\n\nIf it was for Coachbooks, please look it up in Yoco and email the books yourself. If you took it another way, such as with a payment link, there is nothing to do.\n`).catch(() => {});
    return res.status(200).json({ ok: true });
  }
  return answer(res, { reference, books, ours, email: String(m.email), amount: Number(p.amount), currency: p.currency, paid: p.createdDate || b.createdDate || "Unknown" }, true);
};

/* The thank-you page's question. The messages in the orders folder show how far the order is. */
const yocoState = async (req, res, b) => {
  const reference = String(b.reference || "");
  if (!isReference(reference)) return res.status(404).json({ ok: false, error: "unknown" });
  try {
    const all = await open(async box => { await box.mailboxCreate(FOLDER); return notes(box, reference); });
    const done = all.find(n => n.subject.startsWith("Order "));
    return res.status(200).json(done ? { ok: true, state: "sent", books: done.subject.split(": ").slice(1).join(": ").split(", ") } : { ok: true, state: all.length ? "sending" : "waiting" });
  } catch (e) {
    console.error("order: folder not read", reference, e.code || e.name);
    return res.status(502).json({ ok: false, error: "try_again" });
  }
};

const paystackOrder = async (req, res, b) => {
  const hook = Boolean(b.event), reference = String((hook ? b.data && b.data.reference : b.reference) || "");
  /* Paystack also reports other events and payments. They are accepted and ignored, so that it doesn't send them again. */
  if (hook && (b.event !== "charge.success" || !isReference(reference))) return res.status(200).json({ ok: true });
  if (!isReference(reference)) return res.status(404).json({ ok: false, error: "unknown" });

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
  return answer(res, { reference, books, ours, email: String(ours ? m.email : p.customer && p.customer.email || "Unknown"), amount: Number(p.amount), currency: p.currency, paid: p.paid_at || "Unknown" }, hook);
};
