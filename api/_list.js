/* The sign-up list. Every free pack sign-up is kept as a small message in the "SFF sign-ups" folder of the info@ mailbox,
   and the private Google Sheet "Data base for SFF" reads the list through /api/list.
   No sign-up details are kept in this repository. To take someone off the list, delete their messages from that folder
   and from the inbox. */
const { ImapFlow } = require("imapflow");
const { simpleParser } = require("mailparser");
const nodemailer = require("nodemailer");
const { MAILBOX, okEmail, line } = require("./_mail");

const FOLDER = "SFF sign-ups";
const SUBJECT = /^(ACTION NEEDED, [^:]*: )?free pack sign-up: /i;

/* Spreadsheets run text that starts with one of these as a formula, so names and clubs never start with one. */
const cell = (v, max) => line(v, max).replace(/^[\s=+\-@'"]+/, "");

const open = async work => {
  const box = new ImapFlow({
    host: "mail.spacemail.com", port: 993, secure: true, logger: false,
    auth: { user: MAILBOX, pass: process.env.MAIL_PASSWORD },
    connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 20000,
  });
  box.on("error", () => {});
  await box.connect();
  try { return await work(box); } finally { await box.logout().catch(() => box.close()); }
};
const file = async (box, person) => {
  const { message } = await nodemailer.createTransport({ streamTransport: true, buffer: true }).sendMail({
    from: MAILBOX, to: MAILBOX, subject: `Free pack sign-up: ${person.name}`,
    text: `Name: ${person.name}\nClub: ${person.club}\nEmail: ${person.email}\n${person.phone ? `Cellphone: ${person.phone}\n` : ""}Signed up: ${person.at} UTC\n`,
  });
  if (!await box.append(FOLDER, message, ["\\Seen"])) throw new Error("append");
};

/* Reads one sign-up message, in today's wording or the older ones. Only sign-ups up to 1 January 2027 have a cellphone number. Returns null for anything else, and for our own tests. */
const parse = text => {
  const get = label => (text.match(new RegExp(`^${label}: *(.*)$`, "mi")) || [])[1]?.trim() || "";
  const given = v => v === "Not given" ? "" : v;
  const person = {
    name: cell(given(get("(?:First )?name").trim()), 100), club: cell(get("Club"), 100),
    email: line(get("Email"), 254), phone: line(get("Cellphone"), 40), at: get("Signed up").slice(0, 16),
  };
  if (!okEmail(person.email) || !/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(person.at)) return null;
  return person.email.toLowerCase() === MAILBOX || /@example\.com$/i.test(person.email) ? null : person;
};
const same = p => [p.name, p.club, p.email, p.phone].join("\n").toLowerCase();

const people = async (box, folder, search) => {
  const lock = await box.getMailboxLock(folder, { readOnly: true });
  try {
    const found = [], uids = await box.search(search, { uid: true });
    if (uids && uids.length) for await (const m of box.fetch(uids, { envelope: true, source: { maxLength: 20000 } }, { uid: true })) {
      if (!SUBJECT.test(m.envelope.subject || "")) continue;
      const p = parse((await simpleParser(m.source)).text || "");
      if (p) found.push(p);
    }
    return found;
  } finally { lock.release(); }
};

module.exports = {
  cell, parse, open,
  /* Keeps one sign-up. Never throws: if it fails, the email in the inbox still brings the person onto the list. */
  save: async person => {
    try {
      await open(async box => {
        await box.mailboxCreate(FOLDER);
        await file(box, { ...person, at: new Date().toISOString().slice(0, 16).replace("T", " ") });
      });
    } catch (e) { console.error("signup: list failed", e.code || e.name); }
  },
  /* Everyone who signed up, oldest first. Anyone found only in the inbox or the spam folder is filed in the folder too. */
  read: () => open(async box => {
    await box.mailboxCreate(FOLDER);
    const listed = await people(box, FOLDER, { all: true }), seen = new Set(listed.map(same));
    const junk = (await box.list()).filter(f => f.specialUse === "\\Junk").map(f => f.path);
    for (const folder of ["INBOX", ...junk])
      for (const p of await people(box, folder, { from: MAILBOX, subject: "free pack sign-up" })) {
        if (seen.has(same(p))) continue;
        seen.add(same(p));
        listed.push(p);
        await file(box, p);
      }
    const once = new Map();
    for (const p of listed.sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0)) if (!once.has(same(p))) once.set(same(p), p);
    /* Someone who gave a number before and signs up again without one stays on one line, the one with the number. */
    const numbered = new Set([...once.values()].filter(p => p.phone).map(p => same({ ...p, phone: "" })));
    return [...once.values()].filter(p => p.phone || !numbered.has(same(p)));
  }),
};
