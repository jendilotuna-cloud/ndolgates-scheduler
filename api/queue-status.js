// api/queue-status.js
// GET endpoint sederhana untuk cek berapa video masih menunggu, dan status
// per-platform masing-masing. Buka saja URL ini di browser.

const { readJson, QUEUE_PATH } = require("../lib/blobJson");
const { canPostInstagramNow } = require("../lib/rateLimit");

module.exports = async (req, res) => {
  try {
    const queue = await readJson(QUEUE_PATH, { items: [] });
    const items = queue.items || [];
    const igRate = await canPostInstagramNow();

    const summary = items.map((it) => ({
      id: it.id,
      channelName: it.channelName,
      createdAtWib: it.createdAtWib,
      status: it.status,
      errors: it.errors,
    }));

    res.status(200).json({
      totalWaiting: items.length,
      instagramRateLimit: igRate,
      items: summary,
    });
  } catch (err) {
    console.error("[queue-status] error:", err);
    res.status(500).json({ error: err.message || String(err) });
  }
};
