// RTP simulation. Usage: node server/sim.js [spins]
const slots = require('./slots');
const plinko = require('./plinko');
const crash = require('./crash');
const { randomFloats } = require('./fair');

const N = Number(process.argv[2] || 2_000_000);
const rng = randomFloats();

// slot (with free spins)
let totalWin = 0, hits = 0, bigWin = 0;
for (let i = 0; i < N; i++) {
  let queue = 1, first = true, spinWin = 0;
  while (queue > 0) {
    queue--;
    const r = slots.spin(rng);
    spinWin += r.mult;
    queue += r.freeSpins;
    first = false;
  }
  totalWin += spinWin;
  if (spinWin > 0) hits++;
  if (spinWin >= 20) bigWin++;
}
console.log(`SLOT  RTP=${((totalWin / N) * 100).toFixed(2)}%  hit=${((hits / N) * 100).toFixed(1)}%  >=20x: ${((bigWin / N) * 100).toFixed(2)}%`);

// plinko
for (const risk of ['low', 'medium', 'high']) {
  let w = 0;
  for (let i = 0; i < N; i++) w += plinko.drop(rng, risk).mult;
  console.log(`PLINKO ${risk.padEnd(6)} analytic=${(plinko.rtp(risk) * 100).toFixed(2)}%  sim=${((w / N) * 100).toFixed(2)}%  table=${plinko.TABLES[risk].join(',')}`);
}

// crash with fixed auto-cashout targets
for (const target of [1.5, 2, 5, 10]) {
  let w = 0;
  for (let i = 0; i < N; i++) {
    const cp = crash.crashPoint(rng.next().value);
    if (cp >= target) w += target;
  }
  console.log(`CRASH target ${String(target).padEnd(4)} RTP=${((w / N) * 100).toFixed(2)}%`);
}
