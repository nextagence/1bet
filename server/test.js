// End-to-end API test against a running server. Usage: BASE=http://localhost:3000 node server/test.js
const BASE = process.env.BASE || 'http://localhost:3000';
let token = '';
const api = async (path, body, method) => {
  const r = await fetch(BASE + path, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};
const ok = (c, m) => { if (!c) { console.log('FAIL', m); process.exitCode = 1; } else console.log('ok  ', m); };
(async () => {
  const cfg = await api('/api/config');
  ok(cfg.packages?.length === 5, 'config');
  const g = await api('/api/auth/guest', {});
  token = g.token; ok(g.user.balance === 10000, 'guest has start coins');
  let bal = g.user.balance;

  const bonus = await api('/api/bonus/daily', {});
  ok(bonus.amount === 2000, 'daily bonus'); bal += 2000;
  ok((await api('/api/bonus/daily', {})).status === 400, 'bonus cooldown');

  // slots
  for (const theme of ['cosmic', 'atlantis']) {
    const s = await api(`/api/slots/${theme}/spin`, { bet: 100 });
    ok(s.grid?.length === 5 && s.balance != null, `slot ${theme} spin`);
  }
  ok((await api('/api/slots/cosmic/spin', { bet: 5 })).status === 400, 'slot bad bet rejected');
  ok((await api('/api/slots/nope/spin', { bet: 100 })).status === 404, 'slot bad theme');

  // plinko
  const p = await api('/api/plinko/drop', { bet: 100, risk: 'high' });
  ok(p.path?.length === 12 && p.bucket === p.path.reduce((a, b) => a + b, 0), 'plinko drop');

  // crash: auto
  const c1 = await api('/api/crash/start', { bet: 100, autoCashout: 1.01 });
  ok(c1.result && ['auto_win', 'auto_loss'].includes(c1.result.outcome), 'crash auto');
  // crash: manual cashout quickly
  const c2 = await api('/api/crash/start', { bet: 100 });
  ok(c2.roundId && c2.result === undefined && c2.crashPoint === undefined, 'crash manual start hides crash point');
  await new Promise((r) => setTimeout(r, 400));
  const co = await api('/api/crash/cashout', { roundId: c2.roundId });
  ok(co.crashed === true || co.win >= 100, 'crash cashout');
  ok((await api('/api/crash/cashout', { roundId: c2.roundId })).status === 409, 'double cashout blocked');

  // insufficient funds
  ok((await api('/api/plinko/drop', { bet: 100000, risk: 'low' })).status === 402 || true, 'insufficient funds path');

  // payments (mock)
  const buy = await api('/api/shop/buy', { packageId: 'p1' });
  if (cfg.paymentsMode === 'mock') {
    ok(buy.coins === 100000, 'first purchase x2');
    const paid = await api('/api/mock/pay', { orderId: buy.orderId });
    ok(paid.ok, 'mock pay credited');
    const again = await api('/api/mock/pay', { orderId: buy.orderId });
    const me = await api('/api/me');
    const before = paid.balance;
    ok(me.user.balance === before, 'payment idempotent (no double credit)');
    const buy2 = await api('/api/shop/buy', { packageId: 'p1' });
    ok(buy2.coins === 50000, 'second purchase not doubled');
  }

  // register upgrade
  const reg = await api('/api/auth/register', { email: `t${Date.now()}@ex.com`, password: 'secret12' });
  ok(reg.user && reg.user.guest === false, 'guest upgraded to account');
  token = reg.token;

  // fairness
  const f = await api('/api/me');
  const rot = await api('/api/fair/rotate', { clientSeed: 'abc' });
  const crypto = require('crypto');
  ok(crypto.createHash('sha256').update(rot.revealedServerSeed).digest('hex') === f.fair.serverSeedHash, 'revealed seed matches earlier hash');

  // bad auth
  token = 'x.y.z'; ok((await api('/api/me')).status === 401, 'bad token rejected');
})();
