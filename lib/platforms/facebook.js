// lib/platforms/facebook.js
//
// Diporting dari background.js (fungsi FB_UPLOAD) yang SUDAH TERBUKTI JALAN
// di ekstensi Chrome. Alurnya BUKAN cuma kirim "video_url" seperti Instagram,
// tapi harus kirim BYTE video-nya lewat protokol "resumable upload":
//   1) start   -> minta upload_url + video_id
//   2) upload  -> POST byte video ke upload_url
//   3) finish  -> tandai video_state: PUBLISHED
// Kalau video_reels gagal, fallback ke endpoint /videos (cara lama, lebih
// sederhana tapi kurang optimal untuk format Reels).

const FB_VERSION = "v18.0";

function getCreds() {
  const token = (process.env.FB_PAGE_ACCESS_TOKEN || "").trim();
  const pageId = (process.env.FB_PAGE_ID || "").trim();
  if (!token || !pageId) {
    throw new Error("FB_PAGE_ACCESS_TOKEN atau FB_PAGE_ID belum diset di Environment Variables Vercel.");
  }
  return { token, pageId };
}

async function downloadVideoBytes(videoUrl) {
  const res = await fetch(videoUrl);
  if (!res.ok) throw new Error(`Gagal download video dari Blob storage (status ${res.status})`);
  const buf = await res.arrayBuffer();
  return Buffer.from(buf);
}

async function uploadToFacebook({ videoUrl, description }) {
  const { token, pageId } = getCreds();
  const videoBuffer = await downloadVideoBytes(videoUrl);

  // Metode 1: video_reels (resumable upload)
  try {
    const initRes = await fetch(`https://graph.facebook.com/${FB_VERSION}/${pageId}/video_reels`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ upload_phase: "start", access_token: token }),
    });
    const init = await initRes.json();
    if (!init.upload_url) throw new Error("upload_url tidak ada di response: " + JSON.stringify(init));

    await fetch(init.upload_url, {
      method: "POST",
      headers: {
        Authorization: `OAuth ${token}`,
        "Content-Type": "video/mp4",
        offset: "0",
        file_size: String(videoBuffer.length),
      },
      body: videoBuffer,
    });

    const finishRes = await fetch(`https://graph.facebook.com/${FB_VERSION}/${pageId}/video_reels`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        upload_phase: "finish",
        video_id: init.video_id,
        access_token: token,
        video_state: "PUBLISHED",
        description: description || "",
      }),
    });
    const finishData = await finishRes.json().catch(() => ({}));
    if (finishData.success === false) {
      throw new Error("video_reels finish gagal: " + JSON.stringify(finishData));
    }

    return { id: init.video_id, method: "reels" };
  } catch (reelsErr) {
    // Metode 2 (fallback): /videos biasa
    const formData = new FormData();
    formData.append("access_token", token);
    formData.append("description", description || "");
    formData.append("source", new Blob([videoBuffer], { type: "video/mp4" }), "video.mp4");

    const vidRes = await fetch(`https://graph.facebook.com/${FB_VERSION}/${pageId}/videos`, {
      method: "POST",
      body: formData,
    });
    const vidData = await vidRes.json();
    if (!vidRes.ok || vidData.error) {
      throw new Error(
        "Reels: " + reelsErr.message + " | Videos (fallback): " + JSON.stringify(vidData?.error || vidData)
      );
    }
    return { id: vidData.id, method: "videos" };
  }
}

module.exports = { uploadToFacebook };
