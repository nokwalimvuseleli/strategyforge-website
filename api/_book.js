/* The free book is kept as one message in the "SFF free book" folder of the info@ mailbox, never in this repository.
   Only the files fingerprinted here are ever sent out, newest first. To change the book: add the new PDF's SHA-256 at the
   top, and email the PDF to the info@ mailbox with the subject "SFF free book". The website files it by itself. */
const { createHash } = require("crypto");
const { simpleParser } = require("mailparser");
const nodemailer = require("nodemailer");
const { MAILBOX } = require("./_mail");
const { open } = require("./_list");

const FOLDER = "SFF free book";
const BOOKS = [
  "a5d27f3216dcd1fb145d89508eb6b9a38ba4c3ad7b1d36c5064d46e5e1a3def2", // The 3-4-3 Coachbook
  "92b960989ac1188ddd301eac837b4c3ecc3ee1c926b1548c55d1371571c84fd2", // The 3-4-3, the same book with its first cover
];
const print = pdf => createHash("sha256").update(pdf).digest("hex");

/* Looks for one book in one folder, and returns the PDF only if it is exactly the expected file. */
const find = async (box, folder, subject, sha) => {
  const lock = await box.getMailboxLock(folder, { readOnly: true });
  try {
    for (const uid of (await box.search({ subject }, { uid: true }) || []).slice(-3).reverse()) {
      const m = await box.fetchOne(uid, { source: true }, { uid: true });
      const pdf = m && (await simpleParser(m.source)).attachments.map(a => a.content).find(c => print(c) === sha);
      if (pdf) return pdf;
    }
    return null;
  } finally { lock.release(); }
};
const store = async (box, pdf) => {
  const { message } = await nodemailer.createTransport({ streamTransport: true, buffer: true }).sendMail({
    from: MAILBOX, to: MAILBOX, subject: `Free book ${print(pdf)}`,
    text: "The website attaches this PDF to its free pack emails. Please keep this message in this folder.\n",
    attachments: [{ filename: "StrategyForge-The-3-4-3.pdf", content: pdf, contentType: "application/pdf" }],
  });
  if (!await box.append(FOLDER, message, ["\\Seen"])) throw new Error("append");
};

const read = () => open(async box => {
  await box.mailboxCreate(FOLDER);
  for (const sha of BOOKS) {
    const filed = await find(box, FOLDER, `Free book ${sha}`, sha);
    if (filed) return filed;
    const sent = await find(box, "INBOX", "SFF free book", sha);
    if (sent) { await store(box, sent); return sent; }
  }
  throw Object.assign(new Error("no book"), { code: "BOOK_MISSING" });
});

/* Kept in memory after the first read. Tries twice, and a failure is never remembered. */
let kept;
module.exports = {
  BOOKS, FOLDER, print, find, store, read,
  book: () => kept ||= read().catch(read).catch(e => { kept = null; throw e; }),
};
