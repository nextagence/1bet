// Provably fair RNG: HMAC-SHA256(serverSeed, `${clientSeed}:${nonce}:${block}`)
// Server publishes sha256(serverSeed) before play; reveals serverSeed on rotation.
const crypto = require('crypto');

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const newSeed = () => crypto.randomBytes(32).toString('hex');

// Infinite stream of floats in [0, 1), 8 floats per HMAC block (4 bytes each)
function* floats(serverSeed, clientSeed, nonce) {
  for (let block = 0; ; block++) {
    const h = crypto
      .createHmac('sha256', serverSeed)
      .update(`${clientSeed}:${nonce}:${block}`)
      .digest();
    for (let i = 0; i < 8; i++) {
      yield h.readUInt32BE(i * 4) / 4294967296;
    }
  }
}

// Non-verifiable RNG for simulations only
function* randomFloats() {
  for (;;) yield crypto.randomInt(0, 2 ** 32) / 4294967296;
}

module.exports = { sha256, newSeed, floats, randomFloats };
