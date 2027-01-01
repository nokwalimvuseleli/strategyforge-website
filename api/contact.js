/* Contact form: emails each enquiry to the info@ mailbox. */
const { okEmail, line, handler } = require("./_mail");

const TOPICS = {
  coaching: "Game model, workflow and technical team installation",
  report: "Custom opposition report",
  course: "A course",
  licence: "School or club licence",
  partner: "Partnership or sponsorship",
  other: "Something else",
};

module.exports = handler("contact", b => {
  const name = line(b.name, 100), email = line(b.email, 254), org = line(b.org, 150);
  const topic = Object.hasOwn(TOPICS, b.topic) ? TOPICS[b.topic] : TOPICS.other;
  const message = String(b.message ?? "").trim();
  if (!name || !okEmail(email) || !message || message.length > 5000)
    return null;

  return { owner: () => ({
    replyTo: { name, address: email },
    subject: `Website enquiry: ${topic} (${name})`,
    text: `Name: ${name}\nEmail: ${email}\nAbout: ${topic}\nClub, school or organisation: ${org || "Not given"}\n\n${message}\n\n--\nSent from the contact form on strategyforgefootball.com. Reply to this email to answer ${name}.`,
  }) };
});
