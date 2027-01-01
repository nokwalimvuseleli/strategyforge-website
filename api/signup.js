/* Free pack sign-up: emails each new sign-up to the info@ mailbox. */
const { okEmail, line, handler } = require("./_mail");

const okPhone = v => /^\+?[\d\s().-]+$/.test(v) && /^\d{7,15}$/.test(v.replace(/\D/g, ""));

module.exports = handler("signup", b => {
  const name = line(b.name, 100), email = line(b.email, 254), phone = line(b.phone, 40), role = line(b.role, 60);
  if (!okEmail(email) || !okPhone(phone)) return null;

  return {
    replyTo: name ? { name, address: email } : email,
    subject: `Free pack sign-up: ${name || email}`,
    text: `First name: ${name || "Not given"}\nEmail: ${email}\nCellphone: ${phone}\nCoaches: ${role || "Not given"}\nSigned up: ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC\n\n--\nSent from the free pack sign-up on strategyforgefootball.com. This person asked for the 4-Week Pressing Starter Pack and Forge Notes.`,
  };
});
