/* Free pack sign-up: emails The 3-4-3 ebook to the person, and their details to the info@ mailbox. */
const path = require("path");
const { okEmail, line, handler } = require("./_mail");

const EBOOK = path.join(__dirname, "_files", "StrategyForge-The-3-4-3.pdf");
const okPhone = v => /^\+?[\d\s().-]+$/.test(v) && /^\d{7,15}$/.test(v.replace(/\D/g, ""));
/* Anyone can type any name and address here, so only a plain name goes into the email we send out. */
const plainName = v => /^[\p{L}\p{M}][\p{L}\p{M}' -]{0,29}$/u.test(v) ? v : "";

module.exports = handler("signup", b => {
  const name = line(b.name, 100), email = line(b.email, 254), phone = line(b.phone, 40), role = line(b.role, 60);
  if (!okEmail(email) || !okPhone(phone)) return null;

  return {
    visitor: {
      to: email,
      subject: "Your free ebook: The 3-4-3",
      text: `${plainName(name) ? `Hi ${plainName(name)},` : "Hi,"}

Thank you for signing up. Your free copy of The 3-4-3 is attached to this email as a PDF.

Inside are 48 pages, 36 tactics boards and 20 training sessions, set out as four weeks of five. If you're preparing for your next match, go straight to the matchups on page 29 and the session finder on page 32.

You'll also get Forge Notes, our Friday email with one breakdown, one drill and one useful idea. If you'd rather not, or you didn't ask for this, reply with "unsubscribe" and we'll take you off the list.

StrategyForge Football
https://www.strategyforgefootball.com/`,
      attachments: [{ filename: "StrategyForge-The-3-4-3.pdf", path: EBOOK, contentType: "application/pdf" }],
    },
    owner: delivered => ({
      replyTo: name ? { name, address: email } : email,
      subject: `${delivered ? "Free pack sign-up" : "ACTION NEEDED, ebook not sent: free pack sign-up"}: ${name || email}`,
      text: `First name: ${name || "Not given"}\nEmail: ${email}\nCellphone: ${phone}\nCoaches: ${role || "Not given"}\nSigned up: ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC\nThe 3-4-3 ebook: ${delivered ? "emailed to them" : "NOT sent, please email it to them yourself"}\n\n--\nSent from the free pack sign-up on strategyforgefootball.com. This person asked for The 3-4-3 and Forge Notes.`,
    }),
  };
});
