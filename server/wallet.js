// Coin wallet. Coins have NO cash value and cannot be withdrawn or exchanged.
const db = require('./db');
const fair = require('./fair');

const now = () => Date.now();

function createUser({ email = null, passHash = null, guest = 1, lang = 'en' } = {}) {
  const startCoins = Number(process.env.START_COINS || 10000);
  const info = db
    .prepare(
      `INSERT INTO users (email, pass_hash, guest, balance, lang, server_seed, client_seed, created_at)
       VALUES (?, ?, ?, 0, ?, ?, ?, ?)`
    )
    .run(email, passHash, guest, lang, fair.newSeed(), fair.newSeed().slice(0, 16), now());
  const id = Number(info.lastInsertRowid);
  credit(id, startCoins, 'signup');
  return id;
}

function getUser(id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

// All balance changes go through here (inside a transaction when needed).
function change(userId, amount, type, ref = null) {
  const u = getUser(userId);
  if (!u) throw new Error('no_user');
  const next = u.balance + amount;
  if (next < 0) {
    const e = new Error('insufficient_funds');
    e.code = 'insufficient_funds';
    throw e;
  }
  db.prepare('UPDATE users SET balance = ? WHERE id = ?').run(next, userId);
  db.prepare(
    'INSERT INTO ledger (user_id, type, amount, balance_after, ref, created_at) VALUES (?,?,?,?,?,?)'
  ).run(userId, type, amount, next, ref, now());
  return next;
}

const credit = (userId, amount, type, ref) => change(userId, Math.abs(amount), type, ref);
const debit = (userId, amount, type, ref) => change(userId, -Math.abs(amount), type, ref);

// Take the next RNG stream for this user and advance nonce.
function nextStream(userId) {
  const u = getUser(userId);
  const stream = fair.floats(u.server_seed, u.client_seed, u.nonce);
  db.prepare('UPDATE users SET nonce = nonce + 1 WHERE id = ?').run(userId);
  return { stream, nonce: u.nonce };
}

function logBet(userId, game, bet, win, details) {
  db.prepare(
    'INSERT INTO bets (user_id, game, bet, win, details, created_at) VALUES (?,?,?,?,?,?)'
  ).run(userId, game, bet, win, details ? JSON.stringify(details) : null, now());
}

function fairState(userId) {
  const u = getUser(userId);
  return { serverSeedHash: fair.sha256(u.server_seed), clientSeed: u.client_seed, nonce: u.nonce };
}

function rotateSeed(userId, clientSeed) {
  const u = getUser(userId);
  const revealed = u.server_seed;
  const cs = (clientSeed || u.client_seed).toString().slice(0, 32);
  db.prepare('UPDATE users SET server_seed = ?, client_seed = ?, nonce = 0 WHERE id = ?').run(
    fair.newSeed(),
    cs,
    userId
  );
  return { revealedServerSeed: revealed, ...fairState(userId) };
}

module.exports = {
  createUser, getUser, change, credit, debit, nextStream, logBet, fairState, rotateSeed,
  tx: (fn) => db.transaction(fn),
};
