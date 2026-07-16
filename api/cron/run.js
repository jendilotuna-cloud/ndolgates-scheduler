// api/cron/run.js
//
// Ini endpoint yang dipanggil oleh 24 cron job (lihat vercel.json), satu kali
// per jam. Setiap kali jalan, dia:
//   1. Ambil 1 video paling lama menunggu di antrian (system/queue.json)
//   2. Untuk tiap platform yang dituju & belum "uploaded": coba upload
//   3. Kalau semua platform tujuan video itu sudah "uploaded" -> hapus video
//      dari Blob storage (hemat kuota 1GB gratis)
//   4. Simpan semua percobaan ke system/history.json (dengan jam WIB) supaya
//      gampang dicocokkan dengan Instagram Insights
//
// CATATAN PENTING soal waktu: Vercel Function di paket Hobby maksimal jalan
// ~60 detik. Proses Instagram (upload -> convert -> publish) kadang lebih
// lama dari itu, jadi kita batasi waktu polling dan, kalau belum selesai,
// kita SIMPAN progressnya (instagramMediaId) supaya siklus cron JAM BERIKUTNYA
// bisa melanjutkan tanpa mengulang dari awal atau posting dobel.

const { del } = require("@vercel/blob");
const { readJson, writeJson, QUEUE_PATH, HISTORY_PATH } = require("../../lib/blobJson");
const { nowIso, toWibString } = require("../../lib/wib");
const { canPostInstagramNow, recordInstagramPost } = require("../../lib/rateLimit");
const instagram = require("../../lib/platforms/instagram");
const { uploadToFacebook } = require("../../lib/platforms/facebook");
const { uploadToYouTube } = require("../../lib/platforms/youtube");

const SOFT_DEADLINE_MS = 50 * 1000; // sisakan buffer dari batas 60 detik Vercel

function isPending(status) {
  return status === "waiting" || status === "processing" || status === "error";
}

module.exports = async (req, res) => {
  // Keamanan: kalau CRON_SECRET diset di Environment Variables, Vercel akan
  // otomatis mengirim header ini di setiap panggilan cron. Ini mencegah
  // orang lain memicu upload/hapus video dengan menebak URL endpoint ini.
  if (process.env.CRON_SECRET) {
    const auth = req.headers["authorization"] || "";
    if (auth !== `Bearer ${process.env.CRON_SECRET}`) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
  }

  const deadline = Date.now() + SOFT_DEADLINE_MS;
  const runLog = [];
  const historyAdds = [];

  try {
    const queue = await readJson(QUEUE_PATH, { items: [] });
    const items = queue.items || [];

    const idx = items.findIndex(
      (it) =>
        isPending(it.status.instagram) || isPending(it.status.facebook) || isPending(it.status.youtube)
    );

    if (idx === -1) {
      res.status(200).json({ ok: true, message: "Antrian kosong, tidak ada yang diupload.", runLog });
      return;
    }

    const entry = items[idx];

    // ── INSTAGRAM ──
    if (isPending(entry.status.instagram) && Date.now() < deadline - 5000) {
      try {
        const rate = await canPostInstagramNow();
        if (!entry.instagramMediaId && !rate.allowed) {
          runLog.push(
            `Instagram di-skip: sudah ${rate.countLast24h}/${rate.limit} post dalam 24 jam terakhir, menunggu siklus berikutnya.`
          );
        } else {
          if (!entry.instagramMediaId) {
            entry.instagramMediaId = await instagram.createContainer({
              videoUrl: entry.videoUrl,
              caption: `${entry.caption}\n\n${entry.hashtags}`.trim(),
            });
            entry.status.instagram = "processing";
            runLog.push(`Instagram: container dibuat (${entry.instagramMediaId}), mulai polling.`);
          }

          const pollDeadline = Math.min(deadline - 3000, Date.now() + 40 * 1000);
          const pollResult = await instagram.pollUntilDeadline(entry.instagramMediaId, pollDeadline);

          if (pollResult.done && pollResult.ok) {
            const publishedId = await instagram.publish(entry.instagramMediaId);
            entry.status.instagram = "uploaded";
            await recordInstagramPost();
            runLog.push(`Instagram: berhasil dipublish (${publishedId}).`);
            historyAdds.push(makeHistoryRow(entry, "instagram", "uploaded", publishedId));
          } else if (pollResult.done && !pollResult.ok) {
            entry.status.instagram = "error";
            entry.errors.instagram = pollResult.error;
            runLog.push(`Instagram: gagal diproses - ${pollResult.error}`);
            historyAdds.push(makeHistoryRow(entry, "instagram", "error", pollResult.error));
          } else {
            runLog.push("Instagram: masih diproses Meta, lanjut polling di siklus jam berikutnya.");
          }
        }
      } catch (e) {
        entry.status.instagram = "error";
        entry.errors.instagram = e.message;
        runLog.push(`Instagram: error - ${e.message}`);
        historyAdds.push(makeHistoryRow(entry, "instagram", "error", e.message));
      }
    }

    // ── FACEBOOK ──
    if (isPending(entry.status.facebook) && Date.now() < deadline - 5000) {
      try {
        const result = await uploadToFacebook({
          videoUrl: entry.videoUrl,
          description: `${entry.caption}\n\n${entry.hashtags}`.trim(),
        });
        entry.status.facebook = "uploaded";
        runLog.push(`Facebook: berhasil (${result.method}, id ${result.id}).`);
        historyAdds.push(makeHistoryRow(entry, "facebook", "uploaded", result.id));
      } catch (e) {
        entry.status.facebook = "error";
        entry.errors.facebook = e.message;
        runLog.push(`Facebook: error - ${e.message}`);
        historyAdds.push(makeHistoryRow(entry, "facebook", "error", e.message));
      }
    }

    // ── YOUTUBE ──
    if (isPending(entry.status.youtube) && Date.now() < deadline - 5000) {
      try {
        const result = await uploadToYouTube({
          videoUrl: entry.videoUrl,
          title: entry.title,
          description: `${entry.caption}\n\n${entry.hashtags}`.trim(),
          hashtags: entry.hashtags,
        });
        entry.status.youtube = "uploaded";
        runLog.push(`YouTube: berhasil (id ${result.id}).`);
        historyAdds.push(makeHistoryRow(entry, "youtube", "uploaded", result.id));
      } catch (e) {
        entry.status.youtube = "error";
        entry.errors.youtube = e.message;
        runLog.push(`YouTube: error - ${e.message}`);
        historyAdds.push(makeHistoryRow(entry, "youtube", "error", e.message));
      }
    }

    // Cek apakah semua platform TUJUAN (bukan yang "disabled") sudah uploaded
    const targetStatuses = ["instagram", "facebook", "youtube"]
      .map((p) => entry.status[p])
      .filter((s) => s !== "disabled");
    const allDone = targetStatuses.length > 0 && targetStatuses.every((s) => s === "uploaded");

    if (allDone) {
      try {
        await del(entry.videoUrl);
        runLog.push("Semua platform tujuan sudah berhasil, video dihapus dari Blob storage.");
      } catch (e) {
        runLog.push(`Peringatan: gagal hapus video dari Blob - ${e.message}`);
      }
      items.splice(idx, 1);
    } else {
      items[idx] = entry;
    }

    queue.items = items;
    await writeJson(QUEUE_PATH, queue);

    if (historyAdds.length > 0) {
      const history = await readJson(HISTORY_PATH, { entries: [] });
      history.entries = (history.entries || []).concat(historyAdds).slice(-2000); // cap biar tidak membengkak
      await writeJson(HISTORY_PATH, history);
    }

    res.status(200).json({ ok: true, entryId: entry.id, status: entry.status, runLog });
  } catch (err) {
    console.error("[cron/run] error:", err);
    res.status(500).json({ error: err.message || String(err), runLog });
  }
};

function makeHistoryRow(entry, platform, result, detail) {
  return {
    id: entry.id,
    channelName: entry.channelName,
    platform,
    result, // "uploaded" | "error"
    detail: String(detail),
    atUtc: nowIso(),
    atWib: toWibString(new Date()),
  };
}
