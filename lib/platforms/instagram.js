// lib/platforms/instagram.js
//
// PENTING: token IGAA... (Instagram Business Login) hanya valid dipanggil
// lewat graph.instagram.com, BUKAN graph.facebook.com. Ini sudah dites di
// sesi sebelumnya (error code 190 "Cannot parse access token" kalau salah
// endpoint). Jangan diganti.
//
// Dipecah jadi 3 langkah terpisah (bukan satu fungsi besar yang nge-block
// sampai selesai) karena Vercel Function pada paket Hobby hanya boleh
// jalan maksimal ~60 detik. Proses Instagram video (upload -> convert ->
// siap publish) kadang butuh lebih dari itu. Kalau belum "FINISHED" dalam
// satu siklus cron, kita simpan media id-nya dan lanjutkan polling di
// siklus cron berikutnya (1 jam lagi), bukan mengulang dari awal.

const IG_API_BASE = "https://graph.instagram.com";
const IG_VERSION = "v18.0";

function getCreds() {
  const token = (process.env.IG_ACCESS_TOKEN || "").trim();
  const userId = (process.env.IG_USER_ID || "").trim();
  if (!token || !userId) {
    throw new Error("IG_ACCESS_TOKEN atau IG_USER_ID belum diset di Environment Variables Vercel.");
  }
  return { token, userId };
}

async function createContainer({ videoUrl, caption }) {
  const { token, userId } = getCreds();
  const res = await fetch(`${IG_API_BASE}/${IG_VERSION}/${userId}/media`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      media_type: "REELS",
      video_url: videoUrl,
      caption: caption || "",
      access_token: token,
    }),
  });
  const data = await res.json();
  if (data.error) throw new Error("Instagram create container: " + data.error.message);
  return data.id;
}

// Poll beberapa kali (dibatasi waktu), berhenti lebih awal kalau FINISHED/ERROR.
// deadlineTs = timestamp (ms) kapan kita harus berhenti polling, supaya masih
// ada waktu untuk platform lain di siklus cron yang sama.
async function pollUntilDeadline(mediaId, deadlineTs) {
  const { token } = getCreds();
  let lastDetail = null;
  while (Date.now() < deadlineTs) {
    await new Promise((r) => setTimeout(r, 4000));
    let statusData;
    try {
      const res = await fetch(
        `${IG_API_BASE}/${IG_VERSION}/${mediaId}?fields=status_code,status&access_token=${token}`
      );
      statusData = await res.json();
    } catch (e) {
      lastDetail = e.message;
      continue;
    }
    if (statusData.error) {
      lastDetail = statusData.error.message;
      continue;
    }
    if (statusData.status_code === "FINISHED") return { done: true, ok: true };
    if (statusData.status_code === "ERROR") {
      return { done: true, ok: false, error: statusData.status || "Instagram tidak memberi detail error." };
    }
    // masih IN_PROGRESS, lanjut loop sampai deadline
  }
  return { done: false, lastDetail };
}

async function publish(mediaId) {
  const { token, userId } = getCreds();
  const res = await fetch(`${IG_API_BASE}/${IG_VERSION}/${userId}/media_publish`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ creation_id: mediaId, access_token: token }),
  });
  const data = await res.json();
  if (data.error) throw new Error("Instagram publish: " + data.error.message);
  return data.id;
}

module.exports = { createContainer, pollUntilDeadline, publish };
