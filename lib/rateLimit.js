// lib/rateLimit.js
// Instagram Graph API membatasi maksimal ~25 post per akun per 24 jam.
// Kita simpan daftar timestamp (kapan post berhasil dikirim) di
// system/ig-rate.json, lalu selalu buang timestamp yang sudah lebih dari
// 24 jam sebelum menghitung.

const { readJson, writeJson, IG_RATE_PATH } = require("./blobJson");

const WINDOW_MS = 24 * 60 * 60 * 1000;
const SAFE_LIMIT = Number(process.env.IG_DAILY_POST_LIMIT || 24); // sedikit di bawah 25 untuk jaga-jaga

async function pruneAndGet() {
  const data = await readJson(IG_RATE_PATH, { timestamps: [] });
  const cutoff = Date.now() - WINDOW_MS;
  const fresh = (data.timestamps || []).filter((t) => t > cutoff);
  return fresh;
}

async function canPostInstagramNow() {
  const fresh = await pruneAndGet();
  return {
    allowed: fresh.length < SAFE_LIMIT,
    countLast24h: fresh.length,
    limit: SAFE_LIMIT,
  };
}

async function recordInstagramPost() {
  const fresh = await pruneAndGet();
  fresh.push(Date.now());
  await writeJson(IG_RATE_PATH, { timestamps: fresh });
  return fresh.length;
}

module.exports = { canPostInstagramNow, recordInstagramPost, SAFE_LIMIT };
