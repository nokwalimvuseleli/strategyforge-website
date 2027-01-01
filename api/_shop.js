/* The Coachbook shop, shared by checkout.js and order.js. Payments go through Paystack.
   Needs one environment variable, PAYSTACK_SECRET_KEY, kept only in Vercel. Until a live key is there, nothing is for sale.
   With a test key, only the info@ mailbox can order, so nobody can get a book with a pretend card. */
const { createHmac, timingSafeEqual } = require("crypto");

const PRICE_CENTS = 899;
const usd = count => (PRICE_CENTS * count / 100).toFixed(2);
/* sha is the fingerprint of the exact PDF that is sent. See _book.js for how to replace a book. */
const BOOKS = {
  "1-4-3-3-coachbook": { name: "The 1-4-3-3 Coachbook", file: "StrategyForge-The-1-4-3-3-Coachbook.pdf", sha: "d84690d58a680511f74c91857e2a0ad1715848ce024fb216cb5788a3309d4853" },
  "1-4-2-3-1-coachbook": { name: "The 1-4-2-3-1 Coachbook", file: "StrategyForge-The-1-4-2-3-1-Coachbook.pdf", sha: "e8b904c883ff8ef4134a75e2b5fd8d19c4b9b0d418ebc929c1b8d739b113f1b9" },
  "1-4-4-2-coachbook": { name: "The 1-4-4-2 Coachbook", file: "StrategyForge-The-1-4-4-2-Coachbook.pdf", sha: "69e14fc96da701efd59778aef55b4b606ab9ba5367c01eaa1b7262a0d741e858" },
  "1-4-2-2-2-coachbook": { name: "The 1-4-2-2-2 Coachbook", file: "StrategyForge-The-1-4-2-2-2-Coachbook.pdf", sha: "0d3e5b141660c69ddfec1e612d9c921b1d9c97f04723688dbead8fd4012df180" },
  "1-3-5-2-coachbook": { name: "The 1-3-5-2 Coachbook", file: "StrategyForge-The-1-3-5-2-Coachbook.pdf", sha: "5d56aa90cf38713a2cd390fe8272618ddb351beea527554b499175984e557555" },
  "1-4-3-2-1-coachbook": { name: "The 1-4-3-2-1 Coachbook", file: "StrategyForge-The-1-4-3-2-1-Coachbook.pdf", sha: "d8dda608ed6483a3585662159b7bb8b889b1365f39031bd41c4da8eaec669ac2" },
  "set-piece-coachbook": { name: "The Set-Piece Coachbook", file: "StrategyForge-The-Set-Piece-Coachbook.pdf", sha: "47c4652ba04dcb589534390ba3d51bde64646412d0d1a8b0fcffbbb1d4cbfaf1" },
  "tactical-periodisation-coachbook": { name: "Tactical Periodisation Coachbook", file: "StrategyForge-Tactical-Periodisation-Coachbook.pdf", sha: "0feeeccbde9a37641bd42987b5b4b3c8e0b802e66381d19891b44107d0ffddb9" },
  "modern-trends-in-build-up-coachbook": { name: "Modern Trends in Build-Up Coachbook", file: "StrategyForge-Modern-Trends-in-Build-Up-Coachbook.pdf", sha: "cc8ba03796d41bbcc6c84e4e58b673296261ccf881457d7582c937cae6d4a1af" },
  "1-3-1-3-3-coachbook": { name: "The 1-3-1-3-3 Coachbook", file: "StrategyForge-The-1-3-1-3-3-Coachbook.pdf", sha: "18dfa7dd49e260d0002684d107a6bb0f4bb21e03928f93875df98bd54b18125e" },
  "positional-play-coachbook": { name: "The Positional Play Coachbook", file: "StrategyForge-The-Positional-Play-Coachbook.pdf", sha: "b3ed0c697a3c3b9328ecb45fa7a5f5bbecac12d675ae223769e15cb72ffa0e63" },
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
