// api/queue-add.js
//
// Dipanggil ekstensi Chrome SETELAH video berhasil di-PUT ke Vercel Blob.
// Menyimpan "tiket antrian" ke system/queue.json. Cron job tiap jam nanti
// yang akan memprosesnya satu per satu.
//
// Caption & hashtag WAJIB sudah jadi dari GPT di laptop (lewat generateCaption()
// yang sudah ada) -- endpoint ini TIDAK memanggil OpenAI apa pun, cuma menyimpan
// teks yang sudah dikirim.

const { readJson, writeJson, QUEUE_PATH } = require("../lib/blobJson");
const { nowIso, toWibString } = require("../lib/wib");

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed, pakai POST" });
    return;
  }

  try {
    const body = req.body && typeof req.body === "object" ? req.body : JSON.parse(req.body || "{}");
    const { videoUrl, caption, hashtags, title, platforms, channelName } = body;

    if (!videoUrl) {
      res.status(400).json({ error: "videoUrl wajib diisi (URL publik hasil upload ke Blob)." });
      return;
    }
    const targets = {
      instagram: !!(platforms && platforms.instagram),
      facebook: !!(platforms && platforms.facebook),
      youtube: !!(platforms && platforms.youtube),
    };
    if (!targets.instagram && !targets.facebook && !targets.youtube) {
      res.status(400).json({ error: "platforms harus punya minimal 1 target: instagram/facebook/youtube = true." });
      return;
    }

    const id = `vid_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const entry = {
      id,
      videoUrl,
      caption: caption || "",
      hashtags: hashtags || "",
      title: title || channelName || "NdolGates",
      channelName: channelName || "",
      createdAtUtc: nowIso(),
      createdAtWib: toWibString(new Date()),
      status: {
        instagram: targets.instagram ? "waiting" : "disabled",
        facebook: targets.facebook ? "waiting" : "disabled",
        youtube: targets.youtube ? "waiting" : "disabled",
      },
      instagramMediaId: null, // dipakai untuk resume polling Instagram lintas siklus cron
      errors: {},
    };

    const queue = await readJson(QUEUE_PATH, { items: [] });
    queue.items = queue.items || [];
    queue.items.push(entry);
    await writeJson(QUEUE_PATH, queue);

    res.status(200).json({ ok: true, id, queuedPosition: queue.items.length });
  } catch (err) {
    console.error("[queue-add] error:", err);
    res.status(500).json({ error: err.message || String(err) });
  }
};
