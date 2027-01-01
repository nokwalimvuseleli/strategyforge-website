/* Free pack sign-up: emails The 3-4-3 Coachbook to the person, and their details to the info@ mailbox.
   Each sign-up is also kept for the list, see _list.js. */
const { okEmail, line, handler } = require("./_mail");
const { cell, save } = require("./_list");

/* The ebook lives in Google Drive, not in this repository. It is fetched once and then kept in memory. */
const EBOOK = "https://drive.usercontent.google.com/download?id=1ft2CldInrs9w_wh4zEZzU4nd4nRm0aev&export=download";
let ebook;
const getEbook = async () => {
  if (ebook) return ebook;
  const r = await fetch(EBOOK, { signal: AbortSignal.timeout(15000) });
  const file = Buffer.from(await r.arrayBuffer());
  /* Drive answers with a web page when the file is missing or no longer shared. Never email that. */
  if (!r.ok || file.subarray(0, 5).toString() !== "%PDF-") throw Object.assign(new Error("ebook"), { code: "EBOOK_NOT_AVAILABLE", responseCode: r.status });
  return ebook = file;
};
const okPhone = v => /^\+?[\d\s().-]+$/.test(v) && /^\d{7,15}$/.test(v.replace(/\D/g, ""));
/* Anyone can type any name and address here, so only a plain name goes into the email we send out. */
const plainName = v => /^[\p{L}\p{M}][\p{L}\p{M}' -]{0,29}$/u.test(v) ? v : "";

module.exports = handler("signup", b => {
  const name = cell(b.name, 100), club = cell(b.club, 100), email = line(b.email, 254), phone = line(b.phone, 40), role = line(b.role, 60);
  if (!name || !club || !okEmail(email) || !okPhone(phone)) return null;
  const first = plainName(name.split(" ")[0]);

  return {
    visitor: async () => ({
      to: email,
      subject: "Your free book: The 3-4-3 Coachbook",
      text: `${first ? `Hi ${first},` : "Hi,"}

Thank you for signing up. Your free copy of The 3-4-3 Coachbook is attached to this email as a PDF.

Inside are 48 pages, 36 tactics boards and 20 training sessions, set out as four weeks of five. If you're preparing for your next match, go straight to the matchups on page 29 and the session finder on page 32.

You'll also get Forge Notes, our Friday email with one breakdown, one drill and one useful idea. If you'd rather not, or you didn't ask for this, reply with "unsubscribe" and we'll take you off the list.

StrategyForge Football
https://www.strategyforgefootball.com/`,
      attachments: [{ filename: "StrategyForge-The-3-4-3-Coachbook.pdf", content: await getEbook(), contentType: "application/pdf" }],
    }),
    save: () => save({ name, club, email, phone }),
    owner: delivered => ({
      replyTo: { name, address: email },
      subject: `${!delivered ? "ACTION NEEDED, ebook not sent: free pack sign-up" : "Free pack sign-up"}: ${name}`,
      text: `Name: ${name}\nClub: ${club}\nEmail: ${email}\nCellphone: ${phone}\nCoaches: ${role || "Not given"}\nSigned up: ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC\nThe 3-4-3 ebook: ${delivered ? "emailed to them" : "NOT sent, please email it to them yourself"}\n\n--\nSent from the free pack sign-up on strategyforgefootball.com. This person asked for The 3-4-3 and Forge Notes.`,
    }),
  };
});
