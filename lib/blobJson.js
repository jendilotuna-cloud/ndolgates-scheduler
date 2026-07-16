// lib/blobJson.js
// Helper kecil untuk menyimpan & membaca file JSON (queue.json, history.json,
// ig-rate.json) di Vercel Blob. Blob bukan database, jadi kita perlakukan
// beberapa file JSON ini sebagai "database sangat sederhana".
//
// Catatan penting: Vercel Blob itu content-addressed (tiap upload biasanya
// dapat URL baru). Supaya kita selalu bisa menemukan file yang sama, kita
// pakai addRandomSuffix:false + allowOverwrite:true, jadi path-nya tetap,
// misal "system/queue.json", dan setiap kali ditulis ulang, URL-nya sama.

const { put, list } = require("@vercel/blob");

const PREFIX = "system/";

async function findBlobUrl(pathname) {
  const { blobs } = await list({ prefix: pathname, limit: 10 });
  const match = blobs.find((b) => b.pathname === pathname);
  return match ? match.url : null;
}

async function readJson(pathname, fallback) {
  try {
    const url = await findBlobUrl(pathname);
    if (!url) return fallback;
    // cache: "no-store" supaya selalu ambil versi terbaru, bukan versi lama
    // yang mungkin masih nyangkut di cache CDN.
    const res = await fetch(`${url}${url.includes("?") ? "&" : "?"}cb=${Date.now()}`, {
      cache: "no-store",
    });
    if (!res.ok) return fallback;
    return await res.json();
  } catch (e) {
    console.error(`[blobJson] gagal baca ${pathname}:`, e.message);
    return fallback;
  }
}

async function writeJson(pathname, data) {
  const body = JSON.stringify(data, null, 2);
  const result = await put(pathname, body, {
    access: "public",
    contentType: "application/json",
    addRandomSuffix: false,
    allowOverwrite: true,
  });
  return result.url;
}

module.exports = {
  PREFIX,
  readJson,
  writeJson,
  findBlobUrl,
  QUEUE_PATH: `${PREFIX}queue.json`,
  HISTORY_PATH: `${PREFIX}history.json`,
  IG_RATE_PATH: `${PREFIX}ig-rate.json`,
};
