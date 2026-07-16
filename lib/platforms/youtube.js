// lib/platforms/youtube.js
//
// Sebelumnya YouTube upload pakai chrome.identity.getAuthToken() -- itu HANYA
// bisa jalan di browser dengan interaksi user, TIDAK bisa dipanggil dari cron
// job server. Di sini kita pakai refresh token (didapat SEKALI lewat proses
// consent manual, lihat SETUP.md) untuk minta access token baru setiap kali
// mau upload. Access token biasa cuma berlaku ~1 jam, tapi refresh token bisa
// dipakai berkali-kali (sampai revoke).

async function getAccessToken() {
  const clientId = (process.env.YOUTUBE_CLIENT_ID || "").trim();
  const clientSecret = (process.env.YOUTUBE_CLIENT_SECRET || "").trim();
  const refreshToken = (process.env.YOUTUBE_REFRESH_TOKEN || "").trim();
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error(
      "YOUTUBE_CLIENT_ID / YOUTUBE_CLIENT_SECRET / YOUTUBE_REFRESH_TOKEN belum diset di Environment Variables Vercel."
    );
  }

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  const data = await res.json();
  if (!data.access_token) {
    throw new Error("Gagal refresh token YouTube: " + JSON.stringify(data));
  }
  return data.access_token;
}

async function downloadVideoBytes(videoUrl) {
  const res = await fetch(videoUrl);
  if (!res.ok) throw new Error(`Gagal download video dari Blob storage (status ${res.status})`);
  const buf = await res.arrayBuffer();
  return Buffer.from(buf);
}

async function uploadToYouTube({ videoUrl, title, description, hashtags }) {
  const accessToken = await getAccessToken();
  const videoBuffer = await downloadVideoBytes(videoUrl);

  const tags = (hashtags || "")
    .split(/\s+/)
    .map((t) => t.replace(/^#/, ""))
    .filter(Boolean);

  const boundary = "ndolgates_" + Date.now();
  const metaJson = JSON.stringify({
    snippet: { title: title || "NdolGates", description: description || "", tags, categoryId: "22" },
    status: { privacyStatus: "public" },
  });

  const preamble = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json\r\n\r\n${metaJson}\r\n--${boundary}\r\nContent-Type: video/mp4\r\n\r\n`
  );
  const epilogue = Buffer.from(`\r\n--${boundary}--`);
  const body = Buffer.concat([preamble, videoBuffer, epilogue]);

  const res = await fetch(
    "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=multipart&part=snippet,status",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": `multipart/related; boundary=${boundary}`,
      },
      body,
    }
  );
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(`YouTube API ${res.status}: ${JSON.stringify(data?.error?.message || data)}`);
  }
  return { id: data.id };
}

module.exports = { uploadToYouTube };
