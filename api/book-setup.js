/* Temporary: files the free book in the info@ mailbox once, then reports what the mailbox holds. Removed straight after use. */
const fs = require("fs"), path = require("path");
const { open } = require("./_list");
const { BOOKS, FOLDER, print, find, store, read } = require("./_book");

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ ok: false });
  const t = Date.now();
  try {
    const pdf = fs.readFileSync(path.join(__dirname, "_files", "StrategyForge-The-3-4-3.pdf")), sha = print(pdf);
    if (!BOOKS.includes(sha)) throw new Error("unknown file");
    await open(async box => {
      await box.mailboxCreate(FOLDER);
      if (!await find(box, FOLDER, `Free book ${sha}`, sha)) await store(box, pdf);
    });
    const filed = Date.now(), got = await read();
    return res.status(200).json({ ok: true, bytes: got.length, sha: print(got), fileMs: filed - t, readMs: Date.now() - filed });
  } catch (e) { return res.status(503).json({ ok: false, error: e.code || e.name, message: e.message }); }
};
