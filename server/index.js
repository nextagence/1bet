const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const db = require('./db');
const wallet = require('./wallet');
const slots = require('./slots');
const plinko = require('./plinko');
const crash = require('./crash');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_URL = (process.env.PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const NOW_KEY = process.env.NOWPAYMENTS_API_KEY || '';
const NOW_IPN_SECRET = process.env.NOWPAYMENTS_IPN_SECRET || '';
const ADMIN_KEY = process.env.ADMIN_KEY || '';
const MOCK_PAY = process.env.MOCK_PAY === '1' || (!NOW_KEY && process.env.NODE_ENV !== 'production');

// persistent token secret
const secretFile = path.join(__dirname, '..', '.secret');
let SECRET = process.env.AUTH_SECRET;
if (!SECRET) {
  if (!fs.existsSync(secretFile)) fs.writeFileSync(secretFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  SECRET = fs.readFileSync(secretFile, 'utf8');
}

const MIN_BET = 100;
const MAX_BET = 100000;
const PACKAGES = [
  { id: 'p1', usd: 4.99, coins: 50000 },
  { id: 'p2', usd: 9.99, coins: 120000 },
  { id: 'p3', usd: 19.99, coins: 300000 },
  { id: 'p4', usd: 49.99, coins: 900000 },
  { id: 'p5', usd: 99.99, coins: 2000000 },
];
const DAILY_BASE = 2000;

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '20kb' }));
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'same-origin');
  next();
});

// ---------- helpers ----------
const sign = (s) => crypto.createHmac('sha256', SECRET).update(s).digest('hex').slice(0, 32);
const makeToken = (id) => {
  const exp = Date.now() + 30 * 24 * 3600 * 1000;
  return `${id}.${exp}.${sign(`${id}.${exp}`)}`;
};
function readToken(t) {
  if (!t) return null;
  const [id, exp, sig] = String(t).split('.');
  if (!id || !exp || !sig || Number(exp) < Date.now()) return null;
  const good = sign(`${id}.${exp}`);
  if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
  return Number(id);
}
function hashPass(pw, salt = crypto.randomBytes(16).toString('hex')) {
  return `${salt}:${crypto.scryptSync(pw, salt, 32).toString('hex')}`;
}
function checkPass(pw, stored) {
  const [salt, h] = String(stored || '').split(':');
  if (!salt || !h) return false;
  const c = crypto.scryptSync(pw, salt, 32);
  const b = Buffer.from(h, 'hex');
  return b.length === c.length && crypto.timingSafeEqual(b, c);
}

// simple in-memory rate limiter
const hits = new Map();
function limit(key, max, windowMs) {
  const t = Date.now();
  const arr = (hits.get(key) || []).filter((x) => t - x < windowMs);
  arr.push(t);
  hits.set(key, arr);
  return arr.length > max;
}
setInterval(() => hits.clear(), 10 * 60 * 1000).unref();

const ah = (fn) => (req, res) => {
  const handle = (e) => {
    if (e.code === 'insufficient_funds') return res.status(402).json({ error: 'insufficient_funds' });
    if (e.http) return res.status(e.http).json({ error: e.message });
    console.error(e);
    res.status(500).json({ error: 'server_error' });
  };
  try {
    const r = fn(req, res);
    if (r && typeof r.catch === 'function') r.catch(handle);
  } catch (e) {
    handle(e);
  }
};
const bad = (msg, http = 400) => Object.assign(new Error(msg), { http });

function auth(req, res, next) {
  const id = readToken((req.get('authorization') || '').replace(/^Bearer /, ''));
  if (!id || !wallet.getUser(id)) return res.status(401).json({ error: 'unauthorized' });
  if (limit(`u${id}`, 30, 1000)) return res.status(429).json({ error: 'too_many_requests' });
  req.uid = id;
  next();
}
function validBet(b) {
  b = Number(b);
  if (!Number.isInteger(b) || b < MIN_BET || b > MAX_BET) throw bad('bad_bet');
  return b;
}
const publicUser = (u) => ({
  id: u.id, guest: !!u.guest, email: u.email, balance: u.balance, lang: u.lang,
  streak: u.streak, nextBonusAt: u.last_bonus ? u.last_bonus + 24 * 3600 * 1000 : 0,
  freeSpins: u.free_spins, freeSpinSlot: u.free_spin_slot, freeSpinBet: u.free_spin_bet,
});

// ---------- public config ----------
app.get('/api/config', (req, res) => {
  res.json({
    minBet: MIN_BET, maxBet: MAX_BET, packages: PACKAGES, themes: slots.THEMES,
    plinko: { rows: plinko.ROWS, tables: plinko.TABLES },
    crash: { growth: crash.GROWTH },
    paymentsMode: NOW_KEY ? 'crypto' : MOCK_PAY ? 'mock' : 'off',
    lines: slots.LINES,
  });
});

// ---------- auth ----------
app.post('/api/auth/guest', ah((req, res) => {
  if (limit(`g${req.ip}`, 10, 3600 * 1000)) throw bad('too_many_requests', 429);
  const id = wallet.createUser({ lang: String(req.body.lang || 'en').slice(0, 5) });
  res.json({ token: makeToken(id), user: publicUser(wallet.getUser(id)) });
}));

app.post('/api/auth/register', ah((req, res) => {
  if (limit(`r${req.ip}`, 10, 3600 * 1000)) throw bad('too_many_requests', 429);
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || password.length < 6) throw bad('bad_credentials');
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw bad('email_taken', 409);
  const tokenId = readToken((req.get('authorization') || '').replace(/^Bearer /, ''));
  const guest = tokenId && wallet.getUser(tokenId);
  if (guest && guest.guest) {
    db.prepare('UPDATE users SET email = ?, pass_hash = ?, guest = 0 WHERE id = ?').run(email, hashPass(password), guest.id);
    return res.json({ token: makeToken(guest.id), user: publicUser(wallet.getUser(guest.id)) });
  }
  const id = wallet.createUser({ email, passHash: hashPass(password), guest: 0 });
  res.json({ token: makeToken(id), user: publicUser(wallet.getUser(id)) });
}));

app.post('/api/auth/login', ah((req, res) => {
  if (limit(`l${req.ip}`, 20, 3600 * 1000)) throw bad('too_many_requests', 429);
  const email = String(req.body.email || '').trim().toLowerCase();
  const u = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!u || !checkPass(String(req.body.password || ''), u.pass_hash)) throw bad('bad_credentials', 401);
  res.json({ token: makeToken(u.id), user: publicUser(u) });
}));

app.get('/api/me', auth, ah((req, res) => {
  const u = wallet.getUser(req.uid);
  const firstPurchase = !db.prepare("SELECT 1 FROM payments WHERE user_id = ? AND status = 'credited'").get(req.uid);
  res.json({ user: publicUser(u), fair: wallet.fairState(req.uid), firstPurchase });
}));

app.post('/api/lang', auth, ah((req, res) => {
  db.prepare('UPDATE users SET lang = ? WHERE id = ?').run(String(req.body.lang || 'en').slice(0, 5), req.uid);
  res.json({ ok: true });
}));

// ---------- fairness ----------
app.post('/api/fair/rotate', auth, ah((req, res) => {
  res.json(wallet.rotateSeed(req.uid, req.body.clientSeed));
}));

// ---------- daily bonus ----------
app.post('/api/bonus/daily', auth, ah((req, res) => {
  const out = wallet.tx(() => {
    const u = wallet.getUser(req.uid);
    const t = Date.now();
    if (u.last_bonus && t - u.last_bonus < 24 * 3600 * 1000) throw bad('bonus_not_ready');
    const streak = u.last_bonus && t - u.last_bonus < 48 * 3600 * 1000 ? Math.min(u.streak + 1, 7) : 1;
    const amount = DAILY_BASE * streak;
    db.prepare('UPDATE users SET streak = ?, last_bonus = ? WHERE id = ?').run(streak, t, req.uid);
    const balance = wallet.credit(req.uid, amount, 'daily_bonus', `streak${streak}`);
    return { amount, streak, balance };
  })();
  res.json(out);
}));

// ---------- slots ----------
app.post('/api/slots/:theme/spin', auth, ah((req, res) => {
  const theme = req.params.theme;
  if (!slots.THEMES[theme]) throw bad('bad_theme', 404);
  const out = wallet.tx(() => {
    const u = wallet.getUser(req.uid);
    let bet, free = false;
    if (u.free_spins > 0) {
      if (u.free_spin_slot !== theme) throw bad('free_spins_pending_other_slot');
      bet = u.free_spin_bet;
      free = true;
    } else {
      bet = validBet(req.body.bet);
      wallet.debit(req.uid, bet, 'bet_slot', theme);
    }
    const { stream, nonce } = wallet.nextStream(req.uid);
    const r = slots.spin(stream);
    const win = Math.floor(r.mult * bet);
    let balance = win > 0 ? wallet.credit(req.uid, win, 'win_slot', theme) : wallet.getUser(req.uid).balance;

    let fsLeft = free ? u.free_spins - 1 : 0;
    let fsWinTotal = free ? u.free_spin_win + win : 0;
    let fsAwarded = 0;
    if (r.freeSpins) {
      fsAwarded = r.freeSpins;
      fsLeft += fsAwarded;
    }
    const finished = free && fsLeft === 0;
    db.prepare(
      'UPDATE users SET free_spins = ?, free_spin_slot = ?, free_spin_bet = ?, free_spin_win = ? WHERE id = ?'
    ).run(fsLeft, fsLeft > 0 ? theme : null, fsLeft > 0 ? bet : 0, fsLeft > 0 ? fsWinTotal : 0, req.uid);
    wallet.logBet(req.uid, `slot:${theme}`, free ? 0 : bet, win, { free, nonce });
    return {
      grid: r.grid, wins: r.wins, scatterCount: r.scatterCount, bet, win, balance,
      free, freeSpinsLeft: fsLeft, freeSpinsAwarded: fsAwarded, freeSpinsTotalWin: finished ? fsWinTotal : null,
      fair: wallet.fairState(req.uid), nonce,
    };
  })();
  res.json(out);
}));

// ---------- plinko ----------
app.post('/api/plinko/drop', auth, ah((req, res) => {
  const risk = String(req.body.risk || 'medium');
  if (!plinko.TABLES[risk]) throw bad('bad_risk');
  const bet = validBet(req.body.bet);
  const out = wallet.tx(() => {
    wallet.debit(req.uid, bet, 'bet_plinko', risk);
    const { stream, nonce } = wallet.nextStream(req.uid);
    const d = plinko.drop(stream, risk);
    const win = Math.floor(bet * d.mult);
    const balance = win > 0 ? wallet.credit(req.uid, win, 'win_plinko', risk) : wallet.getUser(req.uid).balance;
    wallet.logBet(req.uid, `plinko:${risk}`, bet, win, { bucket: d.bucket, nonce });
    return { path: d.path, bucket: d.bucket, mult: d.mult, bet, win, balance, nonce };
  })();
  res.json(out);
}));

// ---------- crash ----------
function settleCrash(roundId, uid, win, extra = {}) {
  db.prepare('UPDATE crash_rounds SET settled = 1 WHERE id = ?').run(roundId);
  const r = db.prepare('SELECT bet FROM crash_rounds WHERE id = ?').get(roundId);
  if (win > 0) wallet.credit(uid, win, 'win_crash', roundId);
  wallet.logBet(uid, 'crash', r.bet, win, extra);
}

app.post('/api/crash/start', auth, ah((req, res) => {
  const bet = validBet(req.body.bet);
  let auto = req.body.autoCashout == null || req.body.autoCashout === '' ? null : Number(req.body.autoCashout);
  if (auto !== null && (!(auto >= 1.01) || auto > 1000)) throw bad('bad_auto');
  const out = wallet.tx(() => {
    // close stale unsettled rounds as losses
    const stale = db.prepare('SELECT * FROM crash_rounds WHERE user_id = ? AND settled = 0').all(req.uid);
    for (const s of stale) settleCrash(s.id, req.uid, 0, { stale: true });
    wallet.debit(req.uid, bet, 'bet_crash');
    const { stream, nonce } = wallet.nextStream(req.uid);
    const cp = crash.crashPoint(stream.next().value);
    const id = crypto.randomBytes(8).toString('hex');
    const startedAt = Date.now();
    db.prepare('INSERT INTO crash_rounds (id, user_id, bet, crash_point, started_at) VALUES (?,?,?,?,?)').run(id, req.uid, bet, cp, startedAt);
    const base = { roundId: id, startedAt, serverNow: startedAt, nonce };
    if (auto !== null) {
      const won = auto <= cp;
      const win = won ? Math.floor(bet * auto) : 0;
      settleCrash(id, req.uid, win, { auto, cp, nonce });
      return { ...base, result: { outcome: won ? 'auto_win' : 'auto_loss', crashPoint: cp, cashoutAt: won ? auto : null, win } , balance: wallet.getUser(req.uid).balance };
    }
    return { ...base, balance: wallet.getUser(req.uid).balance };
  })();
  res.json(out);
}));

app.post('/api/crash/cashout', auth, ah((req, res) => {
  const out = wallet.tx(() => {
    const r = db.prepare('SELECT * FROM crash_rounds WHERE id = ? AND user_id = ?').get(String(req.body.roundId || ''), req.uid);
    if (!r) throw bad('no_round', 404);
    if (r.settled) throw bad('round_settled', 409);
    const m = crash.multAt(Date.now() - r.started_at);
    if (m >= r.crash_point) {
      settleCrash(r.id, req.uid, 0, { cp: r.crash_point });
      return { crashed: true, crashPoint: r.crash_point, win: 0, balance: wallet.getUser(req.uid).balance };
    }
    const win = Math.floor(r.bet * m);
    settleCrash(r.id, req.uid, win, { cp: r.crash_point, cashout: m });
    return { crashed: false, cashoutAt: m, crashPoint: r.crash_point, win, balance: wallet.getUser(req.uid).balance };
  })();
  res.json(out);
}));

app.get('/api/crash/status', auth, ah((req, res) => {
  const out = wallet.tx(() => {
    const r = db.prepare('SELECT * FROM crash_rounds WHERE id = ? AND user_id = ?').get(String(req.query.roundId || ''), req.uid);
    if (!r) throw bad('no_round', 404);
    const elapsed = Date.now() - r.started_at;
    if (!r.settled && elapsed >= crash.timeToMult(r.crash_point)) {
      settleCrash(r.id, req.uid, 0, { cp: r.crash_point });
    }
    const done = db.prepare('SELECT settled FROM crash_rounds WHERE id = ?').get(r.id).settled;
    const crashed = elapsed >= crash.timeToMult(r.crash_point);
    return crashed
      ? { crashed: true, crashPoint: r.crash_point, settled: !!done, balance: wallet.getUser(req.uid).balance }
      : { crashed: false, mult: crash.multAt(elapsed), serverNow: Date.now() };
  })();
  res.json(out);
}));

// ---------- history ----------
app.get('/api/history', auth, ah((req, res) => {
  const rows = db.prepare('SELECT game, bet, win, created_at FROM bets WHERE user_id = ? ORDER BY id DESC LIMIT 30').all(req.uid);
  res.json({ rows });
}));

// ---------- shop (crypto) ----------
function creditPayment(orderId, providerId) {
  return wallet.tx(() => {
    const p = db.prepare('SELECT * FROM payments WHERE order_id = ?').get(orderId);
    if (!p) throw bad('no_order', 404);
    if (p.status === 'credited') return false; // idempotent
    wallet.credit(p.user_id, p.coins, 'purchase', orderId);
    db.prepare("UPDATE payments SET status = 'credited', provider_id = COALESCE(?, provider_id), credited_at = ? WHERE id = ?").run(providerId || null, Date.now(), p.id);
    return true;
  })();
}

app.post('/api/shop/buy', auth, ah(async (req, res) => {
  const pack = PACKAGES.find((p) => p.id === req.body.packageId);
  if (!pack) throw bad('bad_package');
  if (!NOW_KEY && !MOCK_PAY) throw bad('payments_off', 503);
  const first = !db.prepare("SELECT 1 FROM payments WHERE user_id = ? AND status = 'credited'").get(req.uid);
  const coins = first ? pack.coins * 2 : pack.coins; // first-purchase x2
  const orderId = `o${Date.now()}${crypto.randomBytes(3).toString('hex')}u${req.uid}`;
  db.prepare('INSERT INTO payments (user_id, order_id, package_id, usd, coins, provider, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(req.uid, orderId, pack.id, pack.usd, coins, NOW_KEY ? 'nowpayments' : 'mock', Date.now());
  if (!NOW_KEY) return res.json({ url: `/mock-pay.html?order=${orderId}&coins=${coins}&usd=${pack.usd}`, orderId, coins });
  try {
    const r = await fetch('https://api.nowpayments.io/v1/invoice', {
      method: 'POST',
      headers: { 'x-api-key': NOW_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        price_amount: pack.usd, price_currency: 'usd', order_id: orderId,
        order_description: `${coins} game coins`,
        ipn_callback_url: `${PUBLIC_URL}/api/ipn/nowpayments`,
        success_url: `${PUBLIC_URL}/?paid=1`, cancel_url: `${PUBLIC_URL}/?paid=0`,
      }),
    });
    const j = await r.json();
    if (!r.ok || !j.invoice_url) throw new Error(JSON.stringify(j));
    db.prepare('UPDATE payments SET provider_id = ? WHERE order_id = ?').run(String(j.id || ''), orderId);
    res.json({ url: j.invoice_url, orderId, coins });
  } catch (e) {
    console.error('nowpayments error', e.message);
    res.status(502).json({ error: 'payment_provider_error' });
  }
}));

// NOWPayments IPN: signature = HMAC-SHA512 of body with keys sorted recursively, secret = IPN secret
function sortKeys(o) {
  if (Array.isArray(o)) return o.map(sortKeys);
  if (o && typeof o === 'object') return Object.keys(o).sort().reduce((a, k) => ((a[k] = sortKeys(o[k])), a), {});
  return o;
}
app.post('/api/ipn/nowpayments', (req, res) => {
  try {
    if (!NOW_IPN_SECRET) return res.status(503).end();
    const sig = String(req.get('x-nowpayments-sig') || '');
    const calc = crypto.createHmac('sha512', NOW_IPN_SECRET).update(JSON.stringify(sortKeys(req.body))).digest('hex');
    if (sig.length !== calc.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(calc))) return res.status(401).end();
    const { order_id, payment_status, payment_id } = req.body;
    if (payment_status === 'finished') creditPayment(String(order_id), String(payment_id || ''));
    else if (['failed', 'expired', 'refunded'].includes(payment_status))
      db.prepare("UPDATE payments SET status = ? WHERE order_id = ? AND status != 'credited'").run(payment_status, String(order_id));
    res.json({ ok: true });
  } catch (e) {
    console.error('ipn error', e.message);
    res.status(500).end();
  }
});

// Test-only fake payment page endpoint
if (MOCK_PAY && !NOW_KEY) {
  app.post('/api/mock/pay', auth, ah((req, res) => {
    const o = db.prepare('SELECT * FROM payments WHERE order_id = ? AND user_id = ?').get(String(req.body.orderId || ''), req.uid);
    if (!o) throw bad('no_order', 404);
    creditPayment(o.order_id, 'mock');
    res.json({ ok: true, balance: wallet.getUser(req.uid).balance });
  }));
}

// ---------- admin ----------
app.get('/api/admin/stats', (req, res) => {
  if (!ADMIN_KEY || req.get('x-admin-key') !== ADMIN_KEY) return res.status(401).json({ error: 'unauthorized' });
  const g = db.prepare("SELECT game, COUNT(*) n, SUM(bet) wagered, SUM(win) won FROM bets GROUP BY game").all()
    .map((r) => ({ ...r, rtp: r.wagered ? +(r.won / r.wagered * 100).toFixed(2) : null }));
  res.json({
    users: db.prepare('SELECT COUNT(*) n, SUM(guest) guests FROM users').get(),
    revenue: db.prepare("SELECT COUNT(*) n, SUM(usd) usd FROM payments WHERE status = 'credited'").get(),
    games: g,
  });
});

app.use(express.static(path.join(__dirname, '..', 'public')));

if (require.main === module) {
  app.listen(PORT, () => console.log(`casino mvp on :${PORT}  payments=${NOW_KEY ? 'crypto' : MOCK_PAY ? 'mock' : 'off'}`));
}
module.exports = app;
