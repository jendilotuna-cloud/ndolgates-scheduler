// api/presign-upload.js
//
// Video 12MB tidak boleh dikirim langsung ke Vercel Function (limit 4.5MB).
// Jadi alurnya:
//   1) Ekstensi Chrome panggil endpoint ini (POST) -> dapat "presignedUrl"
//   2) Ekstensi PUT video langsung ke presignedUrl (langsung ke Blob storage,
//      TIDAK lewat function ini, jadi limit 4.5MB tidak berlaku)
//   3) Ekstensi panggil /api/queue-add dengan URL video publik yang didapat
//
// Endpoint ini pakai fitur "Vercel Signed URLs" (issueSignedToken + presignUrl)
// supaya ekstensi Chrome cukup pakai fetch() biasa untuk PUT -- tidak perlu
// bundling npm package apa pun di sisi ekstensi.

const { issueSignedToken, presignUrl } = require("@vercel/blob");

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed, pakai POST" });
    return;
  }

  try {
    const body = req.body && typeof req.body === "object" ? req.body : JSON.parse(req.body || "{}");
    const filename = (body.filename || "video.mp4").replace(/[^a-zA-Z0-9._-]/g, "_");
    const size = Number(body.size || 0);

    const MAX_SIZE = 50 * 1024 * 1024; // 50MB, jauh di atas video 12MB, buat jaga-jaga
    if (size > MAX_SIZE) {
      res.status(400).json({ error: `Video terlalu besar (${size} bytes), maksimal ${MAX_SIZE} bytes.` });
      return;
    }

    const pathname = `videos/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${filename}`;

    const token = await issueSignedToken({
      pathname,
      operations: ["put"],
      allowedContentTypes: ["video/mp4"],
      maximumSizeInBytes: MAX_SIZE,
      validUntil: Date.now() + 15 * 60 * 1000, // 15 menit cukup untuk upload dari laptop
    });

    const { presignedUrl } = await presignUrl(token, {
      operation: "put",
      pathname,
      access: "public",
      allowedContentTypes: ["video/mp4"],
      maximumSizeInBytes: MAX_SIZE,
      addRandomSuffix: false,
      allowOverwrite: true,
    });

    // URL publik final video setelah selesai di-PUT (path-nya deterministik
    // karena addRandomSuffix:false, jadi kita bisa hitung sekarang dari origin
    // presignedUrl + pathname).
    const publicUrl = `${new URL(presignedUrl).origin}/${pathname}`;

    res.status(200).json({ presignedUrl, pathname, publicUrl });
  } catch (err) {
    console.error("[presign-upload] error:", err);
    res.status(500).json({ error: err.message || String(err) });
  }
};
