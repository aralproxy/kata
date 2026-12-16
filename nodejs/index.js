#!/usr/bin/env node
'use strict';
/*
 * KATA Panel — Node.js edition for KataBump.
 * Zero npm dependencies. Serves the same web/ UI as the Python edition and runs
 * a local sing-box core behind a public-port TCP multiplexer.
 */

const http = require('http');
const net = require('net');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const https = require('https');
const { spawn, spawnSync } = require('child_process');

const VERSION = '1.0.0';
const EDITION = 'KataBump Free Edition (Node.js)';
const ROOT = __dirname;

function firstExisting(list) {
  for (const p of list) if (p && fs.existsSync(p)) return p;
  return '';
}
const WEB_DIR = firstExisting([
  path.join(ROOT, 'web'),
  path.join(ROOT, '..', 'web'),
  path.join(process.cwd(), 'web'),
]);
const ASSETS_DIR = firstExisting([
  path.join(ROOT, 'assets'),
  path.join(ROOT, '..', 'assets'),
  path.join(process.cwd(), 'assets'),
]);

const DATA_DIR = process.env.KATA_DATA_DIR
  ? path.resolve(process.env.KATA_DATA_DIR)
  : path.join(process.cwd(), 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

function loadDotEnv() {
  const files = [path.join(ROOT, '.env'), path.join(process.cwd(), '.env'), path.join(ROOT, '..', '.env')];
  const seen = new Set();
  for (const file of files) {
    if (seen.has(file)) continue;
    seen.add(file);
    try {
      if (!fs.existsSync(file)) continue;
      for (const rawLine of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
        let line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        if (line.startsWith('export ')) line = line.slice(7).trim();
        const eq = line.indexOf('=');
        if (eq < 1) continue;
        const key = line.slice(0, eq).trim();
        let value = line.slice(eq + 1).trim();
        if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
        else { const hash = value.indexOf(' #'); if (hash >= 0) value = value.slice(0, hash).trim(); }
        if (key && process.env[key] === undefined) process.env[key] = value;
      }
      console.log(`[kata] loaded .env: ${file}`);
    } catch (err) {
      console.error(`[kata] cannot read ${file}:`, err.message);
    }
  }
}
loadDotEnv();

function detectPort() {
  for (const name of ['SERVER_PORT', 'PORT', 'ALLOCATION_PORT', 'NODE_PORT', 'KATA_PORT']) {
    const raw = String(process.env[name] || '').trim();
    if (/^\d+$/.test(raw)) {
      const port = parseInt(raw, 10);
      if (port > 0 && port < 65536) return { port, from: name };
    }
  }
  return { port: 3000, from: 'default' };
}
const DETECTED = detectPort();
const PORT = DETECTED.port;
const HOST = process.env.HOST || '0.0.0.0';
const RENEW_DAYS = Math.max(1, parseInt(process.env.KATA_RENEW_DAYS || '4', 10) || 4);
const PLAN = { name: 'Free', ram_mb: 308, disk_mb: 716, cpu_percent: 25, renew_days: RENEW_DAYS, max_locations: 128, local_core: true, scanner: false, tunnel: false };
const SINGBOX_VERSION = process.env.KATA_SINGBOX_VERSION || '1.11.15';
const BIN_DIR = path.join(DATA_DIR, 'bin');
const BIN_PATH = path.join(BIN_DIR, 'sing-box');
const SB_CONFIG = path.join(DATA_DIR, 'sing-box.json');
const SB_LOG = path.join(DATA_DIR, 'sing-box.log');
const DB_FILE = path.join(DATA_DIR, 'kata.json');
const HY2_SNI = process.env.KATA_HY2_SNI || 'www.google.com';
const SHADOWTLS_SNI = process.env.KATA_SHADOWTLS_SNI || 'www.microsoft.com';
const STARTED_AT = Date.now();

/* ------------------------------------------------------------------ storage */
function emptyDb() {
  return {
    seq: {}, admins: [], api_keys: [], users: [], groups: [], inbounds: [], hosts: [], nodes: [],
    settings: {}, audit: [], locations: null, multi_location: false,
  };
}
function loadDb() {
  try {
    if (fs.existsSync(DB_FILE)) {
      const db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
      const base = emptyDb();
      return Object.assign(base, db);
    }
  } catch (err) {
    console.error('[kata] cannot read database, starting fresh:', err.message);
  }
  return emptyDb();
}
let DB = loadDb();
let saveTimer = null;
function saveDb() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      const tmp = DB_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(DB, null, 2));
      fs.renameSync(tmp, DB_FILE);
    } catch (err) {
      console.error('[kata] save failed:', err.message);
    }
  }, 30);
}
function saveDbNow() {
  saveTimer = null;
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(DB, null, 2));
  } catch (err) { console.error('[kata] save failed:', err.message); }
}
function nextId(kind) {
  const n = parseInt(DB.seq && DB.seq[kind] ? DB.seq[kind] : 0, 10) + 1;
  DB.seq[kind] = n;
  return n;
}
function nowIso() { return new Date().toISOString(); }
function parseDate(value) {
  if (value === null || value === undefined || value === '') return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
function setting(key, fallback) {
  return Object.prototype.hasOwnProperty.call(DB.settings, key) && DB.settings[key] !== undefined && DB.settings[key] !== null
    ? DB.settings[key]
    : fallback;
}
function setSetting(key, value) { DB.settings[key] = value; saveDb(); }

/* ------------------------------------------------------------------ security */
function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.pbkdf2Sync(String(password), salt, 120000, 32, 'sha256');
  return `pbkdf2$120000$${salt.toString('hex')}$${hash.toString('hex')}`;
}
function verifyPassword(password, stored) {
  try {
    const parts = String(stored || '').split('$');
    if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
    const iterations = parseInt(parts[1], 10);
    const salt = Buffer.from(parts[2], 'hex');
    const expected = Buffer.from(parts[3], 'hex');
    const actual = crypto.pbkdf2Sync(String(password), salt, iterations, expected.length, 'sha256');
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch { return false; }
}
function secretKey() {
  if (!DB.settings._secret) {
    DB.settings._secret = crypto.randomBytes(48).toString('base64url');
    saveDbNow();
  }
  return DB.settings._secret;
}
function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function signToken(admin) {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const payload = b64url(JSON.stringify({ sub: String(admin.id), tv: admin.token_version || 0, iat: now, exp: now + 86400 }));
  const sig = b64url(crypto.createHmac('sha256', secretKey()).update(`${header}.${payload}`).digest());
  return `${header}.${payload}.${sig}`;
}
function verifyToken(token) {
  try {
    const parts = String(token).split('.');
    if (parts.length !== 3) return null;
    const sig = b64url(crypto.createHmac('sha256', secretKey()).update(`${parts[0]}.${parts[1]}`).digest());
    if (sig !== parts[2]) return null;
    const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    if (!payload || (payload.exp && payload.exp < Math.floor(Date.now() / 1000))) return null;
    return payload;
  } catch { return null; }
}
function hashApiKey(raw) { return crypto.createHash('sha256').update(raw).digest('hex'); }
function newCredentials() {
  return {
    uuid: crypto.randomUUID(),
    password: crypto.randomBytes(18).toString('base64url'),
    ss_password: crypto.randomBytes(18).toString('base64url'),
    stls_password: crypto.randomBytes(18).toString('base64url'),
  };
}

/* ------------------------------------------------------------------ serializers */
function effectiveStatus(user) {
  if (user.status === 'disabled') return 'disabled';
  if (user.status === 'on_hold') {
    if (user.on_hold_expire_duration && user.on_hold_started_at) {
      const started = new Date(user.on_hold_started_at).getTime();
      if (started + user.on_hold_expire_duration * 1000 <= Date.now()) return 'expired';
    }
    return 'on_hold';
  }
  if (user.expire_at && new Date(user.expire_at).getTime() <= Date.now()) return 'expired';
  if (user.data_limit != null && (user.used_traffic || 0) >= user.data_limit) return 'limited';
  return 'active';
}
function groupById(id) { return DB.groups.find((g) => g.id === id); }
function adminById(id) { return DB.admins.find((a) => a.id === id); }
function adminView(a) {
  return {
    id: a.id, username: a.username, role: a.role, status: a.status, data_limit: a.data_limit,
    used_traffic: a.used_traffic || 0, expires_at: a.expires_at || null, sub_title: a.sub_title || null,
    sub_domain: a.sub_domain || null, support_url: a.support_url || null, custom_variables: a.custom_variables || null,
    created_at: a.created_at, last_login_at: a.last_login_at || null,
  };
}
function groupView(g) {
  const inbounds = (g.inbound_ids || []).map((id) => DB.inbounds.find((i) => i.id === id)).filter(Boolean);
  return {
    id: g.id, name: g.name, description: g.description || null, is_disabled: !!g.is_disabled,
    inbound_ids: inbounds.map((i) => i.id), inbounds: inbounds.map((i) => ({ id: i.id, tag: i.tag })),
    created_at: g.created_at,
  };
}
function inboundView(i) {
  const node = i.node_id ? DB.nodes.find((n) => n.id === i.node_id) : null;
  return {
    id: i.id, tag: i.tag, protocol: i.protocol, listen: i.listen, port: i.port, network: i.network,
    security: i.security, node_id: i.node_id || null, node_name: node ? node.name : null, remark: i.remark || null,
    settings: i.settings || {}, stream_settings: i.stream_settings || {}, sniffing: i.sniffing || {},
    is_disabled: !!i.is_disabled, group_ids: i.group_ids || [],
    host_count: DB.hosts.filter((h) => h.inbound_id === i.id).length, created_at: i.created_at,
  };
}
function hostView(h) {
  const inb = DB.inbounds.find((i) => i.id === h.inbound_id);
  return {
    id: h.id, inbound_id: h.inbound_id, inbound_tag: inb ? inb.tag : null, remark: h.remark,
    address: h.address, port: h.port || null, sni: h.sni || null, host_header: h.host_header || null,
    path: h.path || null, security: h.security || null, alpn: h.alpn || null, fingerprint: h.fingerprint || null,
    location: h.location || null, is_disabled: !!h.is_disabled, priority: h.priority || 0, created_at: h.created_at,
  };
}
function nodeView(n, includeSecret) {
  const out = {
    id: n.id, name: n.name, address: n.address, port: n.port || null, status: n.status || 'connecting',
    message: n.message || null, version: n.version || null, usage_up: n.usage_up || 0, usage_down: n.usage_down || 0,
    last_seen_at: n.last_seen_at || null, created_at: n.created_at,
  };
  if (includeSecret) out.secret = n.secret;
  return out;
}
function userView(u) {
  const groups = (u.group_ids || []).map(groupById).filter(Boolean);
  const admin = adminById(u.admin_id);
  return {
    id: u.id, username: u.username, status: effectiveStatus(u), stored_status: u.status,
    data_limit: u.data_limit != null ? u.data_limit : null, used_traffic: u.used_traffic || 0,
    reset_strategy: u.reset_strategy || 'no_reset', expire_at: u.expire_at || null,
    on_hold_expire_duration: u.on_hold_expire_duration || null, on_hold_started_at: u.on_hold_started_at || null,
    auto_delete_in_days: u.auto_delete_in_days != null ? u.auto_delete_in_days : null,
    hwid_limit: u.hwid_limit != null ? u.hwid_limit : null, note: u.note || null,
    sub_token: u.sub_token, subscription_path: `/sub/${u.sub_token}`, credentials: u.credentials || {},
    group_ids: groups.map((g) => g.id), groups: groups.map((g) => ({ id: g.id, name: g.name })),
    admin_id: u.admin_id, admin_username: admin ? admin.username : null, online_at: u.online_at || null,
    last_status_change: u.last_status_change || null, last_reset_at: u.last_reset_at || null, created_at: u.created_at,
  };
}

/* ------------------------------------------------------------------ countries */
const COUNTRIES = [
  ['us', 'آمریکا', '🇺🇸'], ['ca', 'کانادا', '🇨🇦'], ['gb', 'انگلیس', '🇬🇧'], ['fr', 'فرانسه', '🇫🇷'],
  ['de', 'آلمان', '🇩🇪'], ['nl', 'هلند', '🇳🇱'], ['se', 'سوئد', '🇸🇪'], ['ch', 'سوئیس', '🇨🇭'],
  ['fi', 'فنلاند', '🇫🇮'], ['pl', 'لهستان', '🇵🇱'], ['it', 'ایتالیا', '🇮🇹'], ['es', 'اسپانیا', '🇪🇸'],
  ['at', 'اتریش', '🇦🇹'], ['be', 'بلژیک', '🇧🇪'], ['cz', 'چک', '🇨🇿'], ['ro', 'رومانی', '🇷🇴'],
  ['gr', 'یونان', '🇬🇷'], ['tr', 'ترکیه', '🇹🇷'], ['ae', 'امارات', '🇦🇪'], ['sa', 'عربستان', '🇸🇦'],
  ['il', 'اسرائیل', '🇮🇱'], ['ru', 'روسیه', '🇷🇺'], ['in', 'هند', '🇮🇳'], ['sg', 'سنگاپور', '🇸🇬'],
  ['jp', 'ژاپن', '🇯🇵'], ['kr', 'کره جنوبی', '🇰🇷'], ['hk', 'هنگ‌کنگ', '🇭🇰'], ['my', 'مالزی', '🇲🇾'],
  ['au', 'استرالیا', '🇦🇺'], ['br', 'برزیل', '🇧🇷'], ['za', 'آفریقای جنوبی', '🇿🇦'], ['ar', 'آرژانتین', '🇦🇷'],
].map(([code, name, flag]) => ({ code, name, flag }));
const DEFAULT_LOCATION_CODES = ['us', 'ca', 'gb', 'fr', 'de', 'nl', 'se', 'tr', 'ae', 'jp', 'sg', 'au'];
function defaultLocations() {
  return DEFAULT_LOCATION_CODES.map((code) => {
    const c = COUNTRIES.find((x) => x.code === code);
    return { code, name: c ? c.name : code, flag: c ? c.flag : '', address: '', sni: '', enabled: true };
  });
}

/* ------------------------------------------------------------------ defaults */
const DEFAULT_INBOUNDS = [
  { tag: 'kata-vless-ws', protocol: 'vless', network: 'ws', port: 10001, prefix: '/kata-ws/', remark: '⚡ KATA VLESS WS' },
  { tag: 'kata-vmess-ws', protocol: 'vmess', network: 'ws', port: 10002, prefix: '/kata-vmess/', remark: '💎 KATA VMess WS' },
  { tag: 'kata-vless-hu', protocol: 'vless', network: 'httpupgrade', port: 10003, prefix: '/kata-hu/', remark: '🌙 KATA VLESS HTTPUpgrade' },
  { tag: 'kata-vless-grpc', protocol: 'vless', network: 'grpc', port: 10004, prefix: 'kata-grpc-', remark: '🚀 KATA VLESS gRPC' },
  { tag: 'kata-trojan-ws', protocol: 'trojan', network: 'ws', port: 10005, prefix: '/kata-trojan/', remark: '🔥 KATA Trojan WS' },
  { tag: 'kata-hysteria2', protocol: 'hysteria2', network: 'udp', port: 0, prefix: '', remark: '⚡ KATA Hysteria2' },
  { tag: 'kata-shadowtls', protocol: 'shadowtls', network: 'tcp', port: 10007, prefix: '', remark: '🛡 KATA ShadowTLS + VLESS' },
  { tag: 'kata-shadowsocks', protocol: 'shadowsocks', network: 'tcp', port: 10008, prefix: '', remark: '💠 KATA Shadowsocks' },
  { tag: 'kata-socks', protocol: 'socks', network: 'tcp', port: 10009, prefix: '', remark: '🧦 KATA SOCKS5' },
  { tag: 'kata-http', protocol: 'http', network: 'tcp', port: 10010, prefix: '', remark: '🌐 KATA HTTP Proxy' },
];
function buildDefaultInbound(spec, port) {
  const stream = { network: spec.network, security: 'none', sockopt: { tcpNoDelay: true } };
  const blob = {};
  if (spec.network === 'ws') stream.wsSettings = { path: `${spec.prefix}${crypto.randomBytes(6).toString('hex')}` };
  else if (spec.network === 'httpupgrade') stream.httpupgradeSettings = { path: `${spec.prefix}${crypto.randomBytes(6).toString('hex')}` };
  else if (spec.network === 'grpc') stream.grpcSettings = { serviceName: `${spec.prefix}${crypto.randomBytes(4).toString('hex')}` };
  if (spec.protocol === 'vless') blob.decryption = 'none';
  else if (spec.protocol === 'hysteria2') { stream.security = 'tls'; blob.sni = HY2_SNI; blob.obfs_password = crypto.randomBytes(8).toString('hex'); }
  else if (spec.protocol === 'shadowtls') blob.sni = SHADOWTLS_SNI;
  else if (spec.protocol === 'shadowsocks') { blob.method = 'aes-256-gcm'; blob.password = crypto.randomBytes(18).toString('base64url'); }
  return {
    tag: spec.tag, protocol: spec.protocol, listen: '127.0.0.1', port: port || PORT, network: spec.network,
    security: spec.protocol === 'hysteria2' ? 'tls' : 'none', node_id: null, remark: spec.remark,
    settings: blob, stream_settings: stream,
    sniffing: { enabled: true, destOverride: ['http', 'tls', 'quic'], routeOnly: true },
    is_disabled: false, group_ids: [], created_at: nowIso(),
  };
}
function inboundPath(inb) {
  const stream = inb.stream_settings || {};
  const net = (stream.network || inb.network || 'tcp').toLowerCase();
  if (net === 'ws') return (stream.wsSettings || {}).path || '/';
  if (net === 'httpupgrade') return (stream.httpupgradeSettings || {}).path || '/';
  if (net === 'grpc') return (stream.grpcSettings || {}).serviceName || '';
  return '/';
}
function syncLocationHosts() {
  const locations = DB.locations || defaultLocations();
  const active = DB.multi_location ? locations.filter((l) => l.enabled !== false) : [];
  const desired = new Map();
  DEFAULT_INBOUNDS.forEach((spec, index) => {
    const inb = DB.inbounds.find((i) => i.tag === spec.tag);
    if (!inb) return;
    desired.set(`base:${spec.tag}:public`, {
      inbound_id: inb.id, remark: spec.remark, address: '@auto', port: 0, sni: null, host_header: null,
      path: null, security: 'none', alpn: null, fingerprint: null, priority: index, location: null,
    });
    active.forEach((loc, li) => {
      desired.set(`loc:${loc.code}:${spec.tag}:public`, {
        inbound_id: inb.id, remark: `${`${loc.flag || ''} ${loc.name}`.trim()} | ${spec.remark}`,
        address: loc.address || '@auto', port: 0, sni: loc.sni || null, host_header: null, path: null,
        security: 'none', alpn: null, fingerprint: null, priority: 1000 + li * 100 + index, location: loc.code,
      });
    });
  });
  for (const host of [...DB.hosts]) {
    if (!host.auto_key || !(host.auto_key.startsWith('base:') || host.auto_key.startsWith('loc:'))) continue;
    if (!desired.has(host.auto_key)) DB.hosts = DB.hosts.filter((h) => h.id !== host.id);
  }
  for (const [key, fields] of desired.entries()) {
    let host = DB.hosts.find((h) => h.auto_key === key);
    if (!host) {
      host = Object.assign({ id: nextId('hosts'), auto_key: key, is_disabled: false, created_at: nowIso() }, fields);
      DB.hosts.push(host);
    } else {
      Object.assign(host, fields);
    }
  }
}
function bootstrap() {
  if (!DB.admins.length) {
    const envPass = String(process.env.KATA_OWNER_PASSWORD || '').trim();
    const username = String(process.env.KATA_OWNER_USERNAME || 'admin').trim() || 'admin';
    const password = envPass || 'admin';
    DB.admins.push({
      id: nextId('admins'), username, password_hash: hashPassword(password), role: 'owner', status: 'active',
      data_limit: null, used_traffic: 0, expires_at: null, sub_title: null, sub_domain: null, support_url: null,
      custom_variables: null, token_version: 0, created_at: nowIso(), last_login_at: null,
    });
    console.log(envPass
      ? `[kata] Auto-created owner '${username}' from KATA_OWNER_PASSWORD.`
      : `[kata] Auto-created owner '${username}' with default password 'admin'. Change it in Settings.`);
  }
  if (!DB.settings.server_address) DB.settings.server_address = process.env.KATA_SERVER_ADDRESS || '';
  if (!DB.settings.sub_title) DB.settings.sub_title = process.env.KATA_SUB_TITLE || 'KATA Subscription';
  if (!DB.settings.support_url) DB.settings.support_url = process.env.KATA_SUPPORT_URL || '';
  if (!DB.settings.sub_update_interval_hours) DB.settings.sub_update_interval_hours = 12;
  if (!DB.settings.renew_at) DB.settings.renew_at = new Date(Date.now() + RENEW_DAYS * 86400000).toISOString();
  if (!DB.locations) DB.locations = defaultLocations();

  let group = DB.groups[0];
  if (!group) {
    group = { id: nextId('groups'), name: 'Kata Default', description: 'گروه پیش‌فرض که خودکار ساخته شد', is_disabled: false, inbound_ids: [], created_at: nowIso() };
    DB.groups.push(group);
  }
  for (const spec of DEFAULT_INBOUNDS) {
    let inb = DB.inbounds.find((i) => i.tag === spec.tag);
    if (!inb) {
      inb = buildDefaultInbound(spec, spec.port || PORT);
      inb.id = nextId('inbounds');
      DB.inbounds.push(inb);
    }
    if (!group.inbound_ids.includes(inb.id)) group.inbound_ids.push(inb.id);
  }
  syncLocationHosts();
  if (!DB.users.length) {
    const username = String(process.env.KATA_FIRST_USER || 'kata_user1').trim() || 'kata_user1';
    const sample = {
      id: nextId('users'), username, credentials: newCredentials(), status: 'active', data_limit: null,
      used_traffic: 0, reset_strategy: 'no_reset', expire_at: new Date(Date.now() + 30 * 86400000).toISOString(),
      on_hold_expire_duration: null, on_hold_started_at: null, auto_delete_in_days: null, hwid_limit: null,
      note: 'کاربر نمونه که خودکار ساخته شد', sub_token: crypto.randomBytes(24).toString('base64url'),
      group_ids: [group.id], admin_id: DB.admins[0].id, online_at: null, last_status_change: null,
      last_reset_at: null, created_at: nowIso(),
    };
    DB.users.push(sample);
  }
  saveDbNow();
}

/* ------------------------------------------------------------------ local core */
let ROUTES = { ws: {}, grpc: null, socks: null, http: null, shadowtls: null, ss: null };
let coreProc = null;
let coreVersion = null;
let coreError = null;
let binChecked = false;
let binFound = '';
const coreLock = (() => { let busy = false; const queue = []; return (fn) => new Promise((resolve) => { const run = async () => { busy = true; try { resolve(await fn()); } finally { busy = false; if (queue.length) queue.shift()(); } }; if (busy) queue.push(run); else run(); }); })();

function binaryPath() {
  const override = String(process.env.KATA_SINGBOX_BINARY || '').trim();
  if (override && fs.existsSync(override)) return override;
  try { if (fs.existsSync(BIN_PATH) && fs.statSync(BIN_PATH).size > 1000000) return BIN_PATH; } catch {}
  return '';
}
function archName() {
  const m = process.arch === 'x64' ? 'amd64' : process.arch === 'arm64' ? 'arm64' : process.arch === 'arm' ? 'armv7' : 'amd64';
  return m;
}
function download(url, dest, redirects = 0) {
  return new Promise((resolve, reject) => {
    let parsed;
    try { parsed = new URL(url); } catch (err) { reject(err); return; }
    const mod = parsed.protocol === 'http:' ? http : https;
    const req = mod.get(parsed, { headers: { 'User-Agent': 'kata-panel' }, timeout: 120000 }, (res) => {
      const status = res.statusCode || 0;
      const location = res.headers.location;
      if ([301, 302, 303, 307, 308].includes(status) && location && redirects < 5) {
        res.resume();
        download(new URL(location, url).toString(), dest, redirects + 1).then(resolve, reject);
        return;
      }
      if (status !== 200) { res.resume(); reject(new Error(`HTTP ${status}`)); return; }
      const out = fs.createWriteStream(dest);
      res.pipe(out);
      out.on('finish', () => out.close(() => resolve()));
      out.on('error', reject);
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('download timed out')));
    req.on('error', reject);
  });
}
async function ensureBinary() {
  if (binFound && fs.existsSync(binFound)) return binFound;
  const found = binaryPath();
  if (found) { binFound = found; binChecked = true; return found; }
  if (binChecked) return '';
  try {
    fs.mkdirSync(BIN_DIR, { recursive: true });
    const arch = archName();
    const name = `sing-box-${SINGBOX_VERSION}-linux-${arch}.tar.gz`;
    const url = process.env.KATA_SINGBOX_URL || `https://github.com/SagerNet/sing-box/releases/download/v${SINGBOX_VERSION}/${name}`;
    const archive = path.join(BIN_DIR, name);
    console.log(`[kata] downloading sing-box ${SINGBOX_VERSION} (${arch}) ...`);
    await download(url, archive);
    const extractDir = path.join(BIN_DIR, 'extract');
    fs.rmSync(extractDir, { recursive: true, force: true });
    fs.mkdirSync(extractDir, { recursive: true });
    const tar = spawnSync('tar', ['-xzf', archive, '-C', extractDir], { encoding: 'utf8' });
    if (tar.status !== 0) throw new Error(`tar failed: ${tar.stderr || tar.stdout}`);
    let foundBin = '';
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name === 'sing-box') foundBin = full;
      }
    };
    walk(extractDir);
    if (!foundBin) throw new Error('sing-box binary not found in archive');
    fs.copyFileSync(foundBin, BIN_PATH);
    fs.chmodSync(BIN_PATH, 0o755);
    fs.rmSync(extractDir, { recursive: true, force: true });
    try { fs.unlinkSync(archive); } catch {}
    binFound = BIN_PATH;
    binChecked = true;
    console.log(`[kata] sing-box installed at ${BIN_PATH}`);
    return BIN_PATH;
  } catch (err) {
    console.error('[kata] sing-box download failed:', err.message);
    binChecked = false;
    return binaryPath();
  }
}
function activeUsersForInbound(inbound) {
  const gids = new Set(DB.groups.filter((g) => !g.is_disabled && (g.inbound_ids || []).includes(inbound.id)).map((g) => g.id));
  if (!gids.size) return [];
  return DB.users.filter((u) => effectiveStatus(u) === 'active' && (u.group_ids || []).some((id) => gids.has(id)));
}
function buildRuntime() {
  const entries = [];
  const routes = { ws: {}, grpc: null, socks: null, http: null, shadowtls: null, ss: null };
  const crt = path.join(ASSETS_DIR, 'tls.crt');
  const key = path.join(ASSETS_DIR, 'tls.key');
  for (const inb of DB.inbounds) {
    if (inb.is_disabled || inb.node_id) continue;
    const proto = String(inb.protocol).toLowerCase();
    const netw = String((inb.stream_settings && inb.stream_settings.network) || inb.network || 'tcp').toLowerCase();
    const blob = inb.settings || {};
    const stream = inb.stream_settings || {};
    const users = activeUsersForInbound(inb);
    const p = parseInt(inb.port, 10) || 0;
    if (['vless', 'vmess', 'trojan'].includes(proto)) {
      const list = users.map((u) => {
        const c = u.credentials || {};
        if (proto === 'vless') return { name: u.username, uuid: c.uuid, flow: '' };
        if (proto === 'vmess') return { name: u.username, uuid: c.uuid, alterId: 0 };
        return { name: u.username, password: c.password };
      });
      const entry = { type: proto, tag: inb.tag, listen: '127.0.0.1', listen_port: p, users: list };
      if (netw === 'ws') entry.transport = { type: 'ws', path: inboundPath(inb), max_early_data: 2560, early_data_header_name: 'Sec-WebSocket-Protocol' };
      else if (netw === 'httpupgrade') entry.transport = { type: 'httpupgrade', path: inboundPath(inb) };
      else if (netw === 'grpc') entry.transport = { type: 'grpc', service_name: inboundPath(inb) };
      entries.push(entry);
      if (netw === 'ws' || netw === 'httpupgrade') routes.ws[inboundPath(inb)] = p;
      else if (netw === 'grpc') routes.grpc = p;
    } else if (proto === 'shadowsocks') {
      if (!blob.password) { blob.password = crypto.randomBytes(18).toString('base64url'); inb.settings = blob; }
      entries.push({ type: 'shadowsocks', tag: inb.tag, listen: '127.0.0.1', listen_port: p, method: blob.method || 'aes-256-gcm', password: blob.password });
      routes.ss = p;
    } else if (proto === 'hysteria2') {
      if (!blob.obfs_password) { blob.obfs_password = crypto.randomBytes(8).toString('hex'); inb.settings = blob; }
      entries.push({
        type: 'hysteria2', tag: inb.tag, listen: '0.0.0.0', listen_port: PORT,
        users: users.map((u) => ({ name: u.username, password: (u.credentials || {}).password })),
        tls: { enabled: true, server_name: blob.sni || HY2_SNI, alpn: ['h3'], certificate_path: crt, key_path: key },
        obfs: { type: 'salamander', password: blob.obfs_password },
        masquerade: { type: 'proxy', url: 'https://www.gstatic.com', rewrite_host: true },
        ignore_client_bandwidth: false,
      });
    } else if (proto === 'shadowtls') {
      const sni = blob.sni || SHADOWTLS_SNI;
      const detour = `${inb.tag}-vless`;
      entries.push({
        type: 'shadowtls', tag: inb.tag, listen: '127.0.0.1', listen_port: p, version: 3,
        users: users.map((u) => ({ name: u.username, password: (u.credentials || {}).stls_password || (u.credentials || {}).password })),
        handshake: { server: sni, server_port: 443 }, strict_mode: true, detour,
      });
      entries.push({
        type: 'vless', tag: detour, listen: '127.0.0.1', listen_port: 0,
        users: users.map((u) => ({ name: u.username, uuid: (u.credentials || {}).uuid, flow: '' })),
      });
      routes.shadowtls = p;
    } else if (proto === 'socks' || proto === 'http') {
      entries.push({
        type: proto, tag: inb.tag, listen: '127.0.0.1', listen_port: p,
        users: users.map((u) => ({ username: u.username, password: (u.credentials || {}).password })),
      });
      if (proto === 'socks') routes.socks = p; else routes.http = p;
    }
  }
  const config = { log: { level: 'warn', timestamp: true }, inbounds: entries, outbounds: [{ type: 'direct', tag: 'direct' }] };
  return { config, routes };
}
function stopCore() {
  if (coreProc && !coreProc.killed) {
    try { coreProc.kill('SIGTERM'); } catch {}
  }
  coreProc = null;
}
async function applyRuntime() {
  return coreLock(async () => {
    const { config, routes } = buildRuntime();
    ROUTES = routes;
    const bin = await ensureBinary();
    if (!bin) { coreError = 'sing-box binary is not available'; return false; }
    const raw = JSON.stringify(config);
    const version = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
    if (version === coreVersion && coreProc && coreProc.exitCode === null && !coreProc.killed) return false;
    const checkFile = `${SB_CONFIG}.check.json`;
    try {
      fs.writeFileSync(checkFile, JSON.stringify(config));
      const res = spawnSync(bin, ['check', '-c', checkFile], { encoding: 'utf8', timeout: 20000 });
      if (res.status !== 0) { coreError = `sing-box check failed: ${(res.stderr || res.stdout || '').trim().slice(0, 400)}`; console.error('[kata]', coreError); return false; }
    } catch (err) { coreError = `sing-box check failed: ${err.message}`; return false; }
    finally { try { fs.unlinkSync(checkFile); } catch {} }
    try {
      fs.writeFileSync(SB_CONFIG, JSON.stringify(config, null, 2));
      stopCore();
      const out = fs.openSync(SB_LOG, 'a');
      coreProc = spawn(bin, ['run', '-c', SB_CONFIG], { stdio: ['ignore', out, out] });
      fs.closeSync(out);
      coreProc.on('exit', (code) => { if (code) console.error('[kata] sing-box exited with code', code); });
      coreVersion = version;
      coreError = null;
      console.log(`[kata] sing-box started (pid=${coreProc.pid}, inbounds=${config.inbounds.length})`);
      saveDb();
      return true;
    } catch (err) {
      coreError = `cannot start sing-box: ${err.message}`;
      console.error('[kata]', coreError);
      return false;
    }
  });
}
function coreInfo() {
  return {
    engine: 'sing-box', version: SINGBOX_VERSION, installed: !!binaryPath() || !!binFound,
    running: !!(coreProc && coreProc.exitCode === null && !coreProc.killed), error: coreError,
  };
}

/* ------------------------------------------------------------------ endpoints + links */
function b64(value) { return Buffer.from(String(value)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function splitAlpn(v) { return String(v || '').split(',').map((s) => s.trim()).filter(Boolean); }
function resolveAuto(value, fallback) {
  if (value === null || value === undefined || value === '' || value === '@auto' || value === '@node') return fallback;
  return value;
}
function buildEndpoints(user, inbounds, publicHost, publicPort) {
  const creds = user.credentials || {};
  const out = [];
  const defaultAddress = publicHost || setting('server_address', '') || process.env.KATA_SERVER_ADDRESS || '127.0.0.1';
  const portDefault = publicPort || PORT;
  for (const inb of inbounds) {
    if (inb.is_disabled) continue;
    const proto = String(inb.protocol).toLowerCase();
    const blob = inb.settings || {};
    const stream = inb.stream_settings || {};
    let netw = String(stream.network || inb.network || 'tcp').toLowerCase();
    const node = inb.node_id ? DB.nodes.find((n) => n.id === inb.node_id) : null;
    const nodeAddress = node ? node.address : null;
    const baseAddress = nodeAddress || defaultAddress;
    const activeHosts = DB.hosts.filter((h) => h.inbound_id === inb.id && !h.is_disabled)
      .sort((a, b) => (a.priority || 0) - (b.priority || 0) || a.id - b.id);
    const rows = activeHosts.length ? activeHosts : [null];
    if (proto === 'hysteria2') netw = 'udp';
    else if (['shadowtls', 'socks', 'http', 'shadowsocks'].includes(proto)) netw = 'tcp';
    for (const host of rows) {
      let address = host ? resolveAuto(host.address, defaultAddress) : baseAddress;
      if (host && (host.address === '@auto' || host.address === '@node') && nodeAddress) address = nodeAddress;
      const port = parseInt(host && host.port ? host.port : 0, 10) || portDefault;
      let security = host && host.security ? String(host.security).toLowerCase() : String(stream.security || inb.security || 'none').toLowerCase();
      let path = (host && host.path) || null;
      let serviceName = null;
      let hostHeader = host && host.host_header && !['@auto', '@node'].includes(host.host_header) ? host.host_header : null;
      let sni = host && host.sni && !['@auto', '@node'].includes(host.sni) ? host.sni : null;
      if (netw === 'ws') {
        path = path || (stream.wsSettings || {}).path || '/';
        if (!sni) sni = hostHeader || null;
      } else if (netw === 'httpupgrade') {
        path = path || (stream.httpupgradeSettings || {}).path || '/';
      } else if (netw === 'grpc') {
        serviceName = path || (stream.grpcSettings || {}).serviceName || '';
        path = null;
      }
      if (sni === '@auto' || sni === '@node') sni = defaultAddress;
      let uuid = creds.uuid;
      let username = null;
      let password = null;
      let method = null;
      let obfs = null;
      let obfsPassword = null;
      if (proto === 'trojan') password = creds.password;
      else if (proto === 'shadowsocks') { method = String(blob.method || 'aes-256-gcm').toLowerCase(); password = String(blob.password || ''); security = 'none'; uuid = null; }
      else if (proto === 'hysteria2') {
        security = 'tls'; netw = 'udp'; password = creds.password; obfs = 'salamander';
        obfsPassword = String(blob.obfs_password || ''); sni = String(blob.sni || HY2_SNI); uuid = null; path = null; serviceName = null;
      } else if (proto === 'shadowtls') {
        security = 'tls'; netw = 'tcp'; password = String(creds.stls_password || creds.password || '');
        sni = String(blob.sni || SHADOWTLS_SNI); path = null; serviceName = null; obfs = null;
      } else if (proto === 'socks' || proto === 'http') {
        security = 'none'; netw = 'tcp'; username = user.username; password = creds.password; uuid = null; path = null; serviceName = null;
      }
      out.push({
        remark: (host && host.remark) || inb.remark || inb.tag, address, port, protocol: proto, network: netw,
        security, uuid, username, password, method, sni, host: hostHeader, path, service_name: serviceName,
        alpn: host && host.alpn ? host.alpn : null, fingerprint: host && host.fingerprint ? host.fingerprint : null,
        obfs, obfs_password: obfsPassword,
      });
    }
  }
  return out;
}
function buildLink(ep) {
  const q = (v) => encodeURIComponent(v == null ? '' : String(v));
  const addr = (() => { const a = String(ep.address || ''); return a.includes(':') && !a.startsWith('[') ? `[${a}]` : a; })();
  const base = `${addr}:${ep.port}`;
  if (ep.protocol === 'vless') {
    const params = { type: ep.network, security: ep.security, encryption: 'none' };
    if (ep.security === 'tls' || ep.security === 'reality') {
      if (ep.sni) params.sni = ep.sni;
      if (ep.fingerprint) params.fp = ep.fingerprint;
      if (ep.alpn) params.alpn = ep.alpn;
    }
    if (ep.network === 'ws' || ep.network === 'httpupgrade' || ep.network === 'xhttp') {
      params.path = ep.path || '/';
      if (ep.host) params.host = ep.host;
      if (ep.network === 'xhttp') params.mode = 'auto';
    } else if (ep.network === 'grpc') {
      params.serviceName = ep.service_name || ep.path || '';
      if (ep.host) params.mode = 'multi';
    }
    return `vless://${ep.uuid}@${base}?${new URLSearchParams(params).toString()}#${q(ep.remark)}`;
  }
  if (ep.protocol === 'vmess') {
    const payload = {
      v: '2', ps: ep.remark, add: ep.address, port: String(ep.port), id: ep.uuid, aid: '0', scy: 'auto',
      net: ep.network, type: 'none', host: ep.host || '', path: ep.path || ep.service_name || '',
      tls: ep.security === 'tls' || ep.security === 'reality' ? 'tls' : '', sni: ep.sni || ep.host || '',
      alpn: ep.alpn || '', fp: ep.fingerprint || '',
    };
    return 'vmess://' + Buffer.from(JSON.stringify(payload)).toString('base64');
  }
  if (ep.protocol === 'trojan') {
    const params = { type: ep.network, security: ep.security };
    if (ep.sni) params.sni = ep.sni;
    if (ep.fingerprint) params.fp = ep.fingerprint;
    if (ep.network === 'ws' || ep.network === 'httpupgrade') { params.path = ep.path || '/'; if (ep.host) params.host = ep.host; }
    else if (ep.network === 'grpc') params.serviceName = ep.service_name || '';
    return `trojan://${q(ep.password)}@${base}?${new URLSearchParams(params).toString()}#${q(ep.remark)}`;
  }
  if (ep.protocol === 'shadowsocks') {
    return `ss://${Buffer.from(`${ep.method || 'aes-256-gcm'}:${ep.password}`).toString('base64url')}@${base}#${q(ep.remark)}`;
  }
  if (ep.protocol === 'hysteria2') {
    const params = new URLSearchParams();
    if (ep.sni) params.set('sni', ep.sni);
    params.set('insecure', '1');
    if (ep.obfs) params.set('obfs', ep.obfs);
    if (ep.obfs_password) params.set('obfs-password', ep.obfs_password);
    return `hysteria2://${q(ep.password)}@${base}?${params.toString()}#${q(ep.remark)}`;
  }
  if (ep.protocol === 'shadowtls') {
    const params = new URLSearchParams({ sni: ep.sni || 'www.microsoft.com', version: '3' });
    return `shadowtls://${q(ep.password)}@${base}?${params.toString()}#${q(ep.remark)}`;
  }
  if (ep.protocol === 'socks') {
    return `socks://${Buffer.from(`${ep.username || ''}:${ep.password || ''}`).toString('base64url')}@${base}#${q(ep.remark)}`;
  }
  if (ep.protocol === 'http') {
    return `http://${q(ep.username)}:${q(ep.password)}@${base}#${q(ep.remark)}`;
  }
  return null;
}
function clashProxy(ep) {
  const tls = ep.security === 'tls' || ep.security === 'reality';
  const p = { name: ep.remark, server: ep.address, port: ep.port, udp: true };
  if (ep.protocol === 'vless') { p.type = 'vless'; p.uuid = ep.uuid; p.tls = tls; if (tls) p.servername = ep.sni || ep.host || ep.address; if (ep.fingerprint) p['client-fingerprint'] = ep.fingerprint; }
  else if (ep.protocol === 'vmess') { p.type = 'vmess'; p.uuid = ep.uuid; p.alterId = 0; p.cipher = 'auto'; p.tls = tls; if (tls) p.servername = ep.sni || ep.host || ep.address; }
  else if (ep.protocol === 'trojan') { p.type = 'trojan'; p.password = ep.password; p.sni = ep.sni || ep.address; if (ep.fingerprint) p['client-fingerprint'] = ep.fingerprint; }
  else if (ep.protocol === 'shadowsocks') { p.type = 'ss'; p.cipher = ep.method || 'aes-256-gcm'; p.password = ep.password; }
  else if (ep.protocol === 'hysteria2') {
    p.type = 'hysteria2'; p.password = ep.password; p.sni = ep.sni || 'www.google.com'; p['skip-cert-verify'] = true;
    if (ep.obfs) { p.obfs = ep.obfs; p['obfs-password'] = ep.obfs_password || ''; }
    return p;
  } else if (ep.protocol === 'socks') { p.type = 'socks5'; p.username = ep.username; p.password = ep.password; }
  else if (ep.protocol === 'http') { p.type = 'http'; p.username = ep.username; p.password = ep.password; }
  else return null;
  if (ep.network === 'ws') { p.network = 'ws'; p['ws-opts'] = { path: ep.path || '/', headers: ep.host ? { Host: ep.host } : undefined }; }
  else if (ep.network === 'grpc') { p.network = 'grpc'; p['grpc-opts'] = { 'grpc-service-name': ep.service_name || '' }; }
  else if (ep.network === 'httpupgrade') { p.network = 'ws'; p['ws-opts'] = { path: ep.path || '/', 'v2ray-http-upgrade': true, headers: ep.host ? { Host: ep.host } : undefined }; }
  else p.network = 'tcp';
  return p;
}
function renderClash(eps) {
  const proxies = eps.map(clashProxy).filter(Boolean);
  const names = proxies.map((p) => p.name);
  const lines = ['mixed-port: 7890', 'allow-lan: false', 'mode: rule', 'log-level: info', 'proxies:'];
  for (const p of proxies) lines.push(`  - ${JSON.stringify(p)}`);
  lines.push('proxy-groups:', '  - name: KATA', '    type: select', '    proxies:');
  for (const n of names.concat(['DIRECT'])) lines.push(`      - ${JSON.stringify(n)}`);
  lines.push('rules:', '  - MATCH,KATA');
  return lines.join('\n') + '\n';
}
function singboxOutbound(ep, tag) {
  const o = { tag, server: ep.address, server_port: ep.port };
  const tls = ep.security === 'tls' || ep.security === 'reality';
  if (ep.protocol === 'vless') o.type = 'vless', o.uuid = ep.uuid;
  else if (ep.protocol === 'vmess') { o.type = 'vmess'; o.uuid = ep.uuid; o.security = 'auto'; o.alter_id = 0; }
  else if (ep.protocol === 'trojan') { o.type = 'trojan'; o.password = ep.password; }
  else if (ep.protocol === 'shadowsocks') { o.type = 'shadowsocks'; o.method = ep.method || 'aes-256-gcm'; o.password = ep.password; }
  else if (ep.protocol === 'hysteria2') { o.type = 'hysteria2'; o.password = ep.password; o.obfs = { type: ep.obfs || 'salamander', password: ep.obfs_password || '' }; }
  else if (ep.protocol === 'socks') { o.type = 'socks'; o.username = ep.username; o.password = ep.password; }
  else if (ep.protocol === 'http') { o.type = 'http'; o.username = ep.username; o.password = ep.password; }
  else return null;
  if (tls || ep.protocol === 'hysteria2') {
    o.tls = { enabled: true, server_name: ep.sni || ep.address, insecure: ep.protocol === 'hysteria2' };
    if (ep.fingerprint) o.tls.utls = { enabled: true, fingerprint: ep.fingerprint };
  }
  if (ep.network === 'ws') o.transport = { type: 'ws', path: ep.path || '/', headers: ep.host ? { Host: ep.host } : undefined };
  else if (ep.network === 'grpc') o.transport = { type: 'grpc', service_name: ep.service_name || '' };
  else if (ep.network === 'httpupgrade') o.transport = { type: 'httpupgrade', path: ep.path || '/' };
  return o;
}
function renderSingbox(eps) {
  const outbounds = [];
  const tags = [];
  eps.forEach((ep, i) => {
    const tag = `${ep.remark} [${i + 1}]`;
    const o = singboxOutbound(ep, tag);
    if (o) { outbounds.push(o); tags.push(tag); }
  });
  outbounds.push({ type: 'selector', tag: 'KATA', outbounds: tags.concat(['direct']), default: tags[0] || 'direct' });
  outbounds.push({ type: 'direct', tag: 'direct' });
  return JSON.stringify({ outbounds, route: { final: 'KATA' } }, null, 2);
}

/* ------------------------------------------------------------------ HTTP helpers */
function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
  res.end(body);
}
function sendError(res, status, detail) { sendJson(res, status, { detail }); }
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 2 * 1024 * 1024) { reject(new Error('Body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { resolve({}); }
    });
    req.on('error', reject);
  });
}
function authAdmin(req) {
  const header = req.headers.authorization || '';
  const raw = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : (req.headers['x-api-key'] || '').trim();
  if (!raw) return null;
  if (raw.startsWith('kata_')) {
    const parts = raw.split('_', 3);
    if (parts.length !== 3) return null;
    const key = DB.api_keys.find((k) => k.prefix === parts[1]);
    if (!key || !key.enabled || key.key_hash !== hashApiKey(raw)) return null;
    if (key.expires_at && new Date(key.expires_at).getTime() <= Date.now()) return null;
    key.last_used_at = nowIso(); saveDb();
    const admin = adminById(key.admin_id);
    if (!admin || admin.status !== 'active') return null;
    return { admin, scopes: key.scopes || [] };
  }
  const payload = verifyToken(raw);
  if (!payload) return null;
  const admin = adminById(parseInt(payload.sub, 10));
  if (!admin || admin.status !== 'active' || (admin.token_version || 0) !== (payload.tv || 0)) return null;
  return { admin, scopes: [] };
}
function requireAdmin(req, res, roles) {
  const ctx = authAdmin(req);
  if (!ctx) { sendError(res, 401, 'Not authenticated'); return null; }
  if (roles && !roles.includes(ctx.admin.role)) { sendError(res, 403, 'Owner role required'); return null; }
  return ctx.admin;
}

/* ------------------------------------------------------------------ API */
const VALID_ROLES = ['owner', 'admin', 'reseller'];
const PROTOCOLS = ['vless', 'vmess', 'trojan', 'shadowsocks', 'hysteria2', 'shadowtls', 'socks', 'http'];
const NETWORKS = ['tcp', 'raw', 'udp', 'ws', 'grpc', 'xhttp', 'httpupgrade', 'h2', 'http'];
const SECURITIES = ['none', 'tls', 'reality'];

function systemStats() {
  const byStatus = {};
  DB.users.forEach((u) => { const st = effectiveStatus(u); byStatus[st] = (byStatus[st] || 0) + 1; });
  const used = DB.users.reduce((sum, u) => sum + (u.used_traffic || 0), 0);
  const top = [...DB.users].sort((a, b) => (b.used_traffic || 0) - (a.used_traffic || 0)).slice(0, 5)
    .map((u) => ({ username: u.username, used_traffic: u.used_traffic || 0 }));
  return {
    users_total: DB.users.length, users_by_status: byStatus, used_traffic: used,
    nodes_total: DB.nodes.length, nodes_connected: DB.nodes.filter((n) => n.status === 'connected').length,
    groups: DB.groups.length, inbounds: DB.inbounds.length, top_users: top,
  };
}
function processRssMb() {
  try {
    const line = fs.readFileSync('/proc/self/status', 'utf8').split('\n').find((l) => l.startsWith('VmRSS:'));
    if (line) return Math.round(parseInt(line.split(/\s+/)[1], 10) / 1024 * 10) / 10;
  } catch {}
  return Math.round(process.memoryUsage().rss / 1048576 * 10) / 10;
}
function dirSizeMb(dir) {
  let total = 0; let seen = 0;
  const stack = [dir];
  while (stack.length && seen < 20000) {
    const cur = stack.pop();
    let entries;
    try { entries = fs.readdirSync(cur, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      seen += 1;
      if (seen >= 20000) break;
      const full = path.join(cur, e.name);
      try {
        if (e.isDirectory()) { if (!['.git', 'node_modules', '.reference'].includes(e.name)) stack.push(full); }
        else if (e.isFile()) total += fs.statSync(full).size;
      } catch {}
    }
  }
  return Math.round(total / 1048576 * 10) / 10;
}
function runtimeSnapshot(publicUrl) {
  const renewAt = new Date(setting('renew_at', new Date(Date.now() + RENEW_DAYS * 86400000).toISOString()));
  const remaining = Math.max(0, Math.floor((renewAt.getTime() - Date.now()) / 1000));
  const totalWindow = RENEW_DAYS * 86400;
  const rss = processRssMb();
  const diskUsed = dirSizeMb(process.cwd());
  const diskData = dirSizeMb(DATA_DIR);
  let diskFree = 0;
  try { diskFree = Math.round((os.freemem() / 1048576) * 10) / 10; } catch {}
  const panelHost = String(setting('panel_host', '') || '');
  const panelPort = parseInt(setting('panel_port', PORT), 10) || PORT;
  const panelScheme = String(setting('panel_scheme', 'http') || 'http');
  const url = publicUrl || (panelHost ? `${panelScheme}://${panelHost}${panelPort === 80 || panelPort === 443 ? '' : ':' + panelPort}` : '');
  return {
    edition: EDITION, version: VERSION, core: coreInfo(),
    plan: PLAN,
    usage: {
      rss_mb: rss, rss_percent: Math.round(Math.min(100, rss / PLAN.ram_mb * 100) * 10) / 10,
      disk_used_mb: diskUsed, disk_data_mb: diskData, disk_percent: Math.round(Math.min(100, diskUsed / PLAN.disk_mb * 100) * 10) / 10,
      disk_free_mb: diskFree, uptime_seconds: Math.floor((Date.now() - STARTED_AT) / 1000),
    },
    renewal: {
      renew_at: renewAt.toISOString(), remaining_seconds: remaining,
      percent: remaining ? Math.round(Math.min(100, (1 - remaining / totalWindow) * 100) * 10) / 10 : 100,
      overdue: remaining <= 0, warning: remaining <= 86400,
    },
    network: {
      panel_url: url, panel_host: panelHost || '', panel_port: panelPort, listen_host: HOST,
      listen_port: PORT, proxy_address: setting('server_address', '') || settingsPublicHost() || '127.0.0.1',
    },
    notes: [
      'KataBump free plan: 308 MB RAM, 716 MB disk, 25% CPU, renew every 4 days.',
      'A local sing-box core runs inside the container and serves configs on the public port.',
      'Protocols: VLESS WS/HTTPUpgrade/gRPC, VMess WS, Trojan WS, Hysteria2, ShadowTLS+VLESS, Shadowsocks, SOCKS5, HTTP proxy.',
    ],
  };
}
function settingsPublicHost() { return String(setting('panel_host', '') || ''); }
function publicBase(req) {
  const host = req.headers.host || `127.0.0.1:${PORT}`;
  const scheme = req.headers['x-forwarded-proto'] || 'http';
  return `${String(scheme).split(',')[0].trim()}://${host}`;
}
function publicHostPort(req) {
  const hostHeader = String(req.headers.host || '');
  let host = hostHeader; let port = PORT;
  if (hostHeader.startsWith('[')) {
    const idx = hostHeader.indexOf(']');
    host = hostHeader.slice(1, idx);
    if (hostHeader[idx + 1] === ':') port = parseInt(hostHeader.slice(idx + 2), 10) || port;
  } else if (hostHeader.split(':').length === 2) {
    const [h, p] = hostHeader.split(':');
    host = h; port = parseInt(p, 10) || port;
  }
  return { host, port };
}
function subscriptionPayload(user, fmt, req) {
  const base = publicBase(req);
  const { host, port } = publicHostPort(req);
  const active = effectiveStatus(user) === 'active';
  let inbounds = [];
  if (active) {
    const gids = new Set((user.group_ids || []).filter((id) => { const g = groupById(id); return g && !g.is_disabled; }));
    const inboundIds = new Set();
    DB.groups.forEach((g) => { if (gids.has(g.id) && !g.is_disabled) (g.inbound_ids || []).forEach((id) => inboundIds.add(id)); });
    inbounds = DB.inbounds.filter((i) => !i.is_disabled && inboundIds.has(i.id));
  }
  const eps = active ? buildEndpoints(user, inbounds, host, port) : [];
  let body = '';
  if (fmt === 'clash') body = renderClash(eps);
  else if (fmt === 'sing-box') body = renderSingbox(eps);
  else if (fmt === 'xray') body = JSON.stringify({ outbounds: eps.map((ep, i) => singboxOutbound(ep, `${ep.remark} [${i + 1}]`)).filter(Boolean).concat([{ tag: 'direct', protocol: 'freedom', settings: {} }]) }, null, 2);
  else body = Buffer.from(eps.map(buildLink).filter(Boolean).join('\n')).toString('base64');
  const admin = adminById(user.admin_id);
  const title = (admin && admin.sub_title) || await0(setting('sub_title', 'KATA Subscription'));
  const total = user.data_limit || 0;
  const expire = user.expire_at ? Math.floor(new Date(user.expire_at).getTime() / 1000) : 0;
  const headers = {
    'Profile-Title': 'base64:' + encodeURIComponent(String(title)),
    'Profile-Update-Interval': String(setting('sub_update_interval_hours', 12)),
    'Subscription-Userinfo': `upload=0; download=${user.used_traffic || 0}; total=${total}; expire=${expire}`,
    'Content-Type': { clash: 'text/yaml; charset=utf-8', 'sing-box': 'application/json; charset=utf-8', xray: 'application/json; charset=utf-8' }[fmt] || 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
  };
  const support = (admin && admin.support_url) || setting('support_url', '');
  if (support) headers['Support-Url'] = support;
  return { body, headers };
}
function await0(v) { return v; }

/* ------------------------------------------------------------------ subscriptions */
function findUserByToken(token) { return DB.users.find((u) => u.sub_token === token); }
function handleSubscription(req, res, url) {
  const m = url.pathname.match(/^\/sub\/([^/]+)(?:\/([^/]+))?$/);
  if (!m) return false;
  const user = findUserByToken(decodeURIComponent(m[1]));
  if (!user) { sendError(res, 404, 'Subscription not found'); return true; }
  if (m[2] === 'info') { const v = userView(user); delete v.credentials; sendJson(res, 200, v); return true; }
  let fmt = 'links';
  const explicit = (m[2] || url.searchParams.get('format') || '').toLowerCase();
  if (['clash', 'clash-meta', 'mihomo'].includes(explicit)) fmt = 'clash';
  else if (['sing-box', 'singbox', 'sing_box'].includes(explicit)) fmt = 'sing-box';
  else if (['xray', 'xray-json'].includes(explicit)) fmt = 'xray';
  else {
    const ua = String(req.headers['user-agent'] || '').toLowerCase();
    if (ua.includes('clash') || ua.includes('mihomo')) fmt = 'clash';
    else if (ua.includes('sing-box') || ua.includes('singbox')) fmt = 'sing-box';
  }
  const { body, headers } = subscriptionPayload(user, fmt, req);
  res.writeHead(200, Object.assign({ 'Content-Length': Buffer.byteLength(body) }, headers));
  res.end(body);
  return true;
}

/* ------------------------------------------------------------------ request router */
async function handleApi(req, res, url) {
  const method = req.method.toUpperCase();
  const p = url.pathname;
  const parts = p.split('/').filter(Boolean);
  if (p === '/api/setup/status' && method === 'GET') {
    return sendJson(res, 200, { initialized: DB.admins.length > 0, login_hint: '', auto_login: false });
  }
  if (p === '/api/setup' && method === 'POST') {
    if (DB.admins.length) return sendError(res, 409, 'Already initialized');
    const body = await readBody(req);
    const username = String(body.username || '').trim();
    if (username.length < 3) return sendError(res, 400, 'Username too short');
    if (String(body.password || '').length < 6) return sendError(res, 400, 'Password too short');
    const owner = { id: nextId('admins'), username, password_hash: hashPassword(body.password), role: 'owner', status: 'active', token_version: 0, created_at: nowIso(), used_traffic: 0 };
    DB.admins.push(owner); saveDbNow();
    return sendJson(res, 200, { ok: true, access_token: signToken(owner) });
  }
  if (p === '/api/auth/login' && method === 'POST') {
    const body = await readBody(req);
    const admin = DB.admins.find((a) => a.username === String(body.username || '').trim());
    if (!admin || !verifyPassword(body.password, admin.password_hash)) return sendError(res, 401, 'Wrong username or password');
    if (admin.status !== 'active') return sendError(res, 403, 'Admin is disabled');
    admin.last_login_at = nowIso(); saveDb();
    return sendJson(res, 200, { access_token: signToken(admin), admin: adminView(admin) });
  }
  if (p === '/api/auth/me' && method === 'GET') {
    const admin = requireAdmin(req, res); if (!admin) return;
    return sendJson(res, 200, adminView(admin));
  }
  if (p === '/api/auth/logout' && method === 'POST') {
    const admin = requireAdmin(req, res); if (!admin) return;
    admin.token_version = (admin.token_version || 0) + 1; saveDb();
    return sendJson(res, 200, { ok: true });
  }
  if (p === '/api/auth/password' && method === 'POST') {
    const admin = requireAdmin(req, res); if (!admin) return;
    const body = await readBody(req);
    if (!verifyPassword(body.old_password, admin.password_hash)) return sendError(res, 400, 'Old password is wrong');
    if (String(body.new_password || '').length < 6) return sendError(res, 400, 'New password too short');
    admin.password_hash = hashPassword(body.new_password);
    admin.token_version = (admin.token_version || 0) + 1;
    saveDb();
    return sendJson(res, 200, { ok: true, access_token: signToken(admin) });
  }
  if (p === '/health' || p === '/healthz') {
    return sendJson(res, 200, p === '/healthz' ? { status: 'ok' } : { status: 'ok', version: VERSION, edition: EDITION, local_core: true, scanner: false });
  }

  // Protected routes below
  if (!p.startsWith('/api/')) return false;
  const isRead = method === 'GET';
  const admin = requireAdmin(req, res);
  if (!admin) return true;
  const staff = admin.role === 'owner' || admin.role === 'admin';

  if (p === '/api/system/stats' && method === 'GET') return sendJson(res, 200, systemStats());
  if (p === '/api/runtime' && method === 'GET') return sendJson(res, 200, runtimeSnapshot(publicBase(req)));
  if (p === '/api/runtime/renew' && method === 'POST') {
    if (admin.role !== 'owner') return sendError(res, 403, 'Owner role required');
    DB.settings.renew_at = new Date(Date.now() + RENEW_DAYS * 86400000).toISOString(); saveDb();
    return sendJson(res, 200, runtimeSnapshot(publicBase(req)));
  }
  if (p === '/api/core/config' && method === 'GET') {
    if (!staff) return sendError(res, 403, 'Staff role required');
    const { config } = buildRuntime();
    return sendJson(res, 200, { version: crypto.createHash('sha256').update(JSON.stringify(config)).digest('hex').slice(0, 16), node_id: null, note: 'Local sing-box snapshot.', config });
  }
  if (p === '/api/core/refresh' && method === 'POST') {
    if (!staff) return sendError(res, 403, 'Staff role required');
    const changed = await applyRuntime();
    return sendJson(res, 200, { ok: true, changed });
  }

  // settings
  if (p === '/api/settings' && method === 'GET') {
    return sendJson(res, 200, {
      server_address: setting('server_address', ''), sub_title: setting('sub_title', 'KATA Subscription'),
      support_url: setting('support_url', ''), sub_update_interval_hours: parseInt(setting('sub_update_interval_hours', 12), 10) || 12,
      multi_location: !!DB.multi_location,
    });
  }
  if (p === '/api/settings' && method === 'PATCH') {
    if (admin.role !== 'owner') return sendError(res, 403, 'Owner role required');
    const body = await readBody(req);
    for (const key of ['server_address', 'sub_title', 'support_url']) if (body[key] !== undefined) DB.settings[key] = body[key] === null ? '' : String(body[key]);
    if (body.sub_update_interval_hours !== undefined) DB.settings.sub_update_interval_hours = Math.max(1, parseInt(body.sub_update_interval_hours, 10) || 12);
    saveDb();
    return sendJson(res, 200, { ok: true });
  }

  // users
  if (p === '/api/users' && method === 'GET') {
    let rows = [...DB.users].sort((a, b) => b.id - a.id);
    if (admin.role === 'reseller') rows = rows.filter((u) => u.admin_id === admin.id);
    const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
    if (q) rows = rows.filter((u) => u.username.toLowerCase().includes(q));
    const groupId = parseInt(url.searchParams.get('group_id') || '', 10);
    if (groupId) rows = rows.filter((u) => (u.group_ids || []).includes(groupId));
    const st = url.searchParams.get('status');
    if (st) rows = rows.filter((u) => effectiveStatus(u) === st);
    const total = rows.length;
    const limit = Math.min(1000, Math.max(1, parseInt(url.searchParams.get('limit') || '200', 10) || 200));
    const offset = Math.max(0, parseInt(url.searchParams.get('offset') || '0', 10) || 0);
    rows = rows.slice(offset, offset + limit);
    return sendJson(res, 200, { total, items: rows.map(userView) });
  }
  if (p === '/api/users' && method === 'POST') {
    const body = await readBody(req);
    const username = String(body.username || '').trim();
    if (!username || /\s/.test(username)) return sendError(res, 400, 'Username must not contain spaces');
    if (DB.users.some((u) => u.username === username)) return sendError(res, 409, 'Username already exists');
    const creds = newCredentials();
    if (body.credentials && typeof body.credentials === 'object') {
      for (const k of Object.keys(creds)) if (body.credentials[k]) creds[k] = String(body.credentials[k]);
    }
    let status = ['active', 'disabled', 'on_hold'].includes(body.status) ? body.status : 'active';
    const expireAt = parseDate(body.expire_at);
    if (body.on_hold_expire_duration && status === 'active' && !expireAt) status = 'on_hold';
    const groupIds = Array.isArray(body.group_ids) ? body.group_ids.map(Number).filter((id) => groupById(id)) : [];
    if (!groupIds.length && DB.groups[0]) groupIds.push(DB.groups[0].id);
    const user = {
      id: nextId('users'), username, credentials: creds, status, data_limit: body.data_limit != null && body.data_limit !== '' ? Number(body.data_limit) : null,
      used_traffic: 0, reset_strategy: ['no_reset', 'daily', 'weekly', 'monthly'].includes(body.reset_strategy) ? body.reset_strategy : 'no_reset',
      expire_at: expireAt, on_hold_expire_duration: body.on_hold_expire_duration || null, on_hold_started_at: null,
      auto_delete_in_days: body.auto_delete_in_days != null ? Number(body.auto_delete_in_days) : null,
      hwid_limit: body.hwid_limit != null ? Number(body.hwid_limit) : null, note: body.note || null,
      sub_token: crypto.randomBytes(24).toString('base64url'), group_ids: groupIds, admin_id: admin.id,
      online_at: null, last_status_change: null, last_reset_at: null, created_at: nowIso(),
    };
    DB.users.push(user); saveDb();
    await applyRuntime();
    return sendJson(res, 200, userView(user));
  }
  const userMatch = p.match(/^\/api\/users\/(\d+)(?:\/(reset-traffic|revoke-sub))?$/);
  if (userMatch) {
    const user = DB.users.find((u) => u.id === parseInt(userMatch[1], 10));
    if (!user) return sendError(res, 404, 'User not found'), true;
    if (admin.role === 'reseller' && user.admin_id !== admin.id) return sendError(res, 403, 'Not allowed to manage this user'), true;
    if (userMatch[2] === 'reset-traffic' && method === 'POST') {
      user.used_traffic = 0; user.last_reset_at = nowIso();
      if (user.status === 'limited') { user.status = 'active'; user.last_status_change = nowIso(); }
      saveDb(); await applyRuntime();
      return sendJson(res, 200, userView(user));
    }
    if (userMatch[2] === 'revoke-sub' && method === 'POST') {
      user.sub_token = crypto.randomBytes(24).toString('base64url'); saveDb();
      return sendJson(res, 200, userView(user));
    }
    if (method === 'GET' && !userMatch[2]) return sendJson(res, 200, userView(user));
    if (method === 'PATCH' && !userMatch[2]) {
      const body = await readBody(req);
      if (body.reset_strategy && ['no_reset', 'daily', 'weekly', 'monthly'].includes(body.reset_strategy)) user.reset_strategy = body.reset_strategy;
      if (Object.prototype.hasOwnProperty.call(body, 'data_limit')) user.data_limit = body.data_limit != null && body.data_limit !== '' ? Number(body.data_limit) : null;
      if (Object.prototype.hasOwnProperty.call(body, 'expire_at')) user.expire_at = parseDate(body.expire_at);
      for (const key of ['on_hold_expire_duration', 'auto_delete_in_days', 'hwid_limit']) if (Object.prototype.hasOwnProperty.call(body, key)) user[key] = body[key] != null && body[key] !== '' ? Number(body[key]) : null;
      if (Object.prototype.hasOwnProperty.call(body, 'note')) user.note = body.note || null;
      if (body.credentials && typeof body.credentials === 'object') {
        const creds = Object.assign({}, user.credentials || newCredentials());
        for (const k of ['uuid', 'password', 'ss_password', 'stls_password']) if (body.credentials[k]) creds[k] = String(body.credentials[k]);
        user.credentials = creds;
      }
      if (Array.isArray(body.group_ids)) user.group_ids = body.group_ids.map(Number).filter((id) => groupById(id));
      if (['active', 'disabled', 'on_hold'].includes(body.status)) { user.status = body.status; user.last_status_change = nowIso(); }
      if (!['disabled', 'on_hold'].includes(user.status)) { user.status = effectiveStatus(user); user.last_status_change = nowIso(); }
      saveDb(); await applyRuntime();
      return sendJson(res, 200, userView(user));
    }
    if (method === 'DELETE' && !userMatch[2]) {
      DB.users = DB.users.filter((u) => u.id !== user.id); saveDb(); await applyRuntime();
      return sendJson(res, 200, { ok: true });
    }
  }

  // groups
  if (p === '/api/groups' && method === 'GET') return sendJson(res, 200, DB.groups.map(groupView));
  if (p === '/api/groups' && method === 'POST') {
    if (!staff) return sendError(res, 403, 'Staff role required');
    const body = await readBody(req);
    const name = String(body.name || '').trim();
    if (!name) return sendError(res, 400, 'Name required');
    if (DB.groups.some((g) => g.name === name)) return sendError(res, 409, 'Group name already exists');
    const group = { id: nextId('groups'), name, description: body.description || null, is_disabled: !!body.is_disabled,
      inbound_ids: (body.inbound_ids || []).map(Number).filter((id) => DB.inbounds.some((i) => i.id === id)), created_at: nowIso() };
    DB.groups.push(group); saveDb(); await applyRuntime();
    return sendJson(res, 200, groupView(group));
  }
  const groupMatch = p.match(/^\/api\/groups\/(\d+)$/);
  if (groupMatch) {
    const group = groupById(parseInt(groupMatch[1], 10));
    if (!group) return sendError(res, 404, 'Group not found');
    if (method === 'PATCH') {
      if (!staff) return sendError(res, 403, 'Staff role required');
      const body = await readBody(req);
      if (body.name) group.name = String(body.name).trim();
      if (Object.prototype.hasOwnProperty.call(body, 'description')) group.description = body.description || null;
      if (Object.prototype.hasOwnProperty.call(body, 'is_disabled')) group.is_disabled = !!body.is_disabled;
      if (Array.isArray(body.inbound_ids)) group.inbound_ids = body.inbound_ids.map(Number).filter((id) => DB.inbounds.some((i) => i.id === id));
      saveDb(); await applyRuntime();
      return sendJson(res, 200, groupView(group));
    }
    if (method === 'DELETE') {
      if (!staff) return sendError(res, 403, 'Staff role required');
      DB.groups = DB.groups.filter((g) => g.id !== group.id);
      DB.inbounds.forEach((i) => { i.group_ids = (i.group_ids || []).filter((id) => id !== group.id); });
      DB.users.forEach((u) => { u.group_ids = (u.group_ids || []).filter((id) => id !== group.id); });
      saveDb(); await applyRuntime();
      return sendJson(res, 200, { ok: true });
    }
  }

  // inbounds
  if (p === '/api/inbounds' && method === 'GET') return sendJson(res, 200, DB.inbounds.map(inboundView));
  if (p === '/api/inbounds' && method === 'POST') {
    if (!staff) return sendError(res, 403, 'Staff role required');
    const body = await readBody(req);
    const tag = String(body.tag || '').trim();
    const protocol = String(body.protocol || '').toLowerCase();
    const network = String(body.network || '').toLowerCase();
    const security = String(body.security || '').toLowerCase();
    if (!tag) return sendError(res, 400, 'Tag required');
    if (!PROTOCOLS.includes(protocol)) return sendError(res, 400, `Protocol must be one of ${PROTOCOLS.join(', ')}`);
    if (!NETWORKS.includes(network)) return sendError(res, 400, 'Unsupported network');
    if (!SECURITIES.includes(security)) return sendError(res, 400, 'Unsupported security');
    if (DB.inbounds.some((i) => i.tag === tag)) return sendError(res, 409, 'Inbound tag already exists');
    const stream = Object.assign({ network, security }, body.stream_settings || {});
    const blob = Object.assign({}, body.settings || {});
    if (protocol === 'shadowsocks') { blob.method = blob.method || 'aes-256-gcm'; blob.password = blob.password || crypto.randomBytes(18).toString('base64url'); }
    if (protocol === 'hysteria2') { blob.sni = blob.sni || HY2_SNI; blob.obfs_password = blob.obfs_password || crypto.randomBytes(8).toString('hex'); }
    if (protocol === 'shadowtls') blob.sni = blob.sni || SHADOWTLS_SNI;
    const inbound = {
      id: nextId('inbounds'), tag, protocol, listen: body.listen || '127.0.0.1', port: parseInt(body.port, 10) || 10001,
      network, security, node_id: body.node_id || null, remark: body.remark || null, settings: blob, stream_settings: stream,
      sniffing: body.sniffing || { enabled: true, destOverride: ['http', 'tls', 'quic'] }, is_disabled: !!body.is_disabled,
      group_ids: (body.group_ids || []).map(Number).filter((id) => groupById(id)), created_at: nowIso(),
    };
    DB.inbounds.push(inbound); saveDb(false); await applyRuntime();
    return sendJson(res, 200, inboundView(inbound));
  }
  const inbMatch = p.match(/^\/api\/inbounds\/(\d+)$/);
  if (inbMatch) {
    const inbound = DB.inbounds.find((i) => i.id === parseInt(inbMatch[1], 10));
    if (!inbound) return sendError(res, 404, 'Inbound not found');
    if (method === 'PATCH') {
      if (!staff) return sendError(res, 403, 'Staff role required');
      const body = await readBody(req);
      if (body.protocol) { if (!PROTOCOLS.includes(String(body.protocol).toLowerCase())) return sendError(res, 400, 'Unsupported protocol'); inbound.protocol = String(body.protocol).toLowerCase(); }
      if (body.network) { if (!NETWORKS.includes(String(body.network).toLowerCase())) return sendError(res, 400, 'Unsupported network'); inbound.network = String(body.network).toLowerCase(); inbound.stream_settings = Object.assign({}, inbound.stream_settings || {}, { network: inbound.network }); }
      if (body.security) { if (!SECURITIES.includes(String(body.security).toLowerCase())) return sendError(res, 400, 'Unsupported security'); inbound.security = String(body.security).toLowerCase(); inbound.stream_settings = Object.assign({}, inbound.stream_settings || {}, { security: inbound.security }); }
      for (const key of ['tag', 'listen', 'remark', 'settings', 'stream_settings', 'sniffing', 'node_id']) if (Object.prototype.hasOwnProperty.call(body, key)) inbound[key] = body[key];
      if (body.port !== undefined) inbound.port = parseInt(body.port, 10) || inbound.port;
      if (body.is_disabled !== undefined) inbound.is_disabled = !!body.is_disabled;
      if (Array.isArray(body.group_ids)) inbound.group_ids = body.group_ids.map(Number).filter((id) => groupById(id));
      saveDb(); await applyRuntime();
      return sendJson(res, 200, inboundView(inbound));
    }
    if (method === 'DELETE') {
      if (!staff) return sendError(res, 403, 'Staff role required');
      DB.inbounds = DB.inbounds.filter((i) => i.id !== inbound.id);
      DB.hosts = DB.hosts.filter((h) => h.inbound_id !== inbound.id);
      DB.groups.forEach((g) => { g.inbound_ids = (g.inbound_ids || []).filter((id) => id !== inbound.id); });
      saveDb(); await applyRuntime();
      return sendJson(res, 200, { ok: true });
    }
  }

  // hosts
  if (p === '/api/hosts' && method === 'GET') {
    const inboundId = parseInt(url.searchParams.get('inbound_id') || '', 10);
    const rows = DB.hosts.filter((h) => !inboundId || h.inbound_id === inboundId).sort((a, b) => a.inbound_id - b.inbound_id || (a.priority || 0) - (b.priority || 0) || a.id - b.id);
    return sendJson(res, 200, rows.map(hostView));
  }
  if (p === '/api/hosts' && method === 'POST') {
    if (!staff) return sendError(res, 403, 'Staff role required');
    const body = await readBody(req);
    if (!DB.inbounds.some((i) => i.id === Number(body.inbound_id))) return sendError(res, 400, 'Inbound not found');
    const host = {
      id: nextId('hosts'), inbound_id: Number(body.inbound_id), remark: body.remark || '', address: body.address || '@auto',
      port: body.port ? Number(body.port) : 0, sni: body.sni || null, host_header: body.host_header || null, path: body.path || null,
      security: body.security || null, alpn: body.alpn || null, fingerprint: body.fingerprint || null, location: body.location || null,
      is_disabled: !!body.is_disabled, priority: Number(body.priority) || 0, auto_key: null, created_at: nowIso(),
    };
    DB.hosts.push(host); saveDb();
    return sendJson(res, 200, hostView(host));
  }
  const hostMatch = p.match(/^\/api\/hosts\/(\d+)$/);
  if (hostMatch) {
    const host = DB.hosts.find((h) => h.id === parseInt(hostMatch[1], 10));
    if (!host) return sendError(res, 404, 'Host not found');
    if (method === 'PATCH') {
      if (!staff) return sendError(res, 403, 'Staff role required');
      const body = await readBody(req);
      if (body.location !== undefined && body.location !== host.location) host.auto_key = null;
      for (const key of ['remark', 'address', 'sni', 'host_header', 'path', 'security', 'alpn', 'fingerprint', 'location']) if (Object.prototype.hasOwnProperty.call(body, key)) host[key] = body[key];
      if (body.port !== undefined) host.port = body.port ? Number(body.port) : 0;
      if (body.priority !== undefined) host.priority = Number(body.priority) || 0;
      if (body.is_disabled !== undefined) host.is_disabled = !!body.is_disabled;
      saveDb();
      return sendJson(res, 200, hostView(host));
    }
    if (method === 'DELETE') {
      if (!staff) return sendError(res, 403, 'Staff role required');
      DB.hosts = DB.hosts.filter((h) => h.id !== host.id); saveDb();
      return sendJson(res, 200, { ok: true });
    }
  }

  // locations
  function locationsState() {
    const locations = DB.locations || defaultLocations();
    const enabled = DB.multi_location ? locations.filter((l) => l.enabled !== false) : [];
    const per = DEFAULT_INBOUNDS.length;
    return {
      multi_location: !!DB.multi_location, locations, ports: [PORT], per_location: per, base_configs: per,
      total_configs: per + per * enabled.length,
      stored_location_hosts: DB.hosts.filter((h) => h.auto_key && h.auto_key.startsWith('loc:')).length,
      catalog: COUNTRIES,
    };
  }
  if (p === '/api/locations' && method === 'GET') return sendJson(res, 200, locationsState());
  if (p === '/api/locations' && method === 'PUT') {
    if (!staff) return sendError(res, 403, 'Staff role required');
    const body = await readBody(req);
    if (body.multi_location !== undefined) DB.multi_location = !!body.multi_location;
    if (Array.isArray(body.locations)) {
      const seen = new Set();
      DB.locations = body.locations.filter((l) => l && /^[a-z0-9][a-z0-9_-]{1,15}$/.test(String(l.code || '').toLowerCase()))
        .filter((l) => { const c = String(l.code).toLowerCase(); if (seen.has(c)) return false; seen.add(c); return true; })
        .slice(0, 128).map((l) => ({
          code: String(l.code).toLowerCase(), name: String(l.name || l.code).slice(0, 40), flag: String(l.flag || '').slice(0, 8),
          address: String(l.address || '').trim().toLowerCase(), sni: String(l.sni || '').trim().toLowerCase(), enabled: l.enabled !== false,
        }));
    }
    syncLocationHosts(); saveDb();
    return sendJson(res, 200, locationsState());
  }

  // nodes
  if (p === '/api/nodes' && method === 'GET') return sendJson(res, 200, DB.nodes.map((n) => nodeView(n, admin.role === 'owner')));
  if (p === '/api/nodes' && method === 'POST') {
    if (!staff) return sendError(res, 403, 'Staff role required');
    const body = await readBody(req);
    const name = String(body.name || '').trim();
    if (!name) return sendError(res, 400, 'Name required');
    if (DB.nodes.some((n) => n.name === name)) return sendError(res, 409, 'Node name already exists');
    const node = { id: nextId('nodes'), name, address: String(body.address || '').trim(), port: body.port ? Number(body.port) : null,
      status: 'connecting', message: null, version: null, secret: crypto.randomBytes(24).toString('base64url'), usage_up: 0, usage_down: 0, last_seen_at: null, created_at: nowIso() };
    DB.nodes.push(node); saveDb();
    return sendJson(res, 200, nodeView(node, true));
  }
  const nodeMatch = p.match(/^\/api\/nodes\/(\d+)(?:\/edge)?$/);
  if (nodeMatch) {
    const node = DB.nodes.find((n) => n.id === parseInt(nodeMatch[1], 10));
    if (!node) return sendError(res, 404, 'Node not found');
    if (p.endsWith('/edge') && method === 'GET') {
      if (!staff) return sendError(res, 403, 'Staff role required');
      const rows = DB.inbounds.filter((i) => i.node_id === node.id && !i.is_disabled);
      const lines = [`# KATA Panel — nginx edge config for node: ${node.name} (${node.address})`, 'server {', '    listen 443 ssl http2;', '    server_name YOUR_NODE_DOMAIN;', '    ssl_certificate     /etc/letsencrypt/live/YOUR_NODE_DOMAIN/fullchain.pem;', '    ssl_certificate_key /etc/letsencrypt/live/YOUR_NODE_DOMAIN/privkey.pem;'];
      for (const inb of rows) {
        const netw = String((inb.stream_settings || {}).network || inb.network || '').toLowerCase();
        if (!['ws', 'httpupgrade', 'xhttp'].includes(netw)) continue;
        const loc = inboundPath(inb) || '/';
        lines.push(`    # ${inb.tag} -> 127.0.0.1:${inb.port}`, `    location ^~ ${loc} {`, `        proxy_pass http://127.0.0.1:${inb.port};`, '        proxy_http_version 1.1;', '        proxy_set_header Upgrade $http_upgrade;', '        proxy_set_header Connection "upgrade";', '        proxy_buffering off;', '    }');
      }
      lines.push('    location / {', '        return 404;', '    }', '}');
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(lines.join('\n') + '\n');
      return true;
    }
    if (method === 'PATCH') {
      if (!staff) return sendError(res, 403, 'Staff role required');
      const body = await readBody(req);
      if (body.name) node.name = String(body.name).trim();
      if (body.address) node.address = String(body.address).trim();
      if (body.port !== undefined) node.port = body.port ? Number(body.port) : null;
      if (body.status) { if (!['connecting', 'disabled', 'error'].includes(body.status)) return sendError(res, 400, 'Allowed statuses: connecting, disabled, error'); node.status = body.status; }
      saveDb();
      return sendJson(res, 200, nodeView(node, admin.role === 'owner'));
    }
    if (method === 'DELETE') {
      if (!staff) return sendError(res, 403, 'Staff role required');
      DB.nodes = DB.nodes.filter((n) => n.id !== node.id);
      DB.inbounds.forEach((i) => { if (i.node_id === node.id) i.node_id = null; });
      saveDb(); await applyRuntime();
      return sendJson(res, 200, { ok: true });
    }
  }

  // admins
  if (p === '/api/admins' && method === 'GET') {
    if (!staff) return sendError(res, 403, 'Staff role required');
    return sendJson(res, 200, DB.admins.map(adminView));
  }
  if (p === '/api/admins' && method === 'POST') {
    if (admin.role !== 'owner') return sendError(res, 403, 'Owner role required');
    const body = await readBody(req);
    const username = String(body.username || '').trim();
    if (username.length < 3) return sendError(res, 400, 'Username too short');
    if (String(body.password || '').length < 6) return sendError(res, 400, 'Password too short');
    if (!VALID_ROLES.includes(body.role || 'admin')) return sendError(res, 400, 'Invalid role');
    if (DB.admins.some((a) => a.username === username)) return sendError(res, 409, 'Username already exists');
    const item = {
      id: nextId('admins'), username, password_hash: hashPassword(body.password), role: body.role || 'admin',
      status: body.status === 'disabled' ? 'disabled' : 'active',
      data_limit: body.data_limit != null ? Number(body.data_limit) : null, used_traffic: 0,
      expires_at: parseDate(body.expires_at), sub_title: body.sub_title || null, sub_domain: body.sub_domain || null,
      support_url: body.support_url || null, custom_variables: body.custom_variables || null, token_version: 0,
      created_at: nowIso(), last_login_at: null,
    };
    DB.admins.push(item); saveDb();
    return sendJson(res, 200, adminView(item));
  }
  const adminMatch = p.match(/^\/api\/admins\/(\d+)$/);
  if (adminMatch) {
    if (admin.role !== 'owner') return sendError(res, 403, 'Owner role required');
    const item = adminById(parseInt(adminMatch[1], 10));
    if (!item) return sendError(res, 404, 'Admin not found');
    if (method === 'PATCH') {
      const body = await readBody(req);
      if (body.password) { item.password_hash = hashPassword(body.password); item.token_version = (item.token_version || 0) + 1; }
      if (body.role && VALID_ROLES.includes(body.role)) item.role = body.role;
      if (body.status && ['active', 'disabled'].includes(body.status)) item.status = body.status;
      if (body.data_limit !== undefined) item.data_limit = body.data_limit != null ? Number(body.data_limit) : null;
      if (body.expires_at !== undefined) item.expires_at = parseDate(body.expires_at);
      for (const key of ['sub_title', 'sub_domain', 'support_url']) if (Object.prototype.hasOwnProperty.call(body, key)) item[key] = body[key] || null;
      saveDb();
      return sendJson(res, 200, adminView(item));
    }
    if (method === 'DELETE') {
      if (item.id === admin.id) return sendError(res, 400, 'Cannot delete yourself');
      DB.admins = DB.admins.filter((a) => a.id !== item.id); saveDb();
      return sendJson(res, 200, { ok: true });
    }
  }

  // api keys
  if (p === '/api/api-keys' && method === 'GET') {
    if (!staff) return sendError(res, 403, 'Staff role required');
    return sendJson(res, 200, DB.api_keys.filter((k) => k.admin_id === admin.id || admin.role === 'owner').map((k) => ({
      id: k.id, name: k.name, prefix: k.prefix, scopes: k.scopes || [], enabled: !!k.enabled, expires_at: k.expires_at || null,
      last_used_at: k.last_used_at || null, created_at: k.created_at,
    })));
  }
  if (p === '/api/api-keys' && method === 'POST') {
    const body = await readBody(req);
    const prefix = crypto.randomBytes(4).toString('hex');
    const raw = `kata_${prefix}_${crypto.randomBytes(24).toString('base64url')}`;
    const key = { id: nextId('api_keys'), admin_id: admin.id, name: String(body.name || 'key').slice(0, 64), prefix, key_hash: hashApiKey(raw),
      scopes: Array.isArray(body.scopes) && body.scopes.length ? body.scopes : ['*'], enabled: true, expires_at: parseDate(body.expires_at),
      last_used_at: null, created_at: nowIso() };
    DB.api_keys.push(key); saveDb();
    return sendJson(res, 200, { id: key.id, name: key.name, prefix, scopes: key.scopes, api_key: raw });
  }
  const keyMatch = p.match(/^\/api\/api-keys\/(\d+)$/);
  if (keyMatch && method === 'DELETE') {
    const key = DB.api_keys.find((k) => k.id === parseInt(keyMatch[1], 10));
    if (!key) return sendError(res, 404, 'API key not found');
    if (admin.role !== 'owner' && key.admin_id !== admin.id) return sendError(res, 403, 'Not allowed');
    DB.api_keys = DB.api_keys.filter((k) => k.id !== key.id); saveDb();
    return sendJson(res, 200, { ok: true });
  }
  return sendError(res, 404, 'Not found');
}

/* ------------------------------------------------------------------ static */
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.jpg': 'image/jpeg' };
function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.join(WEB_DIR, path.normalize(rel).replace(/^([.][.][/\\])+/, ''));
  if (!file.startsWith(WEB_DIR) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return false;
  const data = fs.readFileSync(file);
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Content-Length': data.length, 'Cache-Control': 'no-cache' });
  res.end(data);
  return true;
}
async function handleHttp(req, res) {
  try {
    const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
    const hostHeader = String(req.headers.host || '');
    const hostName = hostHeader.replace(/:\d+$/, '').toLowerCase();
    if (hostName && hostName !== '127.0.0.1' && hostName !== 'localhost' && hostName !== '0.0.0.0') {
      const port = parseInt((hostHeader.match(/:(\d+)$/) || [])[1] || String(PORT), 10) || PORT;
      if (setting('panel_host', '') !== hostName || parseInt(setting('panel_port', PORT), 10) !== port) {
        DB.settings.panel_host = hostName; DB.settings.panel_port = port; DB.settings.panel_scheme = 'http'; saveDb();
      }
    }
    if (url.pathname.startsWith('/sub/') && handleSubscription(req, res, url)) return;
    if (url.pathname.startsWith('/api/') || url.pathname === '/health' || url.pathname === '/healthz') {
      const handled = await handleApi(req, res, url);
      if (handled === false && !res.headersSent) sendError(res, 404, 'Not found');
      return;
    }
    if (serveStatic(req, res, url)) return;
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  } catch (err) {
    console.error('[kata] request error:', err);
    if (!res.headersSent) sendError(res, 500, 'Internal server error');
    else try { res.end(); } catch {}
  }
}

/* ------------------------------------------------------------------ mux */
function isHttpVerb(buf) {
  const s = buf.toString('latin1', 0, Math.min(buf.length, 8));
  return /^(GET|POST|PUT|HEAD|OPTIONS|DELETE|PATCH|TRACE|CONNECT) /.test(s);
}
function choosePort(chunk, internalPort) {
  if (chunk.length >= 24 && chunk.toString('latin1', 0, 18) === 'PRI * HTTP/2.0\r\n\r\n') return ROUTES.grpc;
  if (chunk.length >= 3 && chunk[0] === 0x16 && chunk[1] === 0x03) return ROUTES.shadowtls;
  if (chunk.length >= 1 && chunk[0] === 0x05) return ROUTES.socks;
  if (isHttpVerb(chunk)) {
    const line = chunk.toString('latin1').split('\r\n')[0];
    const sp = line.split(' ');
    const method = (sp[0] || '').toUpperCase();
    const target = sp[1] || '/';
    if (method === 'CONNECT' || /^https?:\/\//.test(target)) return ROUTES.http;
    const pathOnly = target.split('?')[0];
    const matches = Object.keys(ROUTES.ws || {}).filter((k) => k && pathOnly.startsWith(k));
    if (matches.length) {
      matches.sort((a, b) => b.length - a.length);
      return ROUTES.ws[matches[0]];
    }
    return internalPort;
  }
  return ROUTES.ss;
}
function startMux(internalPort) {
  const H2_PREFACE = 'PRI * HTTP/2.0\r\n\r\n';
  const server = net.createServer((socket) => {
    socket.on('error', () => {});
    let chunk = Buffer.alloc(0);
    const route = () => {
      const port = choosePort(chunk, internalPort);
      if (!port) {
        try { socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); } catch {}
        socket.destroy();
        return;
      }
      const upstream = net.connect(port, '127.0.0.1', () => {
        upstream.write(chunk);
        socket.pipe(upstream);
        upstream.pipe(socket);
        socket.resume();
      });
      upstream.on('error', () => { try { socket.destroy(); } catch {} });
      socket.on('close', () => { try { upstream.destroy(); } catch {} });
      upstream.on('close', () => { try { socket.destroy(); } catch {} });
    };
    const onData = (data) => {
      chunk = chunk.length ? Buffer.concat([chunk, data]) : data;
      const text = chunk.toString('latin1', 0, Math.min(chunk.length, 24));
      // Wait for the whole HTTP header block (or the full HTTP/2 preface) so
      // the path can be routed even when the client splits the first packet.
      if (isHttpVerb(chunk) && chunk.indexOf('\r\n\r\n') < 0 && chunk.length < 16384) return;
      if (chunk.length < 24 && H2_PREFACE.startsWith(text)) return;
      socket.removeListener('data', onData);
      socket.pause();
      route();
    };
    socket.on('data', onData);
  });
  server.on('error', (err) => {
    console.error(`[kata] cannot listen on ${HOST}:${PORT} (${err.message})`);
    process.exit(1);
  });
  server.listen(PORT, HOST, () => console.log(`[kata] TCP mux listening on ${HOST}:${PORT} (panel on 127.0.0.1:${internalPort})`));
  return server;
}

/* ------------------------------------------------------------------ boot */
let coreWarming = false;
async function warmCore() {
  if (coreWarming) return;
  coreWarming = true;
  try {
    await ensureBinary();
    await applyRuntime();
  } catch (err) {
    console.error('[kata] core warm-up failed:', err.message);
  } finally {
    coreWarming = false;
  }
}
function coreRunning() {
  return !!(coreProc && coreProc.exitCode === null && !coreProc.killed);
}

async function main() {
  console.log(`[kata] boot: node=${process.version}, data=${DATA_DIR}, port=${PORT} (from ${DETECTED.from})`);
  bootstrap();
  const httpServer = http.createServer((req, res) => { handleHttp(req, res); });
  httpServer.on('error', (err) => { console.error('[kata] panel http error:', err.message); process.exit(1); });
  httpServer.listen(0, '127.0.0.1', () => {
    const internalPort = httpServer.address().port;
    console.log(`[kata] KATA Panel ${VERSION} (${EDITION}) listening on ${HOST}:${PORT} — data=${DATA_DIR}`);
    startMux(internalPort);
    // Start the local sing-box core in the background so the panel opens right away.
    warmCore();
  });
  setInterval(() => {
    // Keep users' expiry/limit status and the local core in sync.
    let statusChanged = false;
    for (const user of DB.users) {
      if (user.status === 'disabled') continue;
      const computed = effectiveStatus(user);
      if (computed !== user.status) { user.status = computed; user.last_status_change = nowIso(); statusChanged = true; }
    }
    if (statusChanged) { saveDb(); applyRuntime().catch(() => {}); }
    if (!coreRunning() && !coreWarming) warmCore();
  }, 30000).unref();
  const shutdown = () => { try { stopCore(); } catch {} saveDbNow(); process.exit(0); };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
process.on('uncaughtException', (err) => { console.error('[kata] uncaught:', err && err.stack ? err.stack : err); });
process.on('unhandledRejection', (err) => { console.error('[kata] unhandled:', err && err.stack ? err.stack : err); });
main().catch((err) => { console.error('[kata] fatal:', err && err.stack ? err.stack : err); process.exit(1); });
