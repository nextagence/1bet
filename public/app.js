(() => {
'use strict';
const $ = (s, el = document) => el.querySelector(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const S = { token: localStorage.getItem('token'), user: null, cfg: null, dict: {}, fb: {}, lang: 'en', firstPurchase: true,
  fair: null, disp: 0, bet: { slot: 1000, crash: 1000, plinko: 1000 }, cleanup: null };
const t = (k) => S.dict[k] ?? S.fb[k] ?? k;
const fmt = (n) => Math.floor(n).toLocaleString('en-US');
const view = $('#view');

// ---------- api ----------
async function api(path, body, method) {
  const r = await fetch('/api' + path, {
    method: method || (body !== undefined ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(S.token ? { Authorization: 'Bearer ' + S.token } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error || 'error'); e.status = r.status; throw e; }
  return j;
}
function toast(msg, ms = 2200) {
  const el = $('#toast'); el.textContent = msg; el.classList.remove('hidden');
  clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.add('hidden'), ms);
}
function modal(html) { $('#modalbox').innerHTML = html; $('#modal').classList.remove('hidden'); }
function closeModal() { $('#modal').classList.add('hidden'); }
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });

function setDisp(n) { S.disp = n; $('#balv').textContent = fmt(n); }
function setBalance(n) { S.user.balance = n; setDisp(n); }

function onErr(e) {
  if (e.status === 402) {
    modal(`<h3>${t('no_funds')}</h3><div class="row"><button class="btn" id="m-shop">${t('shop')}</button><button class="ghost" id="m-x">✕</button></div>`);
    $('#m-shop').onclick = () => { closeModal(); location.hash = '#/shop'; };
    $('#m-x').onclick = closeModal;
  } else if (e.message === 'bad_bet') toast(t('min_bet'));
  else if (e.message === 'bonus_not_ready') toast(t('bonus_wait'));
  else if (e.message === 'bad_credentials') toast(t('bad_credentials'));
  else toast(t('error') + (e.message ? ` (${e.message})` : ''));
}

// ---------- i18n ----------
async function loadLang(code) {
  const j = await fetch(`/i18n/${code}.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  S.dict = j || {};
  S.lang = j ? code : 'en';
  document.documentElement.lang = S.lang;
  document.documentElement.dir = S.lang === 'ar' ? 'rtl' : 'ltr';
  localStorage.setItem('lang', S.lang);
}

// ---------- boot ----------
async function boot() {
  const list = (await fetch('/i18n/index.json').then((r) => r.json())).langs;
  const sel = $('#langsel');
  sel.innerHTML = list.map(([c, n]) => `<option value="${c}">${n}</option>`).join('');
  S.fb = await fetch('/i18n/en.json').then((r) => r.json());
  const want = localStorage.getItem('lang') || (navigator.language || 'en').slice(0, 2);
  await loadLang(list.some(([c]) => c === want) ? want : 'en');
  sel.value = S.lang;
  sel.onchange = async () => { await loadLang(sel.value); api('/lang', { lang: S.lang }).catch(() => {}); chrome(); route(); };

  S.cfg = await api('/config');
  await ensureUser();
  chrome();
  $('#bal').onclick = () => (location.hash = '#/shop');
  $('#acctbtn').onclick = account;
  window.addEventListener('hashchange', route);
  if (new URLSearchParams(location.search).get('paid') === '1') { toast(t('paid_ok'), 3000); history.replaceState(null, '', '/'); }
  route();
}
async function ensureUser() {
  try {
    if (!S.token) throw new Error('no token');
    const me = await api('/me');
    S.user = me.user; S.fair = me.fair; S.firstPurchase = me.firstPurchase;
  } catch {
    const g = await api('/auth/guest', { lang: S.lang });
    S.token = g.token; localStorage.setItem('token', g.token); S.user = g.user; S.firstPurchase = true;
  }
  setDisp(S.user.balance);
}
async function refreshMe() {
  const me = await api('/me'); S.user = me.user; S.fair = me.fair; S.firstPurchase = me.firstPurchase; setDisp(me.user.balance);
}
function chrome() {
  $('#acctbtn').textContent = S.user.guest ? '👤 ' + t('login') : '👤 ' + (S.user.email || '').split('@')[0].slice(0, 12);
  $('#foot').textContent = t('notice');
}

// ---------- router ----------
function route() {
  if (S.cleanup) { S.cleanup(); S.cleanup = null; }
  const h = location.hash.replace(/^#\/?/, '');
  const [a, b] = h.split('/');
  if (a === 'slot' && S.cfg.themes[b]) return viewSlot(b);
  if (a === 'crash') return viewCrash();
  if (a === 'plinko') return viewPlinko();
  if (a === 'shop') return viewShop();
  viewLobby();
}
const backLink = () => `<p><a href="#/" class="mute">← ${t('back')}</a></p>`;

// ---------- bet control ----------
const PRESETS = [100, 500, 1000, 5000, 10000, 50000];
function betControl(key) {
  return `<div class="betbox"><span class="mute">${t('bet')}</span>
    <button data-d="-1">−</button><input id="bet-${key}" type="number" inputmode="numeric" value="${S.bet[key]}" min="${S.cfg.minBet}" max="${S.cfg.maxBet}">
    <button data-d="1">+</button></div>
    <div class="chips" id="chips-${key}">${PRESETS.map((p) => `<span class="chip" data-v="${p}">${p >= 1000 ? p / 1000 + 'K' : p}</span>`).join('')}</div>`;
}
function bindBet(key) {
  const inp = $(`#bet-${key}`);
  const set = (v) => { v = Math.max(S.cfg.minBet, Math.min(S.cfg.maxBet, Math.floor(v) || S.cfg.minBet)); inp.value = v; S.bet[key] = v; };
  inp.onchange = () => set(Number(inp.value));
  view.querySelectorAll('.betbox button').forEach((b) => (b.onclick = () => {
    const cur = Number(inp.value); const i = PRESETS.findIndex((p) => p >= cur);
    const d = Number(b.dataset.d); const idx = Math.max(0, Math.min(PRESETS.length - 1, (i < 0 ? PRESETS.length - 1 : i) + d));
    set(PRESETS[idx]);
  }));
  $(`#chips-${key}`).onclick = (e) => { if (e.target.dataset.v) set(Number(e.target.dataset.v)); };
  return () => { set(Number(inp.value)); return S.bet[key]; };
}

// ---------- lobby ----------
function viewLobby() {
  const th = S.cfg.themes;
  const cards = [
    ['#/slot/cosmic', th.cosmic.name, '5×3 · 10 lines', th.cosmic.bg, '🪐'],
    ['#/slot/atlantis', th.atlantis.name, '5×3 · 10 lines', th.atlantis.bg, '🔱'],
    ['#/crash', 'Crash', 'x1 → x1000', ['#3a0d1f', '#8a1c3b'], '🚀'],
    ['#/plinko', 'Plinko', '12 rows', ['#0d2f2a', '#14806f'], '🎯'],
  ];
  view.innerHTML = `
    <div class="bonus" id="bonusbar"></div>
    <h2>${t('lobby')}</h2>
    <div class="grid">${cards.map(([h, n, s, bg, em]) => `
      <a class="gcard" href="${h}" style="background:linear-gradient(135deg,${bg[0]},${bg[1]})"><span class="em">${em}</span><h3>${n}</h3><small>${s}</small></a>`).join('')}</div>`;
  const bar = $('#bonusbar');
  const draw = () => {
    const left = S.user.nextBonusAt - Date.now();
    if (left <= 0) {
      bar.innerHTML = `<div>🎁 <b>${t('daily')}</b> <span class="mute">+${fmt(2000 * Math.min((S.user.streak || 0) + 1, 7))} ${t('coins')}</span></div><button class="btn" id="claim">${t('claim')}</button>`;
      $('#claim').onclick = async () => {
        try { const r = await api('/bonus/daily', {}); setBalance(r.balance); S.user.streak = r.streak; S.user.nextBonusAt = Date.now() + 86400000; toast(`+${fmt(r.amount)} 🪙`); draw(); }
        catch (e) { onErr(e); }
      };
    } else {
      const h = Math.floor(left / 3600000), m = Math.floor((left % 3600000) / 60000), s = Math.floor((left % 60000) / 1000);
      bar.innerHTML = `<div>🎁 <b>${t('daily')}</b></div><div class="mute">${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}</div>`;
    }
  };
  draw();
  const iv = setInterval(() => { if (S.user.nextBonusAt - Date.now() > 0) draw(); }, 1000);
  S.cleanup = () => clearInterval(iv);
}

// ---------- slot ----------
function viewSlot(theme) {
  const th = S.cfg.themes[theme];
  const SYM = th.symbols;
  let busy = false, stopped = false;
  view.innerHTML = `${backLink()}<h2>${th.name}</h2>
    <div id="fsbar" class="fsbar hidden"></div>
    <div class="slot-wrap" style="background:linear-gradient(160deg,${th.bg[0]},${th.bg[1]})">
      <div class="reels">${[0, 1, 2, 3, 4].map((r) => `<div class="reel">${[0, 1, 2].map((w) => `<div class="cell" id="c${r}${w}">${SYM[(r * 3 + w) % 7]}</div>`).join('')}</div>`).join('')}</div>
    </div>
    <div class="winbar" id="winbar"></div>
    <div class="panel row" style="justify-content:space-between">
      <div id="betarea">${betControl('slot')}</div>
      <button class="btn big" id="spin">${t('spin')}</button>
    </div>`;
  const getBet = bindBet('slot');
  const cell = (r, w) => $(`#c${r}${w}`);
  const fsbar = $('#fsbar');
  const showFs = (n, bet) => {
    if (n > 0) { fsbar.classList.remove('hidden'); fsbar.textContent = `✨ ${t('free_spins')}: ${n} (${t('bet')} ${fmt(bet)})`; $('#betarea').style.opacity = .4; }
    else { fsbar.classList.add('hidden'); $('#betarea').style.opacity = 1; }
  };
  if (S.user.freeSpins > 0 && S.user.freeSpinSlot === theme) showFs(S.user.freeSpins, S.user.freeSpinBet);

  async function spin() {
    if (busy) return; busy = true; $('#spin').disabled = true;
    document.querySelectorAll('.cell').forEach((c) => c.classList.remove('win'));
    $('#winbar').textContent = '';
    const bet = getBet();
    const timers = [];
    const spinning = new Set([0, 1, 2, 3, 4]);
    document.querySelectorAll('.cell').forEach((c) => c.classList.add('spinning'));
    const iv = setInterval(() => spinning.forEach((r) => [0, 1, 2].forEach((w) => (cell(r, w).textContent = SYM[Math.floor(Math.random() * SYM.length)]))), 70);
    let res;
    try {
      res = await api(`/slots/${theme}/spin`, { bet });
    } catch (e) {
      clearInterval(iv); document.querySelectorAll('.cell').forEach((c) => c.classList.remove('spinning'));
      busy = false; $('#spin').disabled = false; onErr(e); return;
    }
    if (!res.free) setDisp(S.disp - res.bet);
    for (let r = 0; r < 5; r++) {
      await sleep(r === 0 ? 450 : 260);
      if (stopped) { clearInterval(iv); return; }
      spinning.delete(r);
      for (let w = 0; w < 3; w++) { const c = cell(r, w); c.textContent = SYM[res.grid[r][w]]; c.classList.remove('spinning'); }
    }
    clearInterval(iv);
    for (const w of res.wins) for (let r = 0; r < w.count; r++) cell(r, S.cfg.lines[w.line][r]).classList.add('win');
    if (res.scatterCount >= 3) for (let r = 0; r < 5; r++) for (let w = 0; w < 3; w++) if (res.grid[r][w] === 8) cell(r, w).classList.add('win');
    if (res.win > 0) $('#winbar').textContent = `${t('won')} +${fmt(res.win)} 🪙`;
    setBalance(res.balance);
    S.user.freeSpins = res.freeSpinsLeft; S.user.freeSpinSlot = res.freeSpinsLeft ? theme : null; S.user.freeSpinBet = res.freeSpinsLeft ? res.bet : 0;
    showFs(res.freeSpinsLeft, res.bet);
    if (res.freeSpinsAwarded) toast(`✨ +${res.freeSpinsAwarded} ${t('free_spins')}`, 2500);
    if (res.freeSpinsTotalWin != null) { $('#winbar').textContent = `${t('total_win')}: +${fmt(res.freeSpinsTotalWin)} 🪙`; }
    busy = false; $('#spin').disabled = false;
    if (res.freeSpinsLeft > 0 && !stopped) { await sleep(1300); if (!stopped) spin(); }
  }
  $('#spin').onclick = spin;
  S.cleanup = () => { stopped = true; };
}

// ---------- crash ----------
function viewCrash() {
  const G = S.cfg.crash.growth;
  view.innerHTML = `${backLink()}<h2>🚀 Crash</h2>
    <canvas id="cv" width="900" height="380"></canvas>
    <div class="mult-big" id="mult">1.00x</div>
    <div class="winbar" id="winbar"></div>
    <div class="panel row" style="justify-content:space-between">
      <div>${betControl('crash')}<div class="betbox" style="margin-top:8px"><span class="mute">${t('auto')}</span><input id="auto" type="number" step="0.1" min="1.01" placeholder="—" style="width:90px"></div></div>
      <button class="btn big" id="go">${t('start')}</button>
    </div>`;
  const getBet = bindBet('crash');
  const cv = $('#cv'), ctx = cv.getContext('2d');
  const multEl = $('#mult'), go = $('#go');
  let phase = 'idle', raf = 0, poll = 0, cur = null, dead = false;
  const mAt = (ms) => Math.floor(Math.exp((G * ms) / 1000) * 100) / 100;

  function draw(elapsed, m, color) {
    const W = cv.width, H = cv.height, P = 36;
    ctx.clearRect(0, 0, W, H);
    const maxT = Math.max(elapsed, 6000), maxM = Math.max(m * 1.15, 2);
    ctx.strokeStyle = '#2a2560'; ctx.fillStyle = '#7f78b8'; ctx.font = '22px sans-serif'; ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const y = H - P - ((H - 2 * P) * i) / 4; ctx.beginPath(); ctx.moveTo(P, y); ctx.lineTo(W - 10, y); ctx.stroke();
      ctx.fillText((1 + ((maxM - 1) * i) / 4).toFixed(1) + 'x', 4, y - 6);
    }
    ctx.beginPath(); ctx.lineWidth = 4; ctx.strokeStyle = color; ctx.lineJoin = 'round';
    const steps = 80; let ex = P, ey = H - P;
    for (let i = 0; i <= steps; i++) {
      const tt = (elapsed * i) / steps; const mm = Math.exp((G * tt) / 1000);
      const x = P + ((W - P - 20) * tt) / maxT, y = H - P - ((H - 2 * P) * (mm - 1)) / (maxM - 1);
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); ex = x; ey = y;
    }
    ctx.stroke();
    ctx.font = '40px sans-serif'; ctx.fillText(color === '#ff5470' ? '💥' : '🚀', ex - 14, ey - 6);
  }
  draw(0, 1, '#35e08b');

  function stopLoops() { cancelAnimationFrame(raf); clearInterval(poll); }
  function endRound(crashPoint, wonAmount, cashAt) {
    stopLoops(); phase = 'idle';
    if (cashAt) { multEl.className = 'mult-big win'; multEl.textContent = cashAt.toFixed(2) + 'x'; $('#winbar').textContent = `${t('won')} +${fmt(wonAmount)} 🪙`; }
    else { multEl.className = 'mult-big crash'; multEl.textContent = `${t('crashed')} ${crashPoint.toFixed(2)}x`; draw(Math.log(crashPoint) / G * 1000, crashPoint, '#ff5470'); }
    go.textContent = t('start'); go.className = 'btn big'; go.disabled = false;
  }

  function animateTo(startedAt, offset, target, onDone) {
    const run = () => {
      if (dead) return;
      const el = Date.now() + offset - startedAt; const m = mAt(Math.max(0, el));
      if (target && m >= target) { onDone(); return; }
      multEl.className = 'mult-big'; multEl.textContent = m.toFixed(2) + 'x'; draw(Math.max(0, el), m, '#35e08b');
      raf = requestAnimationFrame(run);
    };
    run();
  }

  go.onclick = async () => {
    if (phase === 'running') { // manual cashout
      go.disabled = true;
      try {
        const r = await api('/crash/cashout', { roundId: cur.roundId });
        setBalance(r.balance);
        r.crashed ? endRound(r.crashPoint) : endRound(r.crashPoint, r.win, r.cashoutAt);
      } catch (e) { onErr(e); go.disabled = false; }
      return;
    }
    if (phase !== 'idle') return;
    const bet = getBet(); const autoV = $('#auto').value;
    go.disabled = true; $('#winbar').textContent = '';
    let r;
    try { r = await api('/crash/start', { bet, autoCashout: autoV === '' ? null : Number(autoV) }); }
    catch (e) { go.disabled = false; onErr(e); return; }
    cur = r; phase = 'running'; setDisp(S.disp - bet);
    const offset = r.serverNow - Date.now();
    if (r.result) { // auto cash-out: result known, just animate it
      go.textContent = '…';
      const won = r.result.outcome === 'auto_win';
      const target = won ? r.result.cashoutAt : r.result.crashPoint;
      animateTo(r.startedAt, offset, target, () => { if (won) endRound(r.result.crashPoint, r.result.win, r.result.cashoutAt); else endRound(r.result.crashPoint); setBalance(r.balance); });
      return;
    }
    go.textContent = t('cashout'); go.className = 'btn big green'; go.disabled = false;
    animateTo(r.startedAt, offset, 0, () => {});
    poll = setInterval(async () => {
      if (phase !== 'running') return;
      try { const s = await api(`/crash/status?roundId=${r.roundId}`); if (s.crashed && phase === 'running') { setBalance(s.balance); endRound(s.crashPoint); } } catch {}
    }, 250);
  };
  S.cleanup = () => { dead = true; stopLoops(); };
}

// ---------- plinko ----------
function viewPlinko() {
  const ROWS = S.cfg.plinko.rows;
  let risk = 'medium', dead = false, inflight = 0;
  view.innerHTML = `${backLink()}<h2>🎯 Plinko</h2>
    <canvas id="cv" width="640" height="540"></canvas>
    <div class="winbar" id="winbar"></div>
    <div class="panel row" style="justify-content:space-between">
      <div>${betControl('plinko')}
        <div class="chips" id="risk" style="margin-top:8px"><span class="mute">${t('risk')}:</span>
          ${['low', 'medium', 'high'].map((r) => `<span class="chip ${r === risk ? 'on' : ''}" data-r="${r}">${t(r)}</span>`).join('')}</div></div>
      <button class="btn big" id="go">${t('drop')}</button>
    </div>`;
  const getBet = bindBet('plinko');
  const cv = $('#cv'), ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height, cx = W / 2, dx = (W - 40) / (ROWS + 1), y0 = 40, dy = (H - 120) / ROWS;
  const balls = []; const recent = [];
  const pos = (row, rights) => ({ x: cx + (rights - row / 2) * dx, y: y0 + row * dy });
  const color = (m) => (m >= 10 ? '#ff5470' : m >= 2 ? '#ff9d00' : m >= 1 ? '#ffcb3d' : '#6a6aa8');

  $('#risk').onclick = (e) => { if (!e.target.dataset.r) return; risk = e.target.dataset.r; document.querySelectorAll('#risk .chip').forEach((c) => c.classList.toggle('on', c.dataset.r === risk)); };

  function frame() {
    if (dead) return;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#8d86d4';
    for (let r = 0; r < ROWS; r++) for (let k = 0; k <= r; k++) { const p = pos(r, k); ctx.beginPath(); ctx.arc(p.x, p.y, 4, 0, 7); ctx.fill(); }
    const tbl = S.cfg.plinko.tables[risk];
    ctx.font = 'bold 15px sans-serif'; ctx.textAlign = 'center';
    for (let b = 0; b <= ROWS; b++) {
      const p = pos(ROWS, b); const w = dx - 4;
      ctx.fillStyle = color(tbl[b]); ctx.globalAlpha = .9; ctx.beginPath(); ctx.roundRect(p.x - w / 2, p.y + 14, w, 34, 6); ctx.fill(); ctx.globalAlpha = 1;
      ctx.fillStyle = '#111'; ctx.fillText(tbl[b] >= 100 ? Math.round(tbl[b]) : tbl[b] + 'x', p.x, p.y + 37);
    }
    const now = performance.now();
    for (let i = balls.length - 1; i >= 0; i--) {
      const b = balls[i]; const el = (now - b.t0) / 95; const step = Math.min(Math.floor(el), ROWS);
      let rights = 0; for (let s = 0; s < step; s++) rights += b.path[s];
      let x, y;
      if (step >= ROWS) { const p = pos(ROWS, rights); x = p.x; y = p.y + 14; }
      else {
        const f = el - step; const a = pos(step, rights), c = pos(step + 1, rights + b.path[step]);
        x = a.x + (c.x - a.x) * f; y = a.y + (c.y - a.y) * f - Math.sin(f * Math.PI) * 9;
      }
      ctx.fillStyle = '#ffcb3d'; ctx.beginPath(); ctx.arc(x, y, 8, 0, 7); ctx.fill();
      if (el >= ROWS + 0.4) { balls.splice(i, 1); land(b); }
    }
    ctx.textAlign = 'left';
    requestAnimationFrame(frame);
  }
  function land(b) {
    inflight--; setDisp(S.disp + b.win);
    recent.unshift(b.mult); recent.length = Math.min(recent.length, 8);
    $('#winbar').innerHTML = recent.map((m, i) => `<span style="opacity:${1 - i * .1};color:${color(m)}">${m}x</span>`).join(' &nbsp;');
    if (inflight === 0) setDisp(b.balance);
  }
  $('#go').onclick = async () => {
    const bet = getBet();
    try {
      const r = await api('/plinko/drop', { bet, risk });
      inflight++; setDisp(S.disp - bet); S.user.balance = r.balance;
      balls.push({ path: r.path, t0: performance.now(), win: r.win, mult: r.mult, balance: r.balance });
    } catch (e) { onErr(e); }
  };
  frame();
  S.cleanup = () => { dead = true; };
}

// ---------- shop ----------
function viewShop() {
  view.innerHTML = `${backLink()}<h2>${t('shop')}</h2>
    <div class="grid">${S.cfg.packages.map((p) => {
      const coins = S.firstPurchase ? p.coins * 2 : p.coins;
      return `<div class="panel pack" data-id="${p.id}">${S.firstPurchase ? `<span class="badge">${t('first_x2')}</span>` : ''}
        <div style="font-size:42px">🪙</div><div class="coins">${fmt(coins)}</div>
        ${S.firstPurchase ? `<small class="mute"><s>${fmt(p.coins)}</s></small>` : ''}
        <div class="price"><button class="btn">$${p.usd}</button></div></div>`;
    }).join('')}</div>
    <p class="mute" style="text-align:center">₿ Ξ USDT · crypto</p>`;
  view.querySelectorAll('.pack').forEach((el) => (el.onclick = async () => {
    try {
      const r = await api('/shop/buy', { packageId: el.dataset.id });
      if (S.cfg.paymentsMode === 'mock') location.href = r.url;
      else { window.open(r.url, '_blank'); toast('…', 4000); }
    } catch (e) { onErr(e); }
  }));
  const before = S.user.balance;
  const iv = setInterval(async () => { try { await refreshMe(); if (S.user.balance > before) { toast(t('paid_ok'), 3000); clearInterval(iv); viewShop(); } } catch {} }, 6000);
  S.cleanup = () => clearInterval(iv);
}

// ---------- account ----------
async function account() {
  if (S.user.guest) {
    modal(`<h3>${t('save_progress')}</h3>
      <input id="a-email" type="email" placeholder="${t('email')}" autocomplete="email">
      <input id="a-pass" type="password" placeholder="${t('password')}" autocomplete="current-password">
      <div class="row" style="margin-top:8px"><button class="btn" id="a-reg">${t('register')}</button><button class="ghost" id="a-log">${t('login')}</button></div>`);
    const go = async (path) => {
      try {
        const r = await api(path, { email: $('#a-email').value, password: $('#a-pass').value });
        S.token = r.token; localStorage.setItem('token', r.token); S.user = r.user; setDisp(r.user.balance); closeModal(); chrome(); route();
      } catch (e) { onErr(e); }
    };
    $('#a-reg').onclick = () => go('/auth/register'); $('#a-log').onclick = () => go('/auth/login');
    return;
  }
  await refreshMe();
  const h = await api('/history');
  modal(`<h3 id="a-mail"></h3>
    <div class="panel" style="margin:8px 0"><b>${t('fair_title')}</b>
      <div class="mute" style="font-size:12px;word-break:break-all">hash: ${S.fair.serverSeedHash}<br>client: ${S.fair.clientSeed} · nonce: ${S.fair.nonce}</div>
      <button class="ghost" id="a-rot" style="margin-top:6px">${t('new_seed')}</button><div id="a-rev" class="mute" style="font-size:11px;word-break:break-all"></div></div>
    <b>${t('history')}</b>
    <table class="hist">${h.rows.map((r) => `<tr><td>${r.game}</td><td>${fmt(r.bet)}</td><td class="${r.win > r.bet ? 'pos' : 'neg'}">${fmt(r.win)}</td></tr>`).join('')}</table>
    <div class="row" style="margin-top:10px"><button class="ghost" id="a-out">${t('logout')}</button></div>`);
  $('#a-mail').textContent = S.user.email;
  $('#a-rot').onclick = async () => { const r = await api('/fair/rotate', {}); $('#a-rev').textContent = 'revealed seed: ' + r.revealedServerSeed; S.fair = r; };
  $('#a-out').onclick = () => { localStorage.removeItem('token'); location.href = '/'; };
}

boot().catch((e) => { console.error(e); view.textContent = 'Failed to load: ' + e.message; });
})();
