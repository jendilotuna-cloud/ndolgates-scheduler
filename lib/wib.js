// lib/wib.js
// Semua server Vercel jalan di UTC. Supaya gampang dicocokkan dengan
// Instagram Insights (yang biasanya kamu baca dalam waktu lokal), kita
// selalu sertakan versi WIB (UTC+7) di setiap catatan.

function nowIso() {
  return new Date().toISOString();
}

function toWibString(isoOrDate) {
  const d = typeof isoOrDate === "string" ? new Date(isoOrDate) : isoOrDate;
  const wib = new Date(d.getTime() + 7 * 60 * 60 * 1000);
  // Format: 2026-07-16 14:05 WIB
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${wib.getUTCFullYear()}-${pad(wib.getUTCMonth() + 1)}-${pad(wib.getUTCDate())} ` +
    `${pad(wib.getUTCHours())}:${pad(wib.getUTCMinutes())} WIB`
  );
}

module.exports = { nowIso, toWibString };
