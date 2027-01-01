/* The Coachbook shop, shared by checkout.js and order.js. Payments go through Yoco.
   Needs one environment variable, YOCO_SECRET_KEY, kept only in Vercel. Until a live key is there, nothing is for sale.
   Paystack is still built in: it takes over if YOCO_SECRET_KEY is removed and PAYSTACK_SECRET_KEY is added. The website's wording must then be changed too.
   With a test key, only the info@ mailbox can order, so nobody can get a book with a pretend card. */
const { createHmac, randomBytes, timingSafeEqual } = require("crypto");

const SITE = "https://www.strategyforgefootball.com";

const PRICE_CENTS = 549;
const usd = count => (PRICE_CENTS * count / 100).toFixed(2);
/* sha is the fingerprint of the exact PDF that is sent. See _book.js for how to replace a book. */
const BOOKS = {
  "1-4-3-3-coachbook": { name: "The 1-4-3-3 Coachbook", file: "StrategyForge-The-1-4-3-3-Coachbook.pdf", sha: "79cfb3e15b184dad498e6dc1f143e165b9a0aa9a22c5ee306a73b751fad436ff" },
  "1-4-2-3-1-coachbook": { name: "The 1-4-2-3-1 Coachbook", file: "StrategyForge-The-1-4-2-3-1-Coachbook.pdf", sha: "c8d911f7ac763a99013d465b2a5dcae1fc155b207a0bc8edc7a7a3ca991613bf" },
  "1-4-4-2-coachbook": { name: "The 1-4-4-2 Coachbook", file: "StrategyForge-The-1-4-4-2-Coachbook.pdf", sha: "5b16660ac23481b249bc7416d60d7fa63170c8d847b593c0e5c51fa903bc3a1d" },
  "1-4-2-2-2-coachbook": { name: "The 1-4-2-2-2 Coachbook", file: "StrategyForge-The-1-4-2-2-2-Coachbook.pdf", sha: "51a4ada5b88b7904c05992c9b58c9417eae2f1ae11131c4c013bec55a3eff7e1" },
  "1-3-5-2-coachbook": { name: "The 1-3-5-2 Coachbook", file: "StrategyForge-The-1-3-5-2-Coachbook.pdf", sha: "0e2763b4d8595d3da49ab6ecddc7e4328f5969bd510f260ccffd6dbc6bc01cd2" },
  "1-4-3-2-1-coachbook": { name: "The 1-4-3-2-1 Coachbook", file: "StrategyForge-The-1-4-3-2-1-Coachbook.pdf", sha: "a7ea39fb52719448d77eaf99829be2dc2939da6ce44f2dc1b43a4e05ac82b9b9" },
  "set-piece-coachbook": { name: "The Set-Piece Coachbook", file: "StrategyForge-The-Set-Piece-Coachbook.pdf", sha: "fb932044107b03241b4c8cd56ae3e6bf5379510090d52923ee8c58afbd7d129d" },
  "tactical-periodisation-coachbook": { name: "Tactical Periodisation Coachbook", file: "StrategyForge-Tactical-Periodisation-Coachbook.pdf", sha: "5abce7493b315ecadbdfad6bb2c2a2e050318e69466c1edc5e2823f5f9250d3d" },
  "modern-trends-in-build-up-coachbook": { name: "Modern Trends in Build-Up Coachbook", file: "StrategyForge-Modern-Trends-in-Build-Up-Coachbook.pdf", sha: "13b8a869a9a04a5c0bb1571b7245cee337e1f50feb1fab4698cf76c2ebe08d2c" },
  "1-3-1-3-3-coachbook": { name: "The 1-3-1-3-3 Coachbook", file: "StrategyForge-The-1-3-1-3-3-Coachbook.pdf", sha: "e7103c35c744e6f5f6585c0b6674b09922a41943badbd59565d5db6e93463c79" },
  "positional-play-coachbook": { name: "The Positional Play Coachbook", file: "StrategyForge-The-Positional-Play-Coachbook.pdf", sha: "c0826a9cbc74c80cd4d23b1057ea1c6fd514cf9157a90e8ab55b2377255d1eb4" },
};

const env = name => String(process.env[name] || "").trim();
const provider = () => env("YOCO_SECRET_KEY") || !env("PAYSTACK_SECRET_KEY") ? "Yoco" : "Paystack";
const key = () => env("YOCO_SECRET_KEY") || env("PAYSTACK_SECRET_KEY");
const mode = () => /^(sk|rk)_live_/.test(key()) ? "live" : /^(sk|rk)_test_/.test(key()) ? "test" : "off";

const paystack = async (path, body) => {
  const r = await fetch(`https://api.paystack.co${path}`, {
    method: body ? "POST" : "GET", signal: AbortSignal.timeout(10000),
    headers: { Authorization: `Bearer ${key()}`, "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
  });
  const d = await r.json().catch(() => null);
  if (!r.ok || !d || d.status !== true) throw Object.assign(new Error("paystack"), { code: `PAYSTACK_${r.status}`, status: r.status });
  return d.data;
};

/* Both Yoco and Paystack charge in rand, so the dollar price is converted at the day's rate and rounded to a whole rand.
   If the rate can't be fetched or looks wrong, the last good one is used. */
let rate = { value: 18.03, until: 0 };
const zar = async count => {
  if (Date.now() > rate.until) {
    let value = rate.value;
    try {
      const r = await fetch("https://api.frankfurter.dev/v2/rate/usd/zar", { signal: AbortSignal.timeout(4000) });
      const v = Number((await r.json()).rate);
      if (r.ok && v > 12 && v < 27) value = v; else console.error("shop: odd exchange rate", r.status, v);
    } catch (e) { console.error("shop: no exchange rate", e.name); }
    rate = { value, until: Date.now() + 60 * 60 * 1000 };
  }
  return Math.round(usd(count) * rate.value);
};

/* Travels with each payment, so a payment that this website did not start can never claim a book. */
const sign = (...parts) => createHmac("sha256", key()).update(parts.join("\n")).digest("hex");
const signed = (given, ...parts) => {
  const a = Buffer.from(String(given || "")), b = Buffer.from(sign(...parts));
  return a.length === b.length && timingSafeEqual(a, b);
};

/* Turns "a,b" or ["a","b"] into books. Returns null if any is unknown, repeated or missing. */
const pick = slugs => {
  const list = Array.isArray(slugs) ? slugs.map(String) : String(slugs || "").split(",");
  return list.length && new Set(list).size === list.length && list.every(s => Object.hasOwn(BOOKS, s)) ? list.map(s => BOOKS[s]) : null;
};

/* The second half of an order number proves that this website made it, so made-up numbers are turned away at once. */
const newReference = () => { const id = randomBytes(6).toString("hex"); return `SFF-${id}${sign("reference", id).slice(0, 12)}`; };
const isReference = r => /^SFF-[0-9a-f]{24}$/.test(r) && r.slice(16) === sign("reference", r.slice(4, 16)).slice(0, 12);

const yoco = async (method, path, body, headers) => {
  const r = await fetch(`https://payments.yoco.com/api${path}`, {
    method, signal: AbortSignal.timeout(10000),
    headers: { Authorization: `Bearer ${key()}`, "Content-Type": "application/json", ...headers },
    body: body && JSON.stringify(body),
  });
  const d = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error("yoco"), { code: `YOCO_${r.status}` });
  return d;
};
/* Yoco confirms a payment only by calling this website (a webhook). The website signs itself up for those calls, so nobody has to do it by hand.
   The address holds a code made from the secret key, so only Yoco knows it. Checked once an hour, and no payment starts without it. */
let listening = { to: "", until: 0 };
const listen = async () => {
  const url = `${SITE}/api/order?from=${sign("webhook")}`;
  if (listening.to === url && Date.now() < listening.until) return;
  const d = await yoco("GET", "/webhooks"), list = Array.isArray(d) ? d : d && (d.subscriptions || d.webhooks || d.data);
  if (!Array.isArray(list)) throw Object.assign(new Error("webhooks"), { code: "YOCO_WEBHOOK_LIST" });
  const works = w => w.url === url && !/disabled|inactive/i.test(w.status || "");
  if (!list.some(works)) {
    /* Yoco allows only a few, so our own old ones are removed first. Any that belong to something else are left alone. */
    for (const w of list.filter(w => String(w.url || "").startsWith(`${SITE}/api/order`))) await yoco("DELETE", `/webhooks/${encodeURIComponent(w.id)}`);
    await yoco("POST", "/webhooks", { name: "strategyforge-shop", url });
  }
  listening = { to: url, until: Date.now() + 60 * 60 * 1000 };
};

/* Starts one payment for the whole cart and returns the address of the page where the buyer pays. */
const start = async ({ slugs, books, email, amount }) => {
  const reference = newReference(), agreed = new Date().toISOString();
  const order = { books: slugs, email, amount: String(amount), sign: sign(reference, slugs, email, amount) };
  if (provider() === "Yoco") {
    await listen();
    const d = await yoco("POST", "/checkouts", {
      amount, currency: "ZAR", successUrl: `${SITE}/thank-you?reference=${reference}`, cancelUrl: `${SITE}/#coachbooks`, failureUrl: `${SITE}/thank-you?unpaid=1`,
      metadata: { ...order, reference, agreed },
    }, { "Idempotency-Key": reference });
    if (!d || !d.redirectUrl) throw Object.assign(new Error("yoco"), { code: "YOCO_NO_ADDRESS" });
    return d.redirectUrl;
  }
  const d = await paystack("/transaction/initialize", {
    email, amount: String(amount), currency: "ZAR", reference, callback_url: `${SITE}/thank-you`,
    metadata: JSON.stringify({
      ...order, cancel_action: `${SITE}/#coachbooks`,
      custom_fields: [{ display_name: "Coachbooks", variable_name: "coachbooks", value: books.map(x => x.name).join(", ") },
        { display_name: "Agreed to terms, refund policy and immediate delivery", variable_name: "agreed", value: agreed }],
    }),
  });
  return d.authorization_url;
};

module.exports = { BOOKS, pick, usd, mode, provider, paystack, zar, signed, isReference, start };
