// 5x3 slot engine, 10 paylines, wild + scatter + free spins.
// Two themes share the math; symbols/names differ (own themes: Cosmic Fruits, Atlantis Gold).

const THEMES = {
  cosmic: {
    name: 'Cosmic Fruits',
    // low x4, high x3, wild, scatter
    symbols: ['🍒', '🍋', '🍇', '🍉', '🔔', '⭐', '💎', '🪐', '🚀'],
    bg: ['#1b0f3a', '#3a1670'],
  },
  atlantis: {
    name: 'Atlantis Gold',
    symbols: ['🐚', '🐠', '🦀', '🐙', '🔱', '👑', '🏺', '🧜', '🪙'],
    bg: ['#04263d', '#0a5c7a'],
  },
};

const WILD = 7;
const SCATTER = 8;

// payouts as multiples of the LINE bet for 3/4/5 of a kind
const PAY = {
  0: [8, 24, 60],
  1: [9, 28, 75],
  2: [12, 38, 105],
  3: [15, 52, 150],
  4: [22, 75, 300],
  5: [38, 150, 600],
  6: [60, 300, 1500],
  7: [60, 300, 1500], // wild pays as top symbol
};
// scatter pays multiples of TOTAL bet, anywhere
const SCATTER_PAY = { 3: 3, 4: 12, 5: 60 };
const FREE_SPINS_AWARD = 8;

const LINES = [
  [1, 1, 1, 1, 1], [0, 0, 0, 0, 0], [2, 2, 2, 2, 2], [0, 1, 2, 1, 0], [2, 1, 0, 1, 2],
  [0, 0, 1, 2, 2], [2, 2, 1, 0, 0], [1, 0, 0, 0, 1], [1, 2, 2, 2, 1], [1, 0, 1, 2, 1],
];
const NUM_LINES = LINES.length;

// symbol weights per reel (index = symbol id). Tuned with sim.js
const WEIGHTS = [22, 20, 18, 16, 10, 7, 4, 3, 3];
const TOTAL_W = WEIGHTS.reduce((a, b) => a + b, 0);

function pickSymbol(r) {
  let x = r * TOTAL_W;
  for (let i = 0; i < WEIGHTS.length; i++) {
    if (x < WEIGHTS[i]) return i;
    x -= WEIGHTS[i];
  }
  return 0;
}

// returns { grid[reel][row], wins:[{line,symbol,count,mult}], scatterCount, mult (x total bet), freeSpins }
function spin(stream) {
  const grid = [];
  for (let reel = 0; reel < 5; reel++) {
    const col = [];
    for (let row = 0; row < 3; row++) col.push(pickSymbol(stream.next().value));
    grid.push(col);
  }
  const wins = [];
  let lineMultSum = 0; // in line-bet units
  for (let l = 0; l < NUM_LINES; l++) {
    const syms = LINES[l].map((row, reel) => grid[reel][row]);
    // base symbol = first non-wild non-scatter
    let base = null;
    for (const s of syms) {
      if (s === SCATTER) break;
      if (s !== WILD) { base = s; break; }
    }
    if (base === null) base = syms[0] === SCATTER ? null : WILD;
    if (base === null) continue;
    let count = 0;
    for (const s of syms) {
      if (s === base || s === WILD) count++;
      else break;
    }
    if (count >= 3 && PAY[base]) {
      const m = PAY[base][count - 3];
      wins.push({ line: l, symbol: base, count, mult: m });
      lineMultSum += m;
    }
  }
  let scatterCount = 0;
  for (const col of grid) for (const s of col) if (s === SCATTER) scatterCount++;
  const scatterMult = SCATTER_PAY[Math.min(scatterCount, 5)] || 0;
  const freeSpins = scatterCount >= 3 ? FREE_SPINS_AWARD : 0;
  // total multiplier relative to total bet
  const mult = lineMultSum / NUM_LINES + scatterMult;
  return { grid, wins, scatterCount, mult, freeSpins };
}

module.exports = { THEMES, spin, NUM_LINES, LINES, FREE_SPINS_AWARD };
