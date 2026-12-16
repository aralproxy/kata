/* KATA Panel — KataBump Edition frontend (vanilla JS, no build step)
   Layout and visual language follow Aral-Panel. */
'use strict';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const TOKEN_KEY = 'kata_token';
const state = { token: localStorage.getItem(TOKEN_KEY), admin: null, view: 'overview', data: {}, loginHint: '' };
const THEME_KEY = 'kata_theme';
const THEMES = [
  { id: 'fire', name: 'Aral Fire', color: '#ff4d00' },
  { id: 'toxic', name: 'Neon Toxin', color: '#00ff9d' },
  { id: 'ice', name: 'Ice Blue', color: '#00d4ff' },
  { id: 'violet', name: 'Violet Pulse', color: '#b06bff' },
  { id: 'mono', name: 'Mono Chrome', color: '#f2f2f2' },
];

const STATUS_FA = {
  active: 'فعال', disabled: 'غیرفعال', limited: 'محدود شده', expired: 'منقضی', on_hold: 'در انتظار شروع',
  connected: 'متصل', connecting: 'در انتظار', error: 'خطا',
};
const STATUS_CLASS = {
  active: 'ok', connected: 'ok', disabled: 'bad', limited: 'warn', expired: 'bad', on_hold: 'warn', error: 'bad', connecting: 'warn',
};
const PROTOCOLS = ['vless', 'vmess', 'trojan', 'shadowsocks', 'hysteria2', 'shadowtls', 'socks', 'http'];
const NETWORKS = ['tcp', 'udp', 'ws', 'httpupgrade', 'grpc', 'xhttp', 'h2'];
const SECURITIES = ['none', 'tls', 'reality'];
const RESET_FA = { no_reset: 'بدون ریست', daily: 'روزانه', weekly: 'هفتگی', monthly: 'ماهانه' };
const ROLE_FA = { owner: 'مالک', admin: 'مدیر', reseller: 'نماینده' };

function formatBytes(n) {
  n = Number(n || 0);
  if (n < 1024) return n + ' B';
  const units = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < units.length - 1);
  return n.toFixed(n >= 100 ? 0 : 1) + ' ' + units[i];
}
function formatDate(v) {
  if (!v) return '—';
  try { return new Date(v).toLocaleString('fa-IR', { dateStyle: 'short', timeStyle: 'short' }); } catch { return v; }
}
function formatDuration(sec) {
  sec = Math.max(0, Math.round(Number(sec || 0)));
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d} روز و ${h} ساعت`;
  if (h > 0) return `${h} ساعت و ${m} دقیقه`;
  return `${m} دقیقه`;
}
function currentTheme() {
  const t = document.documentElement.getAttribute('data-theme') || localStorage.getItem(THEME_KEY) || 'fire';
  return THEMES.some((x) => x.id === t) ? t : 'fire';
}
function applyTheme(id) {
  if (!THEMES.some((x) => x.id === id)) id = 'fire';
  document.documentElement.setAttribute('data-theme', id);
  try { localStorage.setItem(THEME_KEY, id); } catch { /* private mode */ }
  $$('.theme-dot').forEach((el) => el.classList.toggle('active', el.dataset.theme === id));
  const label = $('.theme-name');
  if (label) label.textContent = (THEMES.find((x) => x.id === id) || THEMES[0]).name.toUpperCase();
}
function themeSwitchHtml() {
  const active = currentTheme();
  const label = (THEMES.find((x) => x.id === active) || THEMES[0]).name.toUpperCase();
  return `<div class="theme-switch" title="تم ظاهری">${THEMES.map((x) => `<button type="button" class="theme-dot ${x.id === active ? 'active' : ''}" data-theme="${x.id}" style="--dot:${x.color}" title="${esc(x.name)}" aria-label="${esc(x.name)}" onclick="A.theme('${x.id}')"></button>`).join('')}<span class="theme-name">${esc(label)}</span></div>`;
}
let runtimeClockAt = 0;
function tickCountdowns() {
  if (!runtimeClockAt) return;
  const delta = (Date.now() - runtimeClockAt) / 1000;
  $$('[data-countdown]').forEach((el) => {
    el.textContent = formatDuration(Math.max(0, Number(el.dataset.countdown || 0) - delta));
  });
}
setInterval(tickCountdowns, 20000);
function toast(msg, isErr = false) {
  const el = document.createElement('div');
  el.className = 'toast' + (isErr ? ' err' : '');
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}
async function copyText(text) {
  text = String(text ?? '');
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      toast('کپی شد');
      return;
    }
  } catch { /* fall back to the old copy command below */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    ta.remove();
    if (!ok) throw new Error('copy failed');
    toast('کپی شد');
  } catch {
    toast('کپی نشد؛ متن را دستی انتخاب و کپی کنید', true);
  }
}

async function api(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (state.token) headers.Authorization = 'Bearer ' + state.token;
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (res.status === 401 && path !== '/api/auth/login') {
    clearSession();
    renderLogin();
    throw new Error('نشست منقضی شد؛ دوباره وارد شوید');
  }
  if (!res.ok) throw new Error((data && data.detail) || ('خطای ' + res.status));
  return data;
}

function clearSession() {
  state.token = null;
  state.admin = null;
  localStorage.removeItem(TOKEN_KEY);
}

/* ---------------- api status pill ---------------- */
function setApiStatus(mode, text) {
  $$('.api-status').forEach((el) => {
    el.className = 'api-status is-' + mode;
    const t = el.querySelector('.api-text');
    if (t) t.textContent = text;
  });
}
async function checkHealth() {
  setApiStatus('checking', 'API CHECK…');
  try {
    const res = await fetch('/health');
    if (!res.ok) throw new Error('bad');
    setApiStatus('ok', 'API ONLINE');
  } catch {
    setApiStatus('err', 'API OFFLINE');
  }
}
function apiPillHtml() {
  return '<span class="api-status is-checking"><span class="api-dot"></span><span class="api-text">API CHECK…</span></span>';
}
function brandHtml(sub) {
  return `<div class="brand"><span class="logo"></span><div><h1>KATA<b>PANEL</b></h1><small>${esc(sub)}</small></div></div>`;
}
let healthTimer = null;
function startHealthLoop() {
  if (healthTimer) clearInterval(healthTimer);
  checkHealth();
  healthTimer = setInterval(checkHealth, 30000);
}

/* ---------------- modal ---------------- */
function openModal(title, bodyHtml, onSubmit) {
  const root = $('#modal-root');
  root.innerHTML = `<div class="modal-back"><div class="modal"><h3>${esc(title)}</h3>
    <form id="modal-form">${bodyHtml}
      <div class="modal-foot"><button type="button" class="btn ghost" id="modal-cancel">انصراف</button>
      <button type="submit" class="btn primary">ذخیره</button></div>
    </form></div></div>`;
  $('#modal-cancel').onclick = closeModal;
  $('.modal-back').addEventListener('click', (e) => { if (e.target.classList.contains('modal-back')) closeModal(); });
  $('#modal-form').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await onSubmit(new FormData(e.target));
      closeModal();
    } catch (err) { toast(err.message, true); }
  };
}
function closeModal() { $('#modal-root').innerHTML = ''; }
function checkList(name, items, selected = []) {
  if (!items.length) return '<div class="muted" style="font-size:12px">موردی موجود نیست</div>';
  return `<div class="checks">${items.map((it) => `
    <label class="check"><input type="checkbox" name="${name}" value="${it.value}" ${selected.includes(it.value) ? 'checked' : ''}/> ${esc(it.label)}</label>`).join('')}</div>`;
}
function selectHtml(name, options, selected, allowEmpty = false) {
  const opts = (allowEmpty ? [['', '—']] : []).concat(options.map((o) => (Array.isArray(o) ? o : [o, o])));
  return `<select class="input" name="${name}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(selected ?? '') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
}

/* ---------------- auth screens ---------------- */
function authScreen(title, sub, inner) {
  $('#app').innerHTML = `<div class="auth-wrap"><div class="auth-shell">
    <div class="auth-top">${brandHtml('KataBump Free Edition')}${apiPillHtml()}</div>
    <div class="auth-card glass">
      <div style="display:flex;justify-content:flex-end;margin-bottom:12px">${themeSwitchHtml()}</div>
      <h2 class="auth-title">${esc(title)}</h2>
      <p class="auth-sub">${esc(sub)}</p>
      ${inner}
      <div class="auth-foot">KATA · SECURE PANEL · KATABUMP EDITION</div>
    </div></div></div>`;
  startHealthLoop();
}
function renderSetup() {
  authScreen('راه‌اندازی اولیه', 'حساب مالک پنل را بسازید. این حساب دسترسی کامل دارد.', `<form id="setup-form" class="auth-form">
    <div class="field"><label>نام کاربری مدیر اصلی</label><input class="input" name="username" autocomplete="username" required /></div>
    <div class="field"><label>رمز عبور (حداقل ۶ کاراکتر)</label><input class="input" name="password" type="password" autocomplete="new-password" minlength="6" required /></div>
    <div class="field"><label>تکرار رمز عبور</label><input class="input" name="confirm" type="password" autocomplete="new-password" required /></div>
    <button class="btn primary">راه‌اندازی پنل ←</button></form>`);
  $('#setup-form').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    if (fd.get('password') !== fd.get('confirm')) return toast('رمزها یکسان نیستند', true);
    try {
      const res = await api('/api/setup', { method: 'POST', body: { username: fd.get('username'), password: fd.get('password') } });
      state.token = res.access_token;
      localStorage.setItem(TOKEN_KEY, state.token);
      await boot();
    } catch (err) { toast(err.message, true); }
  };
}
function renderLogin() {
  const hint = state.loginHint
    ? `<div class="hint-box">ورود خودکار انجام نشد. نام کاربری و رمز: <b dir="ltr">${esc(state.loginHint)}</b> — بعد از ورود، از تنظیمات رمز را عوض کنید.</div>`
    : `<div class="notice" style="margin-bottom:12px">ورود پیش‌فرض: نام کاربری <b dir="ltr">admin</b> و رمز عبور <b dir="ltr">admin</b>. اگر در <code>.env</code> متغیر <code>KATA_OWNER_PASSWORD</code> گذاشته باشید، همان رمز معتبر است. بعد از ورود رمز را از تنظیمات عوض کنید.</div>`;
  authScreen('ورود به پنل', 'برای مدیریت کانفیگ‌ها، کاربران و اشتراک‌ها وارد شوید.', `${hint}<form id="login-form" class="auth-form">
    <div class="field"><label>نام کاربری</label><input class="input" name="username" autocomplete="username" required /></div>
    <div class="field"><label>رمز عبور</label><input class="input" name="password" type="password" autocomplete="current-password" required /></div>
    <button class="btn primary">ورود ←</button></form>`);
  $('#login-form').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const res = await api('/api/auth/login', { method: 'POST', body: { username: fd.get('username'), password: fd.get('password') } });
      state.token = res.access_token;
      localStorage.setItem(TOKEN_KEY, state.token);
      await boot();
    } catch (err) { toast(err.message, true); }
  };
}

/* ---------------- shell ---------------- */
const NAV = [
  ['overview', 'داشبورد', '◈', '01', ['owner', 'admin', 'reseller']],
  ['users', 'کاربران', '◉', '02', ['owner', 'admin', 'reseller']],
  ['groups', 'گروه‌ها', '▦', '03', ['owner', 'admin', 'reseller']],
  ['inbounds', 'اینباندها', '⇄', '04', ['owner', 'admin', 'reseller']],
  ['hosts', 'هاست‌ها', '⌂', '05', ['owner', 'admin', 'reseller']],
  ['locations', 'لوکیشن‌ها', '◎', '06', ['owner', 'admin', 'reseller']],
  ['kata', 'Katabump', '⬢', '07', ['owner', 'admin', 'reseller']],
  ['nodes', 'نودها', '⬡', '08', ['owner', 'admin', 'reseller']],
  ['team', 'مدیران', '♟', '09', ['owner', 'admin']],
  ['settings', 'تنظیمات', '⚙', '10', ['owner', 'admin', 'reseller']],
];
function renderShell() {
  const admin = state.admin;
  const roleFa = ROLE_FA[admin.role] || admin.role;
  const nav = NAV.filter((n) => n[4].includes(admin.role)).map(([key, label, icon, num]) => `
    <button class="nav-btn ${state.view === key ? 'active' : ''}" onclick="A.go('${key}')">
      <span class="ico">${num}</span><span>${label}</span></button>`).join('');
  $('#app').innerHTML = `<div class="app">
    <header class="topbar glass">
      <div class="top-right">${brandHtml('KataBump Free Edition')}</div>
      <div class="top-right" style="flex-wrap:wrap;justify-content:flex-end">
        ${themeSwitchHtml()}
        ${apiPillHtml()}
        <span class="top-tag">KATA · FREE PLAN · SINGLE PORT</span>
        <span class="top-user"><i></i>${esc(admin.username)}</span>
      </div>
    </header>
    <div class="shell">
      <aside class="side glass">
        <div class="side-label">NAVIGATION <span>/</span></div>
        ${nav}
        <div class="side-foot">
          <b>@${esc(admin.username)} · ${roleFa}</b>
          <button class="btn ghost small" onclick="A.logout()">خروج از حساب</button>
        </div>
      </aside>
      <main class="main">
        <div class="page-head">
          <div class="ttl"><span class="step-num" id="page-num">01</span><h2 id="page-title"></h2></div>
          <div class="head-actions" id="page-actions"></div>
        </div>
        <div id="view"></div>
        <div class="foot"><span class="dot"></span>KATA PANEL · KATABUMP FREE EDITION · V1.0.0</div>
      </main>
    </div></div>`;
  startHealthLoop();
}
function setPage(title, num, actions = '') {
  $('#page-title').textContent = title;
  $('#page-num').textContent = num;
  $('#page-actions').innerHTML = actions;
}
function setView(html) { $('#view').innerHTML = html; }
function viewLoading() { setView('<div class="panel"><div class="loading">در حال بارگذاری</div></div>'); }
function emptyState(text, extra = '') {
  return `<div class="empty"><span class="emoji">//</span><div>${esc(text)}</div>${extra}</div>`;
}
function statusChip(status) {
  return `<span class="chip ${STATUS_CLASS[status] || ''}">${STATUS_FA[status] || esc(status)}</span>`;
}

async function go(view) {
  state.view = view;
  const item = NAV.find((n) => n[0] === view);
  renderShell();
  setPage(item ? item[1] : '', item ? item[3] : '01');
  viewLoading();
  try { await VIEWS[view](); } catch (err) { setView(`<div class="panel"><div class="empty">${esc(err.message)}</div></div>`); }
}

/* ---------------- views ---------------- */
const VIEWS = {};

/* ---------------- KataBump runtime widgets ---------------- */
function quotaHtml(rt) {
  const u = rt.usage || {};
  const p = rt.plan || {};
  const r = rt.renewal || {};
  const ramClass = u.rss_percent >= 90 ? 'danger' : (u.rss_percent >= 75 ? 'warn' : 'fire');
  const diskClass = u.disk_percent >= 90 ? 'danger' : (u.disk_percent >= 75 ? 'warn' : 'fire');
  const renewClass = r.overdue ? 'danger' : (r.warning ? 'warn' : 'neon');
  const renewVal = r.overdue
    ? '<span style="color:var(--err)">OVERDUE</span>'
    : `<span data-countdown="${Number(r.remaining_seconds || 0)}">${esc(formatDuration(r.remaining_seconds || 0))}</span>`;
  return `<div class="quota-grid">
    <div class="quota ${ramClass}">
      <div class="q-top"><span>RAM · PROCESS RSS</span><i></i></div>
      <div class="q-val">${Number(u.rss_mb || 0).toFixed(1)}<small> / ${p.ram_mb} MB</small></div>
      <div class="q-meta">${Number(u.rss_percent || 0).toFixed(0)}% OF FREE PLAN · LIMIT ${p.ram_mb} MB</div>
      <div class="bar"><i style="width:${Math.min(100, Math.max(1, Number(u.rss_percent || 0)))}%"></i></div>
    </div>
    <div class="quota ${diskClass}">
      <div class="q-top"><span>DISK · PROJECT FILES</span><i></i></div>
      <div class="q-val">${Number(u.disk_used_mb || 0).toFixed(1)}<small> / ${p.disk_mb} MB</small></div>
      <div class="q-meta">${Number(u.disk_percent || 0).toFixed(0)}% OF FREE PLAN · DATA ${Number(u.disk_data_mb || 0).toFixed(1)} MB</div>
      <div class="bar"><i style="width:${Math.min(100, Math.max(1, Number(u.disk_percent || 0)))}%"></i></div>
    </div>
    <div class="quota ${renewClass}">
      <div class="q-top"><span>RENEWAL · EVERY ${p.renew_days} DAYS</span><i></i></div>
      <div class="q-val" style="font-size:17px">${renewVal}</div>
      <div class="q-meta">RENEW AT ${esc(String(r.renew_at || '—').slice(0, 16).replace('T', ' '))} UTC</div>
      <div class="bar"><i style="width:${Math.min(100, Math.max(1, Number(r.percent || 0)))}%"></i></div>
    </div>
  </div>`;
}
function planStripHtml(rt) {
  const p = rt.plan || {};
  return `<div class="plan-strip">
    <div class="ps-main"><i></i><span>KataBump Free Plan · ${esc(p.name || 'Free')}</span></div>
    <div class="ps-tags">
      <span class="chip">${p.ram_mb} MB RAM</span>
      <span class="chip">${p.disk_mb} MB DISK</span>
      <span class="chip">${p.cpu_percent}% CPU</span>
      <span class="chip warn">RENEW / ${p.renew_days} DAYS</span>
      <span class="chip ok">CONTROL PLANE ONLY</span>
    </div>
  </div>`;
}
function renewWarningHtml(rt) {
  const r = rt.renewal || {};
  if (r.overdue) return '<div class="notice danger" style="margin-top:10px"><b>مهلت تمدید گذشته است.</b> سرور را از داشبورد Katabump تمدید کنید، سپس در صفحه Katabump دکمه «تمدید کردم» را بزنید.</div>';
  if (r.warning) return '<div class="notice warn" style="margin-top:10px"><b>کمتر از ۲۴ ساعت تا پایان مهلت تمدید.</b> همین حالا سرور را در داشبورد Katabump تمدید کنید.</div>';
  return '';
}
function runtimeClock(rt) {
  runtimeClockAt = Date.now();
  tickCountdowns();
}

VIEWS.overview = async () => {
  const [s, groups, inbounds, rt] = await Promise.all([api('/api/system/stats'), api('/api/groups'), api('/api/inbounds'), api('/api/runtime')]);
  state.data.groups = groups; state.data.inbounds = inbounds; state.data.runtime = rt;
  runtimeClock(rt);
  setPage('داشبورد', '01', '<button class="btn primary small" onclick="A.go(\'users\')">مدیریت کاربران ←</button>');
  const activeCount = s.users_by_status.active || 0;
  const cards = `
    <div class="panel stat"><div class="label"><span>USERS TOTAL</span><i></i></div>
      <div class="value">${s.users_total}</div><div class="meta">کل کاربران ثبت‌شده</div></div>
    <div class="panel stat neon"><div class="label"><span>ACTIVE USERS</span><i></i></div>
      <div class="value">${activeCount}</div><div class="meta">کاربران فعال</div></div>
    <div class="panel stat accent"><div class="label"><span>TRAFFIC USED</span><i></i></div>
      <div class="value">${formatBytes(s.used_traffic)}</div><div class="meta">مصرف کل گزارش‌شده توسط نودها</div></div>
    <div class="panel stat"><div class="label"><span>EXTERNAL NODES</span><i></i></div>
      <div class="value">${s.nodes_connected}<small> / ${s.nodes_total}</small></div><div class="meta">نودهای بیرونی متصل از کل</div></div>`;
  const max = Math.max(1, ...s.top_users.map((u) => u.used_traffic || 0));
  const bars = s.top_users.length ? s.top_users.map((u) => `<div class="bar-row">
      <span class="name">${esc(u.username)}</span>
      <div class="bar"><i style="width:${Math.max(2, Math.round((u.used_traffic || 0) / max * 100))}%"></i></div>
      <span class="val">${formatBytes(u.used_traffic)}</span></div>`).join('')
    : emptyState('هنوز مصرفی ثبت نشده است', '<div class="code">waiting for first node report…</div>');
  const quick = `
    <button class="panel" style="text-align:right;cursor:pointer;border:1px solid var(--hairline)" onclick="A.newUser()">
      <div class="panel-title" style="margin-bottom:4px"><span class="bar"></span>کاربر جدید</div>
      <div class="muted" style="font-size:12px">ساخت حساب کاربری و اتصال آن به گروه</div></button>
    <button class="panel" style="text-align:right;cursor:pointer;border:1px solid var(--hairline)" onclick="A.editInbound(null)">
      <div class="panel-title" style="margin-bottom:4px"><span class="bar"></span>اینباند جدید</div>
      <div class="muted" style="font-size:12px">افزودن VLESS / VMess / Trojan / SS</div></button>
    <button class="panel" style="text-align:right;cursor:pointer;border:1px solid var(--hairline)" onclick="A.go('nodes')">
      <div class="panel-title" style="margin-bottom:4px"><span class="bar"></span>نود بیرونی</div>
      <div class="muted" style="font-size:12px">${s.nodes_total} نود · ${s.groups} گروه · ${s.inbounds} اینباند</div></button>
    <button class="panel" style="text-align:right;cursor:pointer;border:1px solid var(--hairline)" onclick="A.go('kata')">
      <div class="panel-title" style="margin-bottom:4px"><span class="bar"></span>پلن رایگان Katabump</div>
      <div class="muted" style="font-size:12px">توضیح محدودیت‌ها، تمدید ۴روزه و راه‌اندازی نود</div></button>`;
  const addrWarn = (rt.network && rt.network.proxy_address === '127.0.0.1' && !s.nodes_connected)
    ? '<div class="notice warn" style="margin-top:12px"><b>هنوز نود بیرونی متصل نیست.</b> در صفحه «نودها» نود خود را بسازید و اینباندها را به آن وصل کنید؛ تا آن زمان لینک‌های پیش‌فرض روی <code>127.0.0.1</code> ساخته می‌شوند.</div>'
    : '';
  setView(`<div class="grid cols-4">${cards}</div>
    ${planStripHtml(rt)}
    ${quotaHtml(rt)}
    ${renewWarningHtml(rt)}${addrWarn}
    <div class="grid cols-2" style="margin-top:12px">
      <div class="panel"><h3 class="panel-title"><span class="bar"></span>پرمصرف‌ترین کاربران</h3>${bars}</div>
      <div class="panel"><h3 class="panel-title"><span class="bar"></span>دسترسی سریع</h3>
        <div class="grid cols-2" style="gap:8px">${quick}</div></div>
    </div>
    <div class="plan-strip" style="margin-top:12px">
      <div class="ps-main"><i></i><span>KATA Panel only generates and serves subscriptions on Katabump; run Xray on your own external node.</span></div>
      <button class="btn ghost small" onclick="A.go('kata')">راهنمای Katabump ←</button>
    </div>`);
};

VIEWS.users = async () => {
  const [res, groups] = await Promise.all([api('/api/users'), api('/api/groups')]);
  state.data.groups = groups;
  state.data.users = res.items;
  renderUsersView(res.items, res.total);
};

function renderUsersView(items, total) {
  setPage('کاربران', '02', `
    <input class="input" id="user-search" placeholder="جستجوی کاربر…" style="width:200px" value="${esc($('#user-search') ? $('#user-search').value : '')}" />
    <span class="chip">${total} کاربر</span>
    <button class="btn primary small" onclick="A.newUser()">+ کاربر جدید</button>`);
  const rows = items.map((u) => `<tr>
    <td><b>${esc(u.username)}</b> ${u.online_at ? '<span class="chip ok">آنلاین</span>' : ''}
      ${u.note ? `<div class="sub">${esc(u.note)}</div>` : ''}</td>
    <td>${statusChip(u.status)}</td>
    <td class="usage"><b>${formatBytes(u.used_traffic)}</b> <span class="muted">/ ${u.data_limit ? formatBytes(u.data_limit) : '∞'}</span>
      <div class="bar" style="margin-top:4px;width:110px"><i style="width:${u.data_limit ? Math.min(100, Math.round((u.used_traffic / u.data_limit) * 100)) : 0}%"></i></div></td>
    <td class="usage">${u.expire_at ? formatDate(u.expire_at) : '—'}</td>
    <td>${u.groups.map((g) => `<span class="chip">${esc(g.name)}</span>`).join(' ') || '<span class="muted">—</span>'}</td>
    <td><div class="row-actions">
      <button class="btn ghost small" onclick="A.editUser(${u.id})">ویرایش</button>
      <button class="btn ghost small" onclick="A.subLink(${u.id})">ساب</button>
      <button class="btn ghost small" onclick="A.resetTraffic(${u.id})">ریست مصرف</button>
      <button class="btn danger small" onclick="A.delUser(${u.id})">حذف</button>
    </div></td></tr>`).join('');
  setView(`<div class="table-wrap">${items.length ? `<div class="table-scroll"><table><thead><tr>
      <th>کاربر</th><th>وضعیت</th><th>مصرف</th><th>انقضا</th><th>گروه‌ها</th><th>عملیات</th></tr></thead>
      <tbody>${rows}</tbody></table></div>` : emptyState('هنوز کاربری ساخته نشده است', '<div class="code">users = 0</div>')}</div>`);
  const search = $('#user-search');
  if (search) {
    search.oninput = () => {
      const q = search.value.trim().toLowerCase();
      const filtered = (state.data.users || []).filter((u) => u.username.toLowerCase().includes(q));
      renderUsersView(filtered, total);
      const el = $('#user-search');
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    };
  }
}

function userForm(u, groups) {
  const gb = u && u.data_limit ? +(u.data_limit / 1073741824).toFixed(2) : '';
  const exp = u && u.expire_at ? new Date(u.expire_at).toISOString().slice(0, 16) : '';
  return `<div class="row-2">
      <div class="field"><label>نام کاربری</label><input class="input" name="username" value="${esc(u ? u.username : '')}" ${u ? 'disabled' : 'required'} /></div>
      <div class="field"><label>سقف مصرف (گیگابایت، خالی = نامحدود)</label><input class="input" name="data_limit_gb" type="number" step="0.01" min="0" value="${gb}" /></div>
    </div>
    <div class="row-2">
      <div class="field"><label>انقضا (خالی = بدون انقضا)</label><input class="input" name="expire_at" type="datetime-local" value="${exp}" /></div>
      <div class="field"><label>استراتژی ریست مصرف</label>${selectHtml('reset_strategy', Object.entries(RESET_FA).map(([v, l]) => [v, l]), u ? u.reset_strategy : 'no_reset')}</div>
    </div>
    <div class="row-2">
      <div class="field"><label>وضعیت</label>${selectHtml('status', [['active', 'فعال'], ['disabled', 'غیرفعال'], ['on_hold', 'در انتظار شروع']], u ? (u.stored_status === 'disabled' ? 'disabled' : 'active') : 'active')}</div>
      <div class="field"><label>حذف خودکار پس از انقضا/محدودیت (روز)</label><input class="input" name="auto_delete_in_days" type="number" min="0" value="${u && u.auto_delete_in_days != null ? u.auto_delete_in_days : ''}" /></div>
    </div>
    <div class="row-2">
      <div class="field"><label>مدت اعتبار در حالت on_hold (ثانیه)</label><input class="input" name="on_hold_expire_duration" type="number" min="0" value="${u && u.on_hold_expire_duration ? u.on_hold_expire_duration : ''}" /></div>
      <div class="field"><label>سقف دستگاه (HWID)</label><input class="input" name="hwid_limit" type="number" min="0" value="${u && u.hwid_limit ? u.hwid_limit : ''}" /></div>
    </div>
    <div class="field"><label>یادداشت</label><input class="input" name="note" value="${esc(u ? u.note || '' : '')}" /></div>
    <div class="field"><label>گروه‌ها</label>${checkList('group_ids', groups.map((g) => ({ value: g.id, label: g.name })), u ? u.group_ids : (groups.length ? [groups[0].id] : []))}</div>`;
}
function parseUserForm(fd) {
  const num = (v) => (v === null || v === '' ? null : Number(v));
  const gb = num(fd.get('data_limit_gb'));
  const expVal = fd.get('expire_at');
  return {
    data_limit: gb === null ? null : Math.round(gb * 1073741824),
    expire_at: expVal ? new Date(expVal).toISOString() : null,
    reset_strategy: fd.get('reset_strategy'),
    status: fd.get('status'),
    auto_delete_in_days: num(fd.get('auto_delete_in_days')),
    on_hold_expire_duration: num(fd.get('on_hold_expire_duration')),
    hwid_limit: num(fd.get('hwid_limit')),
    note: fd.get('note') || null,
    group_ids: fd.getAll('group_ids').map(Number),
  };
}

VIEWS.groups = async () => {
  const [groups, inbounds] = await Promise.all([api('/api/groups'), api('/api/inbounds')]);
  state.data.groups = groups; state.data.inbounds = inbounds;
  setPage('گروه‌ها', '03', `<span class="chip">${groups.length} گروه</span>
    <button class="btn primary small" onclick="A.editGroup(null)">+ گروه جدید</button>`);
  const rows = groups.map((g) => `<tr>
    <td><b>${esc(g.name)}</b></td><td class="muted">${esc(g.description || '—')}</td>
    <td>${g.inbounds.map((i) => `<span class="chip">${esc(i.tag)}</span>`).join(' ') || '<span class="muted">—</span>'}</td>
    <td><span class="chip ${g.is_disabled ? 'bad' : 'ok'}">${g.is_disabled ? 'غیرفعال' : 'فعال'}</span></td>
    <td><div class="row-actions"><button class="btn ghost small" onclick="A.editGroup(${g.id})">ویرایش</button>
      <button class="btn danger small" onclick="A.delGroup(${g.id})">حذف</button></div></td></tr>`).join('');
  setView(`<div class="table-wrap">${groups.length ? `<div class="table-scroll"><table><thead><tr>
    <th>نام</th><th>توضیح</th><th>اینباندها</th><th>وضعیت</th><th>عملیات</th></tr></thead><tbody>${rows}</tbody></table></div>`
    : emptyState('گروهی وجود ندارد؛ ابتدا یک گروه بسازید.', '<div class="code">groups = 0</div>')}</div>`);
};

VIEWS.inbounds = async () => {
  const [inbounds, nodes] = await Promise.all([api('/api/inbounds'), api('/api/nodes')]);
  state.data.inbounds = inbounds; state.data.nodes = nodes;
  setPage('اینباندها', '04', `<span class="chip">${inbounds.length} اینباند</span>
    <button class="btn primary small" onclick="A.editInbound(null)">+ اینباند جدید</button>`);
  const rows = inbounds.map((i) => `<tr>
    <td><b>${esc(i.tag)}</b>${i.remark ? `<div class="sub">${esc(i.remark)}</div>` : ''}</td>
    <td><span class="chip">${esc(i.protocol)}</span></td><td class="usage">${i.port}</td>
    <td class="usage">${esc(i.network)}</td><td class="usage">${esc(i.security)}</td>
    <td>${i.node_name ? `<span class="chip ok">${esc(i.node_name)}</span>` : '<span class="chip warn">بدون نود</span>'}</td><td class="usage">${i.host_count}</td>
    <td><span class="chip ${i.is_disabled ? 'bad' : 'ok'}">${i.is_disabled ? 'غیرفعال' : 'فعال'}</span></td>
    <td><div class="row-actions"><button class="btn ghost small" onclick="A.editInbound(${i.id})">ویرایش</button>
      <button class="btn danger small" onclick="A.delInbound(${i.id})">حذف</button></div></td></tr>`).join('');
  setView(`<div class="table-wrap">${inbounds.length ? `<div class="table-scroll"><table><thead><tr>
    <th>تگ</th><th>پروتکل</th><th>پورت</th><th>شبکه</th><th>امنیت</th><th>نود</th><th>هاست</th><th>وضعیت</th><th>عملیات</th></tr></thead>
    <tbody>${rows}</tbody></table></div>` : emptyState('اینباندی ثبت نشده است', '<div class="code">inbounds = 0</div>')}</div>`);
};

VIEWS.hosts = async () => {
  const [hosts, inbounds, locs] = await Promise.all([api('/api/hosts'), api('/api/inbounds'), api('/api/locations')]);
  state.data.hosts = hosts; state.data.inbounds = inbounds; state.data.locations = locs.locations || [];
  setPage('هاست‌ها', '05', `<span class="chip">${hosts.length} هاست</span>
    <button class="btn primary small" onclick="A.editHost(null)">+ هاست جدید</button>`);
  const rows = hosts.map((h) => `<tr>
    <td><b>${esc(h.remark)}</b></td><td><span class="chip">${esc(h.inbound_tag || h.inbound_id)}</span></td>
    <td class="usage">${esc(h.location || '—')}</td>
    <td class="usage">${esc(h.address)}:${h.port || '—'}</td>
    <td class="usage">${esc(h.sni || '—')}</td><td class="usage">${esc(h.path || '—')}</td><td class="usage">${esc(h.security || '—')}</td>
    <td><span class="chip ${h.is_disabled ? 'bad' : 'ok'}">${h.is_disabled ? 'غیرفعال' : 'فعال'}</span></td>
    <td><div class="row-actions"><button class="btn ghost small" onclick="A.editHost(${h.id})">ویرایش</button>
      <button class="btn danger small" onclick="A.delHost(${h.id})">حذف</button></div></td></tr>`).join('');
  setView(`<div class="table-wrap">${hosts.length ? `<div class="table-scroll"><table><thead><tr>
    <th>نام</th><th>اینباند</th><th>لوکیشن</th><th>آدرس</th><th>SNI</th><th>مسیر</th><th>امنیت</th><th>وضعیت</th><th>عملیات</th></tr></thead>
    <tbody>${rows}</tbody></table></div>` : emptyState('هاستی ثبت نشده است؛ بدون هاست، آدرس پیش‌فرض پنل استفاده می‌شود.', '<div class="code">hosts = 0</div>')}</div>`);
};

VIEWS.locations = async () => {
  const data = await api('/api/locations');
  state.data.locationsData = data;
  state.data.locations = data.locations || [];
  setPage('لوکیشن‌ها', '06', `<span class="chip">${data.locations.length} لوکیشن</span>
    <button class="btn primary small" onclick="A.editLocation(null)">+ لوکیشن جدید</button>`);
  const rows = data.locations.map((loc, idx) => `<tr>
    <td><b>${esc((loc.flag || '') + ' ' + loc.name)}</b> <span class="muted">(${esc(loc.code)})</span></td>
    <td class="usage">${esc(loc.address || 'دامنه پنل')}</td>
    <td>${loc.enabled ? '<span class="chip ok">فعال</span>' : '<span class="chip bad">غیرفعال</span>'}</td>
    <td class="usage">${loc.enabled ? data.per_location : 0}</td>
    <td><div class="row-actions"><button class="btn ghost small" onclick="A.editLocation(${idx})">ویرایش</button>
      <button class="btn danger small" onclick="A.delLocation(${idx})">حذف</button></div></td></tr>`).join('');
  setView(`<div class="panel"><h3 class="panel-title"><span class="bar"></span>حالت مولتی لوکیشن</h3>
      <p class="muted" style="font-size:12px;line-height:1.9">برای هر لوکیشن فعال، ${data.per_location} کانفیگ روی همان پورت عمومی پنل ساخته می‌شود (VLESS WS، VMess WS، VLESS HTTPUpgrade/gRPC، Trojan WS، Hysteria2، ShadowTLS، Shadowsocks، SOCKS5 و HTTP). اگر آدرس اختصاصی وارد نکنید، از آدرس همین پنل (<span class="mono">@auto</span>) استفاده می‌شود. در پلن رایگان حالت چندلوکیشنی به‌صورت پیش‌فرض خاموش است تا پنل سبک بماند.</p>
      <label class="check" style="margin-top:10px"><input type="checkbox" id="multi-location-toggle" ${data.multi_location ? 'checked' : ''}/> حالت مولتی لوکیشن فعال باشد</label>
      <div class="muted" style="font-size:12px;margin-top:8px">مجموع کانفیگ‌های پیش‌فرض با تنظیمات فعلی: ${data.total_configs}</div></div>
    <div class="section-head"><h3>کشورها / لوکیشن‌ها</h3></div>
    <div class="table-wrap">${data.locations.length ? `<div class="table-scroll"><table><thead><tr>
      <th>لوکیشن</th><th>آدرس</th><th>وضعیت</th><th>تعداد کانفیگ</th><th>عملیات</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : emptyState('لوکیشنی ثبت نشده است', '<div class="code">locations = 0</div>')}</div>`);
  const tgl = $('#multi-location-toggle');
  if (tgl) tgl.onchange = async () => {
    try {
      await api('/api/locations', { method: 'PUT', body: { multi_location: tgl.checked } });
      toast('ذخیره شد'); await go('locations');
    } catch (err) { toast(err.message, true); }
  };
};

/* ---------------- KataBump free plan page ---------------- */
VIEWS.kata = async () => {
  const [rt, nodes] = await Promise.all([api('/api/runtime'), api('/api/nodes')]);
  state.data.runtime = rt; state.data.nodes = nodes;
  runtimeClock(rt);
  const isOwner = state.admin.role === 'owner';
  const p = rt.plan || {}; const u = rt.usage || {}; const n = rt.network || {};
  const connected = nodes.filter((x) => x.status === 'connected').length;
  setPage('Katabump', '07', `<span class="chip">FREE PLAN</span>${isOwner ? '<button class="btn primary small" onclick="A.renewKata()">تمدید کردم (+۴ روز)</button>' : ''}`);
  setView(`
    <div class="panel"><h3 class="panel-title"><span class="bar"></span>وضعیت پلن رایگان</h3>
      ${quotaHtml(rt)}
      <div class="tag-line">
        <span class="chip">UPTIME ${esc(formatDuration(u.uptime_seconds || 0))}</span>
        <span class="chip">${p.ram_mb} MB RAM</span>
        <span class="chip">${p.disk_mb} MB DISK</span>
        <span class="chip">${p.cpu_percent}% CPU</span>
        <span class="chip warn">RENEW EVERY ${p.renew_days} DAYS</span>
        <span class="chip">NO DATABASE · NO BACKUP</span>
      </div>
      ${renewWarningHtml(rt)}
    </div>
    <div class="grid cols-2" style="margin-top:12px">
      <div class="panel"><h3 class="panel-title"><span class="bar"></span>قوانین Katabump و معماری این نسخه</h3>
        <div class="notice warn"><b>هسته محلی sing-box فعال است.</b> کانفیگ‌ها روی همان پورت عمومی پنل کار می‌کنند (VLESS WS، VMess WS، VLESS HTTPUpgrade/gRPC، Trojan WS، Hysteria2، ShadowTLS+VLESS، Shadowsocks، SOCKS5 و HTTP Proxy). اگر هاست را روی نود بیرونی تنظیم کنید، آن اینباند روی نود بیرونی اجرا می‌شود.</div>
        <div class="notice" style="margin-top:8px">اجرای هسته پروکسی روی Katabump ممکن است با <a href="https://legal.katabump.com/acceptable-use" target="_blank" rel="noopener">AUP</a> آن سازگار نباشد؛ مسئولیت رعایت قوانین ارائه‌دهنده با شماست. اسکنر IP در این پنل حذف شده است.</div>
        <div class="notice ok" style="margin-top:8px">پلن رایگان: ۳۰۸ مگابایت رم، ۷۱۶ مگابایت دیسک، ۲۵٪ CPU، حداکثر ۱ سرویس رایگان برای هر حساب/خانوار و تمدید دستی هر ۴ روز. بدون دیتابیس مدیریت‌شده و بدون بکاپ.</div>
      </div>
      <div class="panel"><h3 class="panel-title"><span class="bar"></span>مشخصات کانتینر</h3>
        <div class="kv-list">
          <div class="kv"><span>آدرس پنل</span><span>${esc(n.panel_url || '—')}</span></div>
          <div class="kv"><span>پورت گوش‌دادن</span><span>${esc(String(n.listen_port || '—'))}</span></div>
          <div class="kv"><span>آدرس پیش‌فرض کانفیگ‌ها</span><span>${esc(n.proxy_address || '—')}</span></div>
          <div class="kv"><span>هسته محلی</span><span>${rt.core ? (rt.core.running ? 'RUNNING' : (rt.core.installed ? 'STOPPED' : 'NOT INSTALLED')) : '—'}${rt.core && rt.core.error ? ` · ${esc(rt.core.error)}` : ''}</span></div>
          <div class="kv"><span>نودهای بیرونی</span><span>${connected} / ${nodes.length} CONNECTED</span></div>
          <div class="kv"><span>نسخه</span><span>${esc(rt.edition || '')} · V${esc(rt.version || '')}</span></div>
          <div class="kv"><span>ذخیره‌سازی</span><span>SQLite · ./data</span></div>
        </div>
        <div class="head-actions" style="margin-top:12px">
          <button class="btn ghost small" onclick="A.exportConfig()">خروجی Xray (JSON)</button>
          <button class="btn ghost small" onclick="A.refreshCore()">به‌روزرسانی خروجی</button>
        </div>
      </div>
    </div>
    <div class="panel" style="margin-top:12px"><h3 class="panel-title"><span class="bar"></span>راه‌اندازی در ۵ قدم</h3>
      <ol class="steps">
        <li><b>سرور را استارت کنید:</b> در اولین اجرا پنل هسته sing-box را خودکار دانلود و اجرا می‌کند و ۱۰ کانفیگ پیش‌فرض آماده است.</li>
        <li><b>آدرس و پورت را بردارید:</b> از تب Settings کاتابمپ IP و پورت عمومی را بردارید. کانفیگ‌ها با آدرس <span class="mono">@auto</span> همان آدرس و پورت را استفاده می‌کنند.</li>
        <li><b>کاربر بسازید:</b> در «کاربران» یک کاربر بسازید؛ به‌صورت پیش‌فرض در گروه «Kata Default» با همه پروتکل‌ها قرار می‌گیرد.</li>
        <li><b>لینک اشتراک را کپی کنید:</b> در صفحه کاربر روی «اشتراک» بزنید و لینک links / Clash / Sing-box را در برنامه (v2rayN، Hiddify، Clash Meta، Sing-box) وارد کنید.</li>
        <li><b>تمدید ۴روزه:</b> هر ۴ روز سرور را از داشبورد Katabump تمدید کنید و اینجا «تمدید کردم» را بزنید تا شمارشگر به‌روز شود.</li>
      </ol>
    </div>`);
};

VIEWS.nodes = async () => {
  const nodes = await api('/api/nodes');
  state.data.nodes = nodes;
  setPage('نودها', '08', `<span class="chip">${nodes.length} نود</span>
    <button class="btn primary small" onclick="A.newNode()">+ نود جدید</button>`);
  const rows = nodes.map((n) => `<tr>
    <td><b>${esc(n.name)}</b></td>
    <td class="usage">${esc(n.address)}${n.port ? ':' + n.port : ''}</td>
    <td>${statusChip(n.status)}${n.message ? `<div class="sub">${esc(n.message)}</div>` : ''}</td>
    <td class="usage">${formatDate(n.last_seen_at)}</td>
    <td class="usage">↑ ${formatBytes(n.usage_up)} · ↓ ${formatBytes(n.usage_down)}</td>
    <td><div class="row-actions">
      ${n.secret ? `<button class="btn ghost small" onclick="A.nodeHelp(${n.id})">راه‌اندازی</button>` : ''}
      <button class="btn ghost small" onclick="A.toggleNode(${n.id}, '${n.status === 'disabled' ? 'connecting' : 'disabled'}')">${n.status === 'disabled' ? 'فعال‌سازی' : 'غیرفعال'}</button>
      <button class="btn danger small" onclick="A.delNode(${n.id})">حذف</button></div></td></tr>`).join('');
  setView(`<div class="table-wrap">${nodes.length ? `<div class="table-scroll"><table><thead><tr>
    <th>نام</th><th>آدرس</th><th>وضعیت</th><th>آخرین گزارش</th><th>مصرف</th><th>عملیات</th></tr></thead><tbody>${rows}</tbody></table></div>`
    : emptyState('نودی ثبت نشده است. هر اینباند برای داشتن کانفیگ زنده باید به یک نود بیرونی وصل شود.', '<div class="code">nodes = 0</div>')}</div>`);
};

VIEWS.team = async () => {
  const admins = await api('/api/admins');
  state.data.admins = admins;
  const isOwner = state.admin.role === 'owner';
  setPage('مدیران', '09', `<span class="chip">${admins.length} مدیر</span>
    ${isOwner ? '<button class="btn primary small" onclick="A.editAdmin(null)">+ مدیر جدید</button>' : ''}`);
  const rows = admins.map((a) => `<tr>
    <td><b>${esc(a.username)}</b></td>
    <td><span class="chip">${ROLE_FA[a.role] || esc(a.role)}</span></td>
    <td><span class="chip ${a.status === 'active' ? 'ok' : 'bad'}">${a.status === 'active' ? 'فعال' : 'غیرفعال'}</span></td>
    <td class="usage">${a.role === 'reseller' ? `${formatBytes(a.used_traffic)} / ${a.data_limit ? formatBytes(a.data_limit) : '∞'}` : '—'}</td>
    <td class="usage">${a.expires_at ? formatDate(a.expires_at) : '—'}</td>
    <td>${isOwner ? `<div class="row-actions"><button class="btn ghost small" onclick="A.editAdmin(${a.id})">ویرایش</button>
      ${a.id !== state.admin.id ? `<button class="btn danger small" onclick="A.delAdmin(${a.id})">حذف</button>` : ''}</div>` : '<span class="muted">—</span>'}</td></tr>`).join('');
  setView(`<div class="table-wrap"><div class="table-scroll"><table><thead><tr>
    <th>نام کاربری</th><th>نقش</th><th>وضعیت</th><th>مصرف / سقف</th><th>انقضا</th><th>عملیات</th></tr></thead><tbody>${rows}</tbody></table></div></div>`);
};

VIEWS.settings = async () => {
  const [settings, keys] = await Promise.all([api('/api/settings'), api('/api/api-keys')]);
  const isOwner = state.admin.role === 'owner';
  state.data.settings = settings;
  setPage('تنظیمات', '10', '<span class="chip">SYSTEM CONFIG</span>');
  const keyRows = keys.map((k) => `<tr>
    <td><b>${esc(k.name)}</b></td>
    <td class="usage">kata_${esc(k.prefix)}_…</td>
    <td>${esc((k.scopes || []).join(', '))}</td>
    <td class="usage">${formatDate(k.last_used_at)}</td>
    <td><button class="btn danger small" onclick="A.delKey(${k.id})">حذف</button></td></tr>`).join('');
  setView(`<div class="grid cols-2">
    <div class="panel"><h3 class="panel-title"><span class="bar"></span>تنظیمات عمومی</h3>
      <form id="settings-form">
        <div class="field"><label>آدرس پیش‌فرض کانفیگ‌ها (پشتیبان؛ هاست‌های @node از نود می‌آیند)</label><input class="input" name="server_address" value="${esc(settings.server_address)}" ${isOwner ? '' : 'disabled'} /></div>
        <div class="notice" style="margin-bottom:12px">این آدرس فقط وقتی استفاده می‌شود که هاست روی <span class="mono">@auto</span> باشد و آدرس پنل هم شناسایی نشده باشد. معمولاً نیازی به تغییر نیست؛ هاست‌های پیش‌فرض خودکار از آدرس و پورت باز کردن پنل استفاده می‌کنند.</div>
        <div class="field"><label>عنوان پیش‌فرض اشتراک</label><input class="input" name="sub_title" value="${esc(settings.sub_title)}" ${isOwner ? '' : 'disabled'} /></div>
        <div class="field"><label>لینک پشتیبانی</label><input class="input" name="support_url" value="${esc(settings.support_url || '')}" ${isOwner ? '' : 'disabled'} /></div>
        <div class="field"><label>فاصله به‌روزرسانی اشتراک (ساعت)</label><input class="input" name="sub_update_interval_hours" type="number" min="1" value="${settings.sub_update_interval_hours}" ${isOwner ? '' : 'disabled'} /></div>
        ${isOwner ? '<button class="btn primary small">ذخیره تنظیمات</button>' : '<span class="muted" style="font-size:12px">فقط مالک پنل می‌تواند تغییر دهد</span>'}
      </form></div>
    <div class="panel"><h3 class="panel-title"><span class="bar"></span>تغییر رمز عبور</h3>
      <form id="password-form">
        <div class="field"><label>رمز فعلی</label><input class="input" name="old_password" type="password" autocomplete="current-password" required /></div>
        <div class="field"><label>رمز جدید</label><input class="input" name="new_password" type="password" autocomplete="new-password" minlength="6" required /></div>
        <button class="btn ghost small">تغییر رمز</button></form></div></div>
    <div class="section-head"><h3>کلیدهای API</h3>
      <button class="btn ghost small" onclick="A.newKey()">+ کلید جدید</button></div>
    <div class="table-wrap">${keys.length ? `<div class="table-scroll"><table><thead><tr><th>نام</th><th>پیشوند</th><th>دسترسی</th><th>آخرین استفاده</th><th></th></tr></thead><tbody>${keyRows}</tbody></table></div>`
      : emptyState('کلید API ساخته نشده است', '<div class="code">api_keys = 0</div>')}</div>`);
  const sf = $('#settings-form');
  if (sf && isOwner) sf.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api('/api/settings', { method: 'PATCH', body: {
        server_address: fd.get('server_address'), sub_title: fd.get('sub_title'),
        support_url: fd.get('support_url'), sub_update_interval_hours: Number(fd.get('sub_update_interval_hours')),
      } });
      toast('تنظیمات ذخیره شد');
    } catch (err) { toast(err.message, true); }
  };
  const pf = $('#password-form');
  if (pf) pf.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const res = await api('/api/auth/password', { method: 'POST', body: { old_password: fd.get('old_password'), new_password: fd.get('new_password') } });
      state.token = res.access_token; localStorage.setItem(TOKEN_KEY, state.token);
      state.loginHint = '';
      e.target.reset(); toast('رمز تغییر کرد');
    } catch (err) { toast(err.message, true); }
  };
};

/* ---------------- actions ---------------- */
const A = {};
window.A = A;

A.go = go;
A.logout = async () => { try { await api('/api/auth/logout', { method: 'POST' }); } catch {} clearSession(); renderLogin(); };

A.newUser = () => {
  openModal('کاربر جدید', userForm(null, state.data.groups || []), async (fd) => {
    const body = parseUserForm(fd);
    body.username = fd.get('username');
    await api('/api/users', { method: 'POST', body });
    toast('کاربر ساخته شد'); await go('users');
  });
};
A.editUser = (id) => {
  const u = (state.data.users || []).find((x) => x.id === id);
  if (!u) return;
  openModal('ویرایش کاربر ' + u.username, userForm(u, state.data.groups || []), async (fd) => {
    const body = parseUserForm(fd);
    delete body.username;
    await api(`/api/users/${id}`, { method: 'PATCH', body });
    toast('ذخیره شد'); await go('users');
  });
};
A.delUser = async (id) => {
  if (!confirm('این کاربر حذف شود؟')) return;
  try { await api(`/api/users/${id}`, { method: 'DELETE' }); toast('حذف شد'); await go('users'); }
  catch (err) { toast(err.message, true); }
};
A.resetTraffic = async (id) => {
  try { await api(`/api/users/${id}/reset-traffic`, { method: 'POST' }); toast('مصرف صفر شد'); await go('users'); }
  catch (err) { toast(err.message, true); }
};
A.subLink = (id) => {
  const u = (state.data.users || []).find((x) => x.id === id);
  if (!u) return;
  const base = window.location.origin;
  const path = u.subscription_path;
  const row = (label, url) => `<div class="field"><label>${label}</label>
    <div class="copy-row"><div class="code">${esc(url)}</div>
    <button type="button" class="btn ghost small" data-copy="${esc(url)}" onclick="A.copy(this.dataset.copy)">کپی</button></div></div>`;
  openModal('لینک اشتراک ' + u.username, `
    ${row('لینک اصلی (تشخیص خودکار فرمت)', base + path)}
    ${row('Clash / Mihomo', base + path + '/clash')}
    ${row('Sing-box', base + path + '/sing-box')}
    ${row('Xray JSON', base + path + '/xray')}
    ${u.status !== 'active' ? `<div class="hint-box">وضعیت کاربر «${STATUS_FA[u.status] || u.status}» است؛ اشتراک تا فعال شدن، خالی برمی‌گردد.</div>` : ''}`,
    async () => {});
  setTimeout(() => {
    const btn = document.querySelector('#modal-form button[type=submit]'); if (btn) btn.textContent = 'بستن';
    const c = document.querySelector('#modal-cancel'); if (c) c.style.display = 'none';
  }, 0);
};
A.copy = (text) => copyText(text);

A.editGroup = (id) => {
  const g = id == null ? null : (state.data.groups || []).find((x) => x.id === id);
  const inbounds = state.data.inbounds || [];
  openModal(g ? 'ویرایش گروه' : 'گروه جدید', `
    <div class="field"><label>نام</label><input class="input" name="name" value="${esc(g ? g.name : '')}" required /></div>
    <div class="field"><label>توضیح</label><input class="input" name="description" value="${esc(g ? g.description || '' : '')}" /></div>
    <div class="field"><label>اینباندهای این گروه</label>${checkList('inbound_ids', inbounds.map((i) => ({ value: i.id, label: i.tag })), g ? g.inbound_ids : [])}</div>
    <label class="check"><input type="checkbox" name="is_disabled" ${g && g.is_disabled ? 'checked' : ''}/> غیرفعال باشد</label>`, async (fd) => {
    const body = { name: fd.get('name'), description: fd.get('description') || null, is_disabled: !!fd.get('is_disabled'), inbound_ids: fd.getAll('inbound_ids').map(Number) };
    if (g) await api(`/api/groups/${g.id}`, { method: 'PATCH', body });
    else await api('/api/groups', { method: 'POST', body });
    toast('ذخیره شد'); await go('groups');
  });
};
A.delGroup = async (id) => {
  if (!confirm('این گروه حذف شود؟')) return;
  try { await api(`/api/groups/${id}`, { method: 'DELETE' }); toast('حذف شد'); await go('groups'); } catch (err) { toast(err.message, true); }
};

A.editInbound = (id) => {
  const i = id == null ? null : (state.data.inbounds || []).find((x) => x.id === id);
  const nodes = state.data.nodes || [];
  const defaultNode = i ? (i.node_id ?? '') : (nodes.length ? nodes[0].id : '');
  openModal(i ? 'ویرایش اینباند' : 'اینباند جدید', `
    <div class="row-2">
      <div class="field"><label>تگ</label><input class="input" name="tag" value="${esc(i ? i.tag : '')}" required /></div>
      <div class="field"><label>پروتکل</label>${selectHtml('protocol', PROTOCOLS, i ? i.protocol : 'vless')}</div></div>
    <div class="row-2">
      <div class="field"><label>پورت</label><input class="input" name="port" type="number" min="1" max="65535" value="${i ? i.port : ''}" required /></div>
      <div class="field"><label>شبکه</label>${selectHtml('network', NETWORKS, i ? i.network : 'tcp')}</div></div>
    <div class="row-2">
      <div class="field"><label>امنیت</label>${selectHtml('security', SECURITIES, i ? i.security : 'none')}</div>
      <div class="field"><label>نود بیرونی</label>${selectHtml('node_id', nodes.map((n) => [n.id, n.name]), defaultNode, true)}</div></div>
    <div class="hint-box" style="margin-bottom:12px">بدون نود، اینباند روی هسته محلی همین سرور اجرا می‌شود. برای Hysteria2 پورت روی پورت عمومی پنل (UDP) تنظیم می‌شود. اگر نود بیرونی انتخاب کنید، اینباند روی آن اجرا می‌شود.</div>
    <div class="field"><label>نام نمایشی</label><input class="input" name="remark" value="${esc(i ? i.remark || '' : '')}" /></div>
    <div class="field"><label>streamSettings (JSON) — مثلاً tlsSettings / realitySettings / wsSettings</label>
      <textarea class="input" name="stream_settings" rows="3" dir="ltr">${esc(JSON.stringify(i ? i.stream_settings : {}, null, 1))}</textarea></div>
    <div class="field"><label>settings (JSON) — برای shadowsocks: method</label>
      <textarea class="input" name="settings" rows="2" dir="ltr">${esc(JSON.stringify(i ? i.settings : {}, null, 1))}</textarea></div>
    <label class="check"><input type="checkbox" name="is_disabled" ${i && i.is_disabled ? 'checked' : ''}/> غیرفعال باشد</label>`, async (fd) => {
    let stream = {}, settings = {};
    try { stream = fd.get('stream_settings') ? JSON.parse(fd.get('stream_settings')) : {}; } catch { throw new Error('JSON مربوط به streamSettings نامعتبر است'); }
    try { settings = fd.get('settings') ? JSON.parse(fd.get('settings')) : {}; } catch { throw new Error('JSON مربوط به settings نامعتبر است'); }
    const nodeVal = fd.get('node_id');
    const body = {
      tag: fd.get('tag'), protocol: fd.get('protocol'), port: Number(fd.get('port')),
      network: fd.get('network'), security: fd.get('security'),
      node_id: nodeVal ? Number(nodeVal) : null, remark: fd.get('remark') || null,
      stream_settings: stream, settings, is_disabled: !!fd.get('is_disabled'),
    };
    if (i) await api(`/api/inbounds/${i.id}`, { method: 'PATCH', body });
    else await api('/api/inbounds', { method: 'POST', body });
    toast('ذخیره شد'); await go('inbounds');
  });
};
A.delInbound = async (id) => {
  if (!confirm('این اینباند حذف شود؟')) return;
  try { await api(`/api/inbounds/${id}`, { method: 'DELETE' }); toast('حذف شد'); await go('inbounds'); } catch (err) { toast(err.message, true); }
};

A.editHost = (id) => {
  const h = id == null ? null : (state.data.hosts || []).find((x) => x.id === id);
  const inbounds = state.data.inbounds || [];
  openModal(h ? 'ویرایش هاست' : 'هاست جدید', `
    ${h ? '' : `<div class="field"><label>اینباند</label>${selectHtml('inbound_id', inbounds.map((i) => [i.id, i.tag]), '')}</div>`}
    <div class="row-2">
      <div class="field"><label>نام نمایشی (remark)</label><input class="input" name="remark" value="${esc(h ? h.remark : '')}" required /></div>
      <div class="field"><label>آدرس (IP یا دامنه)</label><input class="input" name="address" value="${esc(h ? h.address : '')}" dir="ltr" required /></div></div>
    <div class="row-2">
      <div class="field"><label>پورت (خالی = پورت اینباند)</label><input class="input" name="port" type="number" min="1" max="65535" value="${h && h.port ? h.port : ''}" /></div>
      <div class="field"><label>SNI</label><input class="input" name="sni" value="${esc(h ? h.sni || '' : '')}" dir="ltr" /></div></div>
    <div class="row-2">
      <div class="field"><label>Host Header</label><input class="input" name="host_header" value="${esc(h ? h.host_header || '' : '')}" dir="ltr" /></div>
      <div class="field"><label>مسیر (path / serviceName)</label><input class="input" name="path" value="${esc(h ? h.path || '' : '')}" dir="ltr" /></div></div>
    <div class="row-2">
      <div class="field"><label>امنیت (خالی = امنیت اینباند)</label>${selectHtml('security', SECURITIES, h ? h.security || '' : '', true)}</div>
      <div class="field"><label>Fingerprint</label><input class="input" name="fingerprint" value="${esc(h ? h.fingerprint || '' : '')}" dir="ltr" placeholder="chrome" /></div></div>
    <div class="row-2">
      <div class="field"><label>ALPN</label><input class="input" name="alpn" value="${esc(h ? h.alpn || '' : '')}" dir="ltr" placeholder="h2,http/1.1" /></div>
      <div class="field"><label>لوکیشن (کد کشور، خالی = بدون لوکیشن)</label><input class="input" name="location" value="${esc(h ? h.location || '' : '')}" dir="ltr" placeholder="de" /></div></div>
    <label class="check"><input type="checkbox" name="is_disabled" ${h && h.is_disabled ? 'checked' : ''}/> غیرفعال باشد</label>`, async (fd) => {
    const body = {
      remark: fd.get('remark'), address: fd.get('address'),
      port: fd.get('port') ? Number(fd.get('port')) : null,
      sni: fd.get('sni') || null, host_header: fd.get('host_header') || null,
      path: fd.get('path') || null, security: fd.get('security') || null,
      alpn: fd.get('alpn') || null, fingerprint: fd.get('fingerprint') || null,
      location: fd.get('location') ? String(fd.get('location')).trim().toLowerCase() : null,
      is_disabled: !!fd.get('is_disabled'),
    };
    if (h) await api(`/api/hosts/${h.id}`, { method: 'PATCH', body });
    else await api('/api/hosts', { method: 'POST', body: { ...body, inbound_id: Number(fd.get('inbound_id')) } });
    toast('ذخیره شد'); await go('hosts');
  });
};
A.delHost = async (id) => {
  if (!confirm('این هاست حذف شود؟')) return;
  try { await api(`/api/hosts/${id}`, { method: 'DELETE' }); toast('حذف شد'); await go('hosts'); } catch (err) { toast(err.message, true); }
};

A.editLocation = (idx) => {
  const data = state.data.locationsData || { locations: [], catalog: [] };
  const loc = idx == null ? null : (data.locations || [])[idx];
  const catalog = data.catalog || [];
  openModal(loc ? 'ویرایش لوکیشن' : 'لوکیشن جدید', `
    <div class="field"><label>انتخاب سریع کشور</label>
      <select class="input" id="loc-catalog"><option value="">— انتخاب دستی —</option>
      ${catalog.map((c) => `<option value="${esc(c.code)}">${esc((c.flag || '') + ' ' + c.name + ' (' + c.code + ')')}</option>`).join('')}</select></div>
    <div class="row-2">
      <div class="field"><label>کد (انگلیسی، مثل de)</label><input class="input" name="code" value="${esc(loc ? loc.code : '')}" dir="ltr" required /></div>
      <div class="field"><label>پرچم (ایموجی)</label><input class="input" name="flag" value="${esc(loc ? loc.flag || '' : '')}" /></div></div>
    <div class="field"><label>نام نمایشی</label><input class="input" name="name" value="${esc(loc ? loc.name : '')}" required /></div>
    <div class="field"><label>آدرس اختصاصی این لوکیشن (خالی = دامنه همین پنل)</label><input class="input" name="address" value="${esc(loc ? loc.address || '' : '')}" dir="ltr" placeholder="مثلاً de.example.com" /></div>
    <div class="field"><label>SNI اختصاصی (خالی = مثل آدرس)</label><input class="input" name="sni" value="${esc(loc ? loc.sni || '' : '')}" dir="ltr" /></div>
    <label class="check"><input type="checkbox" name="enabled" ${!loc || loc.enabled ? 'checked' : ''}/> فعال باشد</label>
    <div class="hint-box" style="margin-top:10px">با ذخیره، کانفیگ‌های این لوکیشن خودکار ساخته یا به‌روز می‌شوند.</div>`, async (fd) => {
    const item = {
      code: String(fd.get('code') || '').trim().toLowerCase(),
      name: String(fd.get('name') || '').trim(),
      flag: String(fd.get('flag') || '').trim(),
      address: String(fd.get('address') || '').trim(),
      sni: String(fd.get('sni') || '').trim(),
      enabled: !!fd.get('enabled'),
    };
    if (!/^[a-z0-9][a-z0-9_-]{1,15}$/.test(item.code)) throw new Error('کد لوکیشن باید انگلیسی و ۲ تا ۱۶ کاراکتر باشد');
    const list = (data.locations || []).slice();
    if (idx == null) {
      if (list.some((x) => x.code === item.code)) throw new Error('این کد لوکیشن قبلاً ثبت شده است');
      list.push(item);
    } else list[idx] = item;
    await api('/api/locations', { method: 'PUT', body: { locations: list } });
    toast('ذخیره شد؛ کانفیگ‌ها ساخته شدند'); await go('locations');
  });
  setTimeout(() => {
    const sel = $('#loc-catalog');
    if (!sel) return;
    sel.onchange = () => {
      const c = catalog.find((x) => x.code === sel.value);
      if (!c) return;
      const f = $('#modal-form');
      if (f && f.elements) {
        f.elements.code.value = c.code; f.elements.name.value = c.name; f.elements.flag.value = c.flag || '';
      }
    };
  }, 0);
};
A.delLocation = (idx) => {
  const data = state.data.locationsData || { locations: [] };
  const loc = (data.locations || [])[idx];
  if (!loc) return;
  if (!confirm('لوکیشن «' + loc.name + '» و کانفیگ‌های آن حذف شوند؟')) return;
  const list = data.locations.filter((_, i) => i !== idx);
  api('/api/locations', { method: 'PUT', body: { locations: list } })
    .then(async () => { toast('حذف شد'); await go('locations'); })
    .catch((err) => toast(err.message, true));
};

A.theme = (id) => { applyTheme(id); };
A.renewKata = async () => {
  if (!confirm('سرور را در داشبورد Katabump تمدید کردید؟ شمارشگر ۴ روز دیگر از الان شروع می‌شود.')) return;
  try {
    state.data.runtime = await api('/api/runtime/renew', { method: 'POST' });
    runtimeClock(state.data.runtime);
    toast('شمارشگر تمدید به‌روز شد');
    await go('kata');
  } catch (err) { toast(err.message, true); }
};
A.refreshCore = async () => {
  try {
    const res = await api('/api/core/refresh', { method: 'POST' });
    toast(res.changed ? 'خروجی Xray به‌روز شد' : 'خروجی از قبل به‌روز بود');
  } catch (err) { toast(err.message, true); }
};
A.exportConfig = async () => {
  try {
    const res = await api('/api/core/config');
    const json = JSON.stringify(res.config, null, 2);
    openModal('خروجی Xray (نود بیرونی)', `    <div class="hint-box" style="margin-bottom:12px">این JSON برای اجرای Xray روی سرور بیرونی خودتان است (اختیاری). هسته محلی از sing-box استفاده می‌کند. نسخه: <b dir="ltr">${esc(res.version)}</b></div>
      <textarea class="input" rows="14" dir="ltr" spellcheck="false" readonly>${esc(json)}</textarea>`, async () => {});
    setTimeout(() => {
      const btn = document.querySelector('#modal-form button[type=submit]'); if (btn) btn.textContent = 'بستن';
      const c = document.querySelector('#modal-cancel'); if (c) c.style.display = 'none';
    }, 0);
  } catch (err) { toast(err.message, true); }
};

A.newNode = () => {
  openModal('نود جدید', `
    <div class="hint-box" style="margin-bottom:12px">این نود یک سرور بیرونی (VPS) است که Xray روی آن اجرا می‌شود؛ روی خود Katabump چیزی اجرا نکنید.</div>
    <div class="field"><label>نام نود</label><input class="input" name="name" required /></div>
    <div class="row-2">
      <div class="field"><label>آدرس عمومی (دامنه یا IP سرور شما)</label><input class="input" name="address" dir="ltr" required /></div>
      <div class="field"><label>پورت (اختیاری)</label><input class="input" name="port" type="number" min="1" max="65535" /></div></div>`,
    async (fd) => {
      const res = await api('/api/nodes', { method: 'POST', body: { name: fd.get('name'), address: fd.get('address'), port: fd.get('port') ? Number(fd.get('port')) : null } });
      await go('nodes');
      A.nodeHelp(res.id);
    });
};
A.nodeHelp = (id) => {
  const n = (state.data.nodes || []).find((x) => x.id === id);
  if (!n || !n.secret) return;
  const base = window.location.origin;
  const cmd = `KATA_PANEL_URL=${base} \\\nKATA_NODE_NAME=${n.name} \\\nKATA_NODE_ID=${n.id} \\\nKATA_NODE_SECRET=${n.secret} \\\nXRAY_BINARY=/usr/local/bin/xray \\\npython -m kata.core.agent`;
  openModal('راه‌اندازی نود ' + n.name, `
    <div class="hint-box" style="margin-bottom:14px">این دستور را روی <b>VPS بیرونی خودتان</b> (نه داخل Katabump) اجرا کنید. کد پنل (پوشه <span class="mono">kata/</span>) را روی نود هم قرار دهید. عامل نود کانفیگ را از پنل می‌گیرد، Xray را اجرا می‌کند و مصرف را برمی‌گرداند.</div>
    <div class="field"><label>secret (فقط یک بار بهتر است کپی شود)</label>
      <div class="copy-row"><div class="code">${esc(n.secret)}</div>
      <button type="button" class="btn ghost small" data-copy="${esc(n.secret)}" onclick="A.copy(this.dataset.copy)">کپی</button></div></div>
    <div class="field"><label>دستور اجرا</label>
      <div class="copy-row"><div class="code">${esc(cmd)}</div>
      <button type="button" class="btn ghost small" data-copy="${esc(cmd)}" onclick="A.copy(this.dataset.copy)">کپی</button></div></div>
    <div class="head-actions" style="margin-top:12px">
      <button type="button" class="btn primary small" onclick="A.bindInbounds(${n.id})">اتصال همه اینباندها به این نود</button>
      <button type="button" class="btn ghost small" onclick="A.edgeConfig(${n.id})">نمایش کانفیگ Nginx لبه (TLS 443)</button>
    </div>`,
    async () => {});
  setTimeout(() => {
    const btn = document.querySelector('#modal-form button[type=submit]'); if (btn) btn.textContent = 'بستن';
    const c = document.querySelector('#modal-cancel'); if (c) c.style.display = 'none';
  }, 0);
};
A.bindInbounds = async (id) => {
  if (!confirm('همه اینباندها به این نود وصل شوند؟')) return;
  try {
    const inbounds = await api('/api/inbounds');
    for (const inb of inbounds) {
      if (inb.node_id !== id) await api('/api/inbounds/' + inb.id, { method: 'PATCH', body: { node_id: id } });
    }
    closeModal();
    toast('همه اینباندها به نود وصل شدند');
    await go('nodes');
  } catch (err) { toast(err.message, true); }
};
A.edgeConfig = async (id) => {
  try {
    const res = await fetch(`/api/nodes/${id}/edge`, { headers: state.token ? { Authorization: 'Bearer ' + state.token } : {} });
    const text = await res.text();
    if (!res.ok) throw new Error('دریافت کانفیگ Nginx ناموفق بود');
    openModal('کانفیگ Nginx لبه نود', `<div class="hint-box" style="margin-bottom:12px">این کانفیگ را روی <b>VPS بیرونی</b> در <span class="mono">/etc/nginx/conf.d/</span> بگذارید، دامنه و مسیر گواهی TLS را جای‌گذاری کنید و nginx را ریلود کنید. روی Katabump اجرا نشود.</div>
      <textarea class="input" rows="15" dir="ltr" spellcheck="false" readonly>${esc(text)}</textarea>`, async () => {});
    setTimeout(() => {
      const btn = document.querySelector('#modal-form button[type=submit]'); if (btn) btn.textContent = 'بستن';
      const c = document.querySelector('#modal-cancel'); if (c) c.style.display = 'none';
    }, 0);
  } catch (err) { toast(err.message, true); }
};
A.toggleNode = async (id, status) => {
  try { await api(`/api/nodes/${id}`, { method: 'PATCH', body: { status } }); toast('ذخیره شد'); await go('nodes'); } catch (err) { toast(err.message, true); }
};
A.delNode = async (id) => {
  if (!confirm('این نود حذف شود؟')) return;
  try { await api(`/api/nodes/${id}`, { method: 'DELETE' }); toast('حذف شد'); await go('nodes'); } catch (err) { toast(err.message, true); }
};

function adminForm(a) {
  return `
    <div class="row-2">
      <div class="field"><label>نام کاربری</label><input class="input" name="username" value="${esc(a ? a.username : '')}" ${a ? 'disabled' : 'required'} /></div>
      <div class="field"><label>${a ? 'رمز جدید (خالی = بدون تغییر)' : 'رمز عبور'}</label><input class="input" name="password" type="password" autocomplete="new-password" ${a ? '' : 'minlength="6" required'} /></div></div>
    <div class="row-2">
      <div class="field"><label>نقش</label>${selectHtml('role', [['owner', 'مالک'], ['admin', 'مدیر'], ['reseller', 'نماینده']], a ? a.role : 'admin')}</div>
      <div class="field"><label>وضعیت</label>${selectHtml('status', [['active', 'فعال'], ['disabled', 'غیرفعال']], a ? a.status : 'active')}</div></div>
    <div class="row-2">
      <div class="field"><label>سقف مصرف نماینده (گیگابایت)</label><input class="input" name="data_limit_gb" type="number" step="0.01" min="0" value="${a && a.data_limit ? +(a.data_limit / 1073741824).toFixed(2) : ''}" /></div>
      <div class="field"><label>انقضا (اختیاری)</label><input class="input" name="expires_at" type="datetime-local" value="${a && a.expires_at ? new Date(a.expires_at).toISOString().slice(0, 16) : ''}" /></div></div>
    <div class="field"><label>عنوان اشتراک سفارشی</label><input class="input" name="sub_title" value="${esc(a ? a.sub_title || '' : '')}" /></div>
    <div class="field"><label>دامنه اشتراک سفارشی</label><input class="input" name="sub_domain" value="${esc(a ? a.sub_domain || '' : '')}" dir="ltr" /></div>
    <div class="field"><label>لینک پشتیبانی</label><input class="input" name="support_url" value="${esc(a ? a.support_url || '' : '')}" dir="ltr" /></div>`;
}
A.editAdmin = (id) => {
  const a = id == null ? null : (state.data.admins || []).find((x) => x.id === id);
  openModal(a ? 'ویرایش مدیر' : 'مدیر جدید', adminForm(a), async (fd) => {
    const gb = fd.get('data_limit_gb') === '' ? null : Number(fd.get('data_limit_gb'));
    const exp = fd.get('expires_at');
    const body = {
      role: fd.get('role'), status: fd.get('status'),
      data_limit: gb === null ? null : Math.round(gb * 1073741824),
      expires_at: exp ? new Date(exp).toISOString() : null,
      sub_title: fd.get('sub_title') || null, sub_domain: fd.get('sub_domain') || null, support_url: fd.get('support_url') || null,
    };
    if (fd.get('password')) body.password = fd.get('password');
    if (a) await api(`/api/admins/${a.id}`, { method: 'PATCH', body });
    else { body.username = fd.get('username'); await api('/api/admins', { method: 'POST', body }); }
    toast('ذخیره شد'); await go('team');
  });
};
A.delAdmin = async (id) => {
  if (!confirm('این مدیر حذف شود؟')) return;
  try { await api(`/api/admins/${id}`, { method: 'DELETE' }); toast('حذف شد'); await go('team'); } catch (err) { toast(err.message, true); }
};

A.newKey = () => {
  openModal('کلید API جدید', `
    <div class="field"><label>نام</label><input class="input" name="name" value="key" required /></div>
    <div class="field"><label>دسترسی‌ها</label>
      <div class="checks">
        <label class="check"><input type="checkbox" name="scope" value="*" checked /> کامل (*)</label>
        <label class="check"><input type="checkbox" name="scope" value="read" /> فقط خواندن</label>
        <label class="check"><input type="checkbox" name="scope" value="write" /> نوشتن</label>
      </div></div>`,
    async (fd) => {
      const scopes = fd.getAll('scope');
      const res = await api('/api/api-keys', { method: 'POST', body: { name: fd.get('name'), scopes: scopes.length ? scopes : ['*'] } });
      await go('settings');
      openModal('کلید ساخته شد', `<div class="hint-box" style="margin-bottom:14px">این کلید فقط همین یک بار نمایش داده می‌شود.</div>
        <div class="copy-row"><div class="code">${esc(res.api_key)}</div>
        <button type="button" class="btn ghost small" data-copy="${esc(res.api_key)}" onclick="A.copy(this.dataset.copy)">کپی</button></div>`, async () => {});
      setTimeout(() => {
        const btn = document.querySelector('#modal-form button[type=submit]'); if (btn) btn.textContent = 'بستن';
        const c = document.querySelector('#modal-cancel'); if (c) c.style.display = 'none';
      }, 0);
    });
};
A.delKey = async (id) => {
  if (!confirm('این کلید حذف شود؟')) return;
  try { await api(`/api/api-keys/${id}`, { method: 'DELETE' }); toast('حذف شد'); await go('settings'); } catch (err) { toast(err.message, true); }
};

/* ---------------- boot ---------------- */
function hidePreloader() {
  const pre = $('#preloader');
  if (pre) { pre.classList.add('off'); setTimeout(() => pre.remove(), 500); }
}
async function boot() {
  if (!state.token) throw new Error('no token');
  state.admin = await api('/api/auth/me');
  await go('overview');
}
(async function start() {
  try {
    const st = await api('/api/setup/status');
    if (!st.initialized) { renderSetup(); hidePreloader(); return; }
    state.loginHint = st.login_hint || '';
    if (state.token) {
      try { await boot(); hidePreloader(); return; }
      catch { clearSession(); }
    }
    if (state.loginHint) {
      // first visit after auto-setup: sign in with the default owner account right away
      const [username, ...rest] = state.loginHint.split(' / ');
      try {
        const res = await api('/api/auth/login', { method: 'POST', body: { username, password: rest.join(' / ') } });
        state.token = res.access_token;
        localStorage.setItem(TOKEN_KEY, state.token);
        await boot();
        hidePreloader();
        return;
      } catch { /* show the manual login form below */ }
    }
    renderLogin(); hidePreloader();
  } catch (err) {
    $('#app').innerHTML = `<div class="auth-wrap"><div class="auth-shell"><div class="auth-card glass">
      <h2 class="auth-title">خطا در اتصال به سرور</h2><p class="auth-sub">${esc(err.message)}</p>
      <div class="hint-box">اتصال پنل به سرور برقرار نشد. چند لحظه بعد دوباره تلاش کنید.</div></div></div></div>`;
    startHealthLoop();
  } finally {
    hidePreloader();
  }
})();
