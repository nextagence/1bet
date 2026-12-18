// Crash: single-player rounds, provably fair crash point, server-authoritative cashout.
const EDGE = Number(process.env.CRASH_EDGE || 0.04); // ~96% RTP
const GROWTH = 0.12; // m(t) = exp(GROWTH * t_seconds)
const MAX_CRASH = 1000;

// Standard fair crash formula: P(crash >= x) = (1 - edge) / x
function crashPoint(r) {
  const p = Math.max(1 - r, 1e-9);
  const cp = Math.floor(((1 - EDGE) / p) * 100) / 100;
  return Math.min(Math.max(cp, 1.0), MAX_CRASH);
}

const multAt = (elapsedMs) => Math.floor(Math.exp((GROWTH * elapsedMs) / 1000) * 100) / 100;
const timeToMult = (m) => (Math.log(m) / GROWTH) * 1000; // ms

module.exports = { crashPoint, multAt, timeToMult, GROWTH, EDGE };
