/* The Coachbook shop, shared by checkout.js and order.js. Payments go through Paystack.
   Needs one environment variable, PAYSTACK_SECRET_KEY, kept only in Vercel. Until a live key is there, nothing is for sale.
   With a test key, only the info@ mailbox can order, so nobody can get a book with a pretend card. */
const { createHmac, timingSafeEqual } = require("crypto");

const PRICE_CENTS = 899;
const usd = count => (PRICE_CENTS * count / 100).toFixed(2);
/* sha is the fingerprint of the exact PDF that is sent. See _book.js for how to replace a book. */
const BOOKS = {
  "4-3-3-coachbook": { name: "The 4-3-3 Coachbook", file: "StrategyForge-The-4-3-3-Coachbook.pdf", sha: "c17b2c7e31d0fe4f0911b4fddc6e27e9080d3086b0b7c7bdd7c0e0c74cc16c93" },
  "4-2-3-1-coachbook": { name: "The 4-2-3-1 Coachbook", file: "StrategyForge-The-4-2-3-1-Coachbook.pdf", sha: "f1c37b87611a649edb22b1f7f1e94d4b933278b811f1edaaa0b57663498d21e4" },
  "4-4-2-coachbook": { name: "The 4-4-2 Coachbook", file: "StrategyForge-The-4-4-2-Coachbook.pdf", sha: "d6d7052692ad5870f997e8177cddfe90a89f78522af237614d80fa617761f0ce" },
  "4-2-2-2-coachbook": { name: "The 4-2-2-2 Coachbook", file: "StrategyForge-The-4-2-2-2-Coachbook.pdf", sha: "b0de51706fabd892c40d3febee71e40114dde23234823ba813c61d5f3e1936ca" },
  "3-5-2-coachbook": { name: "The 3-5-2 Coachbook", file: "StrategyForge-The-3-5-2-Coachbook.pdf", sha: "3b006b18eec8dd6f8e9b4389834df76ec2675cb4e814797f33ac33acfea2f12b" },
  "4-3-2-1-coachbook": { name: "The 4-3-2-1 Coachbook", file: "StrategyForge-The-4-3-2-1-Coachbook.pdf", sha: "0bfad9491184bd4197399429ba62a589a0c1fd4bee681a528006819889da621b" },
  "set-piece-coachbook": { name: "The Set-Piece Coachbook", file: "StrategyForge-The-Set-Piece-Coachbook.pdf", sha: "47c4652ba04dcb589534390ba3d51bde64646412d0d1a8b0fcffbbb1d4cbfaf1" },
  "tactical-periodisation-coachbook": { name: "Tactical Periodisation Coachbook", file: "StrategyForge-Tactical-Periodisation-Coachbook.pdf", sha: "e1a1af32ecfca7fb118e5ebbaf5aa96410d7b809a788769f55a2c2f635faa9e7" },
  "modern-trends-in-build-up-coachbook": { name: "Modern Trends in Build-Up Coachbook", file: "StrategyForge-Modern-Trends-in-Build-Up-Coachbook.pdf", sha: "f6b41c2d5ac523684b43452c12a6bcaeec6ac42a6004165d9490224b788b13a4" },
  "1-3-1-3-3-coachbook": { name: "The 1-3-1-3-3 Coachbook", file: "StrategyForge-The-1-3-1-3-3-Coachbook.pdf", sha: "3308842b2e09404cfda90c42df58301768c2dd548a71ac8a711513b770295150" },
  "positional-play-coachbook": { name: "The Positional Play Coachbook", file: "StrategyForge-The-Positional-Play-Coachbook.pdf", sha: "5f41266563d69d92aa2715bab6943604181b4e0069af932c0605d124333c809b" },
};

const key = () => String(process.env.PAYSTACK_SECRET_KEY || "").trim();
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

/* Paystack charges in rand, so the dollar price is converted at the day's rate and rounded to a whole rand.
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

module.exports = { BOOKS, pick, usd, mode, paystack, zar, sign, signed };
