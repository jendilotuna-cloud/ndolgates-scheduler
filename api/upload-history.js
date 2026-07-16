// api/upload-history.js
// GET endpoint: riwayat semua percobaan upload (berhasil maupun gagal),
// lengkap dengan timestamp WIB, supaya gampang dicocokkan dengan jam-jam
// di Instagram Insights kamu.
//
// Query string opsional: ?limit=100 (default 200, terbaru duluan)

const { readJson, HISTORY_PATH } = require("../lib/blobJson");

module.exports = async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    const limit = Number(url.searchParams.get("limit") || 200);

    const history = await readJson(HISTORY_PATH, { entries: [] });
    const entries = (history.entries || []).slice().reverse().slice(0, limit);

    res.status(200).json({ total: (history.entries || []).length, entries });
  } catch (err) {
    console.error("[upload-history] error:", err);
    res.status(500).json({ error: err.message || String(err) });
  }
};
