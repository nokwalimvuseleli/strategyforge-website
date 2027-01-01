/* Every book is kept as a message in a private folder of the info@ mailbox, never in this repository.
   Only files fingerprinted here or in _shop.js are ever sent out. To change a book: put the new PDF's SHA-256 in place of
   the old one, and email the PDF to the info@ mailbox with the subject that its shelf expects. The website files it by itself.
   Free book: folder "SFF free book", subject "SFF free book".
   Paid books: folder "SFF paid books", subject "SFF paid book: " and the book's full name. */
const { createHash } = require("crypto");
const { simpleParser } = require("mailparser");
const nodemailer = require("nodemailer");
const { MAILBOX } = require("./_mail");
const { open } = require("./_list");

const FREE = {
  folder: "SFF free book", subject: "SFF free book", label: "Free book", file: "StrategyForge-The-1-3-4-3-Coachbook.pdf",
  sha: "f3e75bc4b0ca4a08599e4f7ccd23f1846bcac562681ac8804b730d6ed02ee2bb",
};
/* Earlier editions, newest first. Sign-ups get one only while the current book has not reached the mailbox yet. */
const EARLIER = ["0a7d1dabfbf9f425dd46dd952054a6a87def59eba1ccc3174b7e4570e658bc40", "7c6307de43bc1b01f2425aba595e0079399148fa0b2461b54bc868238471459f", "a5d27f3216dcd1fb145d89508eb6b9a38ba4c3ad7b1d36c5064d46e5e1a3def2"];
const paid = b => ({ folder: "SFF paid books", subject: `SFF paid book: ${b.name}`, label: "Paid book", file: b.file, sha: b.sha });
const print = pdf => createHash("sha256").update(pdf).digest("hex");

/* Looks for one book in one folder, and returns the PDF only if it is exactly the expected file.
   The mail server's search can't find names like "1-4-3-3", so it looks for the words before the colon and the full subject is compared here. */
const find = async (box, folder, subject, sha) => {
  const lock = await box.getMailboxLock(folder, { readOnly: true });
  try {
    const near = await box.search({ subject: subject.split(":")[0] }, { uid: true }) || [], uids = [];
    if (near.length) for await (const m of box.fetch(near, { envelope: true }, { uid: true }))
      if ((m.envelope.subject || "").toLowerCase().includes(subject.toLowerCase())) uids.push(m.uid);
    for (const uid of uids.sort((a, b) => a - b).slice(-3).reverse()) {
      const m = await box.fetchOne(uid, { source: true }, { uid: true });
      const pdf = m && (await simpleParser(m.source)).attachments.map(a => a.content).find(c => print(c) === sha);
      if (pdf) return pdf;
    }
    return null;
  } finally { lock.release(); }
};
const store = async (box, b, pdf) => {
  const { message } = await nodemailer.createTransport({ streamTransport: true, buffer: true }).sendMail({
    from: MAILBOX, to: MAILBOX, subject: `${b.label} ${b.sha}`,
    text: `The website attaches this PDF, ${b.file}, to its emails. Please keep this message in this folder.\n`,
    attachments: [{ filename: b.file, content: pdf, contentType: "application/pdf" }],
  });
  if (!await box.append(b.folder, message, ["\\Seen"])) throw new Error("append");
};

const read = b => open(async box => {
  await box.mailboxCreate(b.folder);
  const filed = await find(box, b.folder, `${b.label} ${b.sha}`, b.sha);
  if (filed) return filed;
  const junk = (await box.list()).filter(f => f.specialUse === "\\Junk").map(f => f.path);
  for (const folder of ["INBOX", ...junk]) {
    const sent = await find(box, folder, b.subject, b.sha);
    if (sent) { await store(box, b, sent); return sent; }
  }
  throw Object.assign(new Error("no book"), { code: "BOOK_MISSING" });
});

/* Kept in memory after the first read. Tries twice, and a failure is never remembered. */
const kept = new Map();
const get = b => {
  if (!kept.has(b.sha)) kept.set(b.sha, read(b).catch(() => read(b)).catch(e => { kept.delete(b.sha); throw e; }));
  return kept.get(b.sha);
};
/* Checks that every one of these paid books can be sent, without reading the ones that are already filed. */
const ready = async books => {
  const missing = await open(async box => {
    const left = books.map(paid).filter(b => !kept.has(b.sha));
    if (!left.length) return [];
    await box.mailboxCreate(left[0].folder);
    const lock = await box.getMailboxLock(left[0].folder, { readOnly: true });
    try {
      const not = [];
      for (const b of left) if (!(await box.search({ subject: `${b.label} ${b.sha}` }, { uid: true }) || []).length) not.push(b);
      return not;
    } finally { lock.release(); }
  });
  for (const b of missing) await get(b);
};
const free = async () => {
  for (const sha of [FREE.sha, ...EARLIER]) {
    try { return await get({ ...FREE, sha }); } catch (e) { if (e.code !== "BOOK_MISSING") throw e; console.error("book: free book not in the mailbox yet", sha.slice(0, 8)); }
  }
  throw Object.assign(new Error("no book"), { code: "BOOK_MISSING" });
};
module.exports = { book: free, paidBook: b => get(paid(b)), ready };
