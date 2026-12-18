// Plinko: 12 rows -> 13 buckets. Multipliers are scaled so RTP == TARGET_RTP exactly (before rounding).
const ROWS = 12;
const TARGET_RTP = Number(process.env.PLINKO_RTP || 0.96);

function binom(n, k) {
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
}
const PROB = Array.from({ length: ROWS + 1 }, (_, k) => binom(ROWS, k) / 2 ** ROWS);

const SHAPES = {
  low: (d) => 0.55 + 3.2 * d ** 3,
  medium: (d) => 0.25 + 14 * d ** 4,
  high: (d) => 0.08 + 90 * d ** 6,
};

function buildTable(shape) {
  const raw = PROB.map((_, i) => shape(Math.abs(i - ROWS / 2) / (ROWS / 2)));
  const rtp = raw.reduce((s, m, i) => s + m * PROB[i], 0);
  const k = TARGET_RTP / rtp;
  return raw.map((m) => Math.round(m * k * 100) / 100);
}

const TABLES = Object.fromEntries(Object.entries(SHAPES).map(([k, f]) => [k, buildTable(f)]));

function drop(stream, risk) {
  const table = TABLES[risk];
  if (!table) throw new Error('bad_risk');
  const path = [];
  let bucket = 0;
  for (let i = 0; i < ROWS; i++) {
    const right = stream.next().value >= 0.5 ? 1 : 0;
    path.push(right);
    bucket += right;
  }
  return { path, bucket, mult: table[bucket] };
}

function rtp(risk) {
  return TABLES[risk].reduce((s, m, i) => s + m * PROB[i], 0);
}

module.exports = { ROWS, TABLES, drop, rtp };
