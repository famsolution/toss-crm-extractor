// ═══════════════════════════════════════════════════════════════════
// 🔐 PC 금고 — 보험사 비번·고객정보를 이 PC 의 크롬 확장 저장소(chrome.storage.local)에
//   PIN 으로 암호화해 저장한다. (비번은 사용자가 켜면 popup/credsync.js 가 PIN 암호화 상태로만 웹 워크스페이스에 올림)
//
//   · 암호화: PBKDF2-SHA256(PIN, salt, 310,000회) → AES-GCM 256. 항목마다 새 IV.
//   · 잠금 해제한 키는 chrome.storage.session(메모리, 디스크 X)에 보관 → PIN 을 넣은 때부터 6시간 동안은
//     다시 묻지 않는다(쓰는 동안에도 늘어나지 않음 — 6시간마다 새로 입력). 브라우저를 닫으면 사라진다.
//   · PIN 을 잊으면 복구 불가 — '초기화' 로 금고를 비우고 새로 시작해야 한다.
//
//   저장 키 (chrome.storage.local)
//     vault_meta      { v, salt, iter, check:{iv,ct} }   ← PIN 확인용 (평문 'ok' 를 암호화)
//     vault_<이름>     { iv, ct }                         ← JSON 배열을 암호화한 것
// ═══════════════════════════════════════════════════════════════════

const VAULT_META_KEY = 'vault_meta';
const VAULT_SESSION_KEY = 'vault_session';
// 🔄 백그라운드 동기화용 키 — 화면이 6시간 뒤 잠기거나 직접 잠가도 브라우저를 닫기 전까지는 백그라운드(background.js)만
//   이 키로 웹·네이버와 동기화를 계속한다 (chrome.storage.session = 메모리, 디스크 X, 브라우저 닫으면 사라짐).
//   화면에서 금고를 보려면 여전히 PIN 이 필요하다. PIN 변경·초기화 때 지운다.
const VAULT_BG_KEY = 'vault_bgkey';
const VAULT_ITER = 310000;
const VAULT_IDLE_MS = 6 * 60 * 60 * 1000;   // PIN 유효 시간: 입력한 때부터 6시간 (연장 없음)

let _vaultKey = null;        // CryptoKey (잠금 해제 상태일 때만)
const _vaultUnlockWaiters = [];

const _vb64 = {
  enc(buf) { const b = new Uint8Array(buf); let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s); },
  dec(str) { const s = atob(str); const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; }
};

function _vStoreGet(area, keys) {
  return new Promise(r => { try { chrome.storage[area].get(keys, v => r(v || {})); } catch (e) { r({}); } });
}
function _vStoreSet(area, obj) {
  return new Promise((r, j) => { try { chrome.storage[area].set(obj, () => { const e = chrome.runtime && chrome.runtime.lastError; e ? j(new Error(e.message)) : r(); }); } catch (e) { j(e); } });
}
function _vStoreRemove(area, keys) {
  return new Promise(r => { try { chrome.storage[area].remove(keys, () => r()); } catch (e) { r(); } });
}

async function _vDeriveKey(pin, salt, iter) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}
async function _vEncrypt(key, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text));
  return { iv: _vb64.enc(iv), ct: _vb64.enc(ct) };
}
async function _vDecrypt(key, box) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: _vb64.dec(box.iv) }, key, _vb64.dec(box.ct));
  return new TextDecoder().decode(pt);
}

async function vaultIsSetUp() {
  const st = await _vStoreGet('local', [VAULT_META_KEY]);
  return !!(st[VAULT_META_KEY] && st[VAULT_META_KEY].salt);
}
function vaultIsUnlocked() { return !!_vaultKey; }

// fresh: PIN 을 방금 입력함 → 6시간 새로 시작. 그 외(저장 등)는 처음 정한 만료 시각을 그대로 둔다.
let _vaultExp = 0;
async function _vRememberSession(fresh) {
  try {
    const key = _vaultKey;
    if (!key) return;
    const raw = await crypto.subtle.exportKey('raw', key);
    if (_vaultKey !== key) return;   // 그 사이 잠겼으면 세션 키를 되살리지 않는다
    if (fresh || !_vaultExp) _vaultExp = Date.now() + VAULT_IDLE_MS;
    await _vStoreSet('session', { [VAULT_SESSION_KEY]: { k: _vb64.enc(raw), exp: _vaultExp }, [VAULT_BG_KEY]: { k: _vb64.enc(raw) } });
  } catch (e) { /* session 저장소가 없으면 팝업을 열 때마다 PIN 을 묻는다 */ }
}

// 백그라운드 전용: 화면이 잠겼어도 이번 브라우저 세션에 PIN 을 한 번 넣었으면 그 키로 동기화
async function _vRestoreBg() {
  try {
    const s = (await _vStoreGet('session', [VAULT_BG_KEY]))[VAULT_BG_KEY];
    if (!s || !s.k) return false;
    _vaultKey = await crypto.subtle.importKey('raw', _vb64.dec(s.k), { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
    const m = (await _vStoreGet('local', [VAULT_META_KEY]))[VAULT_META_KEY];   // PIN 이 바뀌었으면 옛 키는 버림
    if (!m || (await _vDecrypt(_vaultKey, m.check).catch(() => '')) !== 'ok') { _vaultKey = null; await _vStoreRemove('session', [VAULT_BG_KEY]); return false; }
    _vaultExp = 0;   // 백그라운드에서는 시간 잠금을 쓰지 않음
    return true;
  } catch (e) { _vaultKey = null; return false; }
}
// 6시간 안에 잠금 해제했던 키가 남아 있으면 그대로 쓴다
async function _vRestoreSession() {
  try {
    const st = await _vStoreGet('session', [VAULT_SESSION_KEY]);
    const s = st[VAULT_SESSION_KEY];
    if (!s || !s.k || !(s.exp > Date.now())) return false;
    _vaultKey = await crypto.subtle.importKey('raw', _vb64.dec(s.k), { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
    _vaultExp = s.exp;           // 처음 PIN 넣은 때 기준 만료 시각 유지 (연장 안 함)
    return true;
  } catch (e) { _vaultKey = null; return false; }
}

async function vaultSetup(pin) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await _vDeriveKey(pin, salt, VAULT_ITER);
  const check = await _vEncrypt(key, 'ok');
  await _vStoreSet('local', { [VAULT_META_KEY]: { v: 1, salt: _vb64.enc(salt), iter: VAULT_ITER, check, at: Date.now() } });
  _vaultKey = key;
  await _vRememberSession(true);
  _vNotifyUnlocked();
}

async function vaultUnlock(pin) {
  const st = await _vStoreGet('local', [VAULT_META_KEY]);
  const m = st[VAULT_META_KEY];
  if (!m) throw new Error('금고가 아직 만들어지지 않았습니다.');
  const key = await _vDeriveKey(pin, _vb64.dec(m.salt), m.iter || VAULT_ITER);
  try { if (await _vDecrypt(key, m.check) !== 'ok') return false; } catch (e) { return false; }
  _vaultKey = key;
  await _vRememberSession(true);
  _vNotifyUnlocked();
  return true;
}

async function vaultLock() {
  _vaultKey = null; _vaultExp = 0;
  await _vStoreRemove('session', [VAULT_SESSION_KEY]);
}

// 저장된 배열 읽기/쓰기 — 잠겨 있으면 오류
async function vaultGet(name) {
  if (!_vaultKey) throw new Error('잠겨 있습니다');
  const k = 'vault_' + name;
  const st = await _vStoreGet('local', [k]);
  if (!st[k]) return [];
  const arr = JSON.parse(await _vDecrypt(_vaultKey, st[k]));
  return Array.isArray(arr) ? arr : [];
}
async function vaultPut(name, arr, opt) {
  if (!_vaultKey) throw new Error('잠겨 있습니다');
  arr = arr || [];
  if (!(opt && opt.raw)) await _vStamp(name, arr);
  await _vStoreSet('local', { ['vault_' + name]: await _vEncrypt(_vaultKey, JSON.stringify(arr)) });
  await _vRememberSession();
  if (!(opt && opt.raw)) { try { document.dispatchEvent(new CustomEvent('vault-changed', { detail: { name } })); } catch (e) {} }
}

// ── 📁 폴더 동기화용 표시 — 항목마다 고친 시각(_u), 지운 항목은 지운 시각(vault_tomb) ──
//   여러 PC 가 같은 폴더 파일을 고쳐도 항목 단위로 '나중에 고친 쪽' 을 고를 수 있게 한다.
const VAULT_TOMB_KEY = 'vault_tomb';
const VAULT_ID_FIELD = { creds: 'doc_id', customers: 'id' };
function vaultRecId(name, r) { return r && r[VAULT_ID_FIELD[name] || 'id']; }
async function _vStamp(name, arr) {
  const idf = VAULT_ID_FIELD[name] || 'id';
  let prev = [];
  try { prev = await vaultGet(name); } catch (e) {}
  const pm = new Map(prev.map(r => [r[idf], r]));
  const strip = r => { const c = Object.assign({}, r); delete c._u; return JSON.stringify(c); };
  const now = Date.now();
  const seen = new Set();
  arr.forEach(r => {
    if (!r[idf]) r[idf] = 'r' + now.toString(36) + Math.random().toString(36).slice(2, 8);
    seen.add(r[idf]);
    const o = pm.get(r[idf]);
    if (!o || strip(o) !== strip(r) || !r._u) r._u = (o && strip(o) === strip(r) && o._u) ? o._u : now;
  });
  const gone = prev.filter(r => r[idf] && !seen.has(r[idf]));
  if (gone.length) {
    const st = await _vStoreGet('local', [VAULT_TOMB_KEY]);
    const t = st[VAULT_TOMB_KEY] || {};
    t[name] = t[name] || {};
    gone.forEach(r => { t[name][r[idf]] = now; });
    await _vStoreSet('local', { [VAULT_TOMB_KEY]: t });
  }
}
// 지금 열린 금고 키를 다른 금고 정보(폴더 파일의 PIN 설정)로 바꾼다 — 폴더 파일과 같은 PIN 을 쓰게
async function vaultAdoptMeta(meta, key) {
  await _vStoreSet('local', { [VAULT_META_KEY]: meta });
  _vaultKey = key;
  await _vRememberSession(true);
}
async function vaultKeyForMeta(meta, pin) {
  const key = await _vDeriveKey(pin, _vb64.dec(meta.salt), meta.iter || VAULT_ITER);
  try { if (await _vDecrypt(key, meta.check) !== 'ok') return null; } catch (e) { return null; }
  return key;
}
async function vaultMeta() { return (await _vStoreGet('local', [VAULT_META_KEY]))[VAULT_META_KEY] || null; }
function vaultCurrentKey() { return _vaultKey; }
async function vaultEncryptWith(key, text) { return _vEncrypt(key, text); }
async function vaultDecryptWith(key, box) { return _vDecrypt(key, box); }

// PIN 변경 — 모든 항목을 새 키로 다시 암호화
async function vaultChangePin(oldPin, newPin, names) {
  if (!(await vaultUnlock(oldPin))) return false;
  let inboxPriv = null, inboxPub = null;
  _vInboxHold = true;
  try { const st = await _vStoreGet('local', [VAULT_INBOX_PRIV, VAULT_INBOX_PUB]); if (st[VAULT_INBOX_PRIV]) { inboxPriv = await _vDecrypt(_vaultKey, st[VAULT_INBOX_PRIV]); inboxPub = st[VAULT_INBOX_PUB]; } } catch (e) {}
  const data = {};
  for (const n of names) data[n] = await vaultGet(n);
  await vaultSetup(newPin);
  for (const n of names) await vaultPut(n, data[n], { raw: true });   // 고친 시각(_u)은 그대로
  try { if (inboxPriv && inboxPub) await _vStoreSet('local', { [VAULT_INBOX_PUB]: inboxPub, [VAULT_INBOX_PRIV]: await _vEncrypt(_vaultKey, inboxPriv) }); }   // 받은편지함 열쇠도 새 PIN 으로
  finally { _vInboxHold = false; }
  await _vInboxEnsureKeys();
  try { document.dispatchEvent(new CustomEvent('vault-changed', { detail: { name: '*pin' } })); } catch (e) {}
  return true;
}

// ── 🔓 사이트 카드 '처음 10초' 미리보기용 비번 사본 (PIN 없이 열림) ──
//   금고가 잠겨 있어도 보험사 사이트에 처음 들어갔을 때 10초 동안 ID/비번을 보여주기 위해,
//   보험사 비번만(고객정보 X) 이 PC 전용 기기 키로 따로 암호화해 둔다. 기기 키도 같은 저장소에
//   있으므로 사실상 이 PC 를 쓰는 사람은 PIN 없이 볼 수 있다 — 🔑 비번 탭 설정으로 끌 수 있고,
//   끄면 사본과 기기 키를 지운다.
const CARD_CACHE_KEY = 'card_cache', CARD_DEVKEY_KEY = 'card_dev_key', CARD_PREVIEW_KEY = 'credPreviewNoPin';
async function vaultCardPreviewEnabled() {
  const st = await _vStoreGet('local', [CARD_PREVIEW_KEY]);
  return st[CARD_PREVIEW_KEY] !== false;
}
async function vaultWriteCardCache(creds) {
  if (!(await vaultCardPreviewEnabled())) { await _vStoreRemove('local', [CARD_CACHE_KEY, CARD_DEVKEY_KEY]); return; }
  const st = await _vStoreGet('local', [CARD_DEVKEY_KEY]);
  let raw = st[CARD_DEVKEY_KEY];
  if (!raw) { raw = _vb64.enc(crypto.getRandomValues(new Uint8Array(32))); await _vStoreSet('local', { [CARD_DEVKEY_KEY]: raw }); }
  const key = await crypto.subtle.importKey('raw', _vb64.dec(raw), { name: 'AES-GCM' }, false, ['encrypt']);
  const items = (creds || []).map(c => ({ doc_id: c.doc_id || '', 보험사: c['보험사'] || '', ID: c['ID'] || '', 비밀번호: c['비밀번호'] || '', 생년월일: c['생년월일'] || '', 년월일: c['년월일'] || '', 비고: c['비고'] || '' }));
  await _vStoreSet('local', { [CARD_CACHE_KEY]: await _vEncrypt(key, JSON.stringify(items)) });
}
async function vaultSetCardPreview(on) {
  await _vStoreSet('local', { [CARD_PREVIEW_KEY]: !!on });
  if (!on) await _vStoreRemove('local', [CARD_CACHE_KEY, CARD_DEVKEY_KEY]);
  else if (_vaultKey) { try { await vaultWriteCardCache(await vaultGet('creds')); } catch (e) {} }
}

async function vaultReset(names) {
  await _vStoreRemove('local', [VAULT_META_KEY, CARD_CACHE_KEY, CARD_DEVKEY_KEY].concat(names.map(n => 'vault_' + n)));
  await vaultLock();
  await _vStoreRemove('session', [VAULT_BG_KEY]);
}

// ── 📥 잠긴 상태에서도 저장 — '받은편지함' (공개키 암호화) ──
//   금고가 잠겨 있으면 PIN 키가 없어 금고에 바로 쓸 수 없다. 그래서 금고를 열 때 만들어 둔
//   '넣기 전용 열쇠'(ECDH 공개키)로 새 항목을 암호화해 vault_inbox 에 넣어 둔다.
//   꺼내는 열쇠(개인키)는 PIN 키로 암호화돼 있어서, 다음에 PIN 을 넣어야만 열어서 금고에 합친다.
//   → 잠겨 있어도 저장은 되고, 저장된 내용은 여전히 PIN 없이는 못 본다.
const VAULT_INBOX_KEY = 'vault_inbox', VAULT_INBOX_PUB = 'vault_inbox_pub', VAULT_INBOX_PRIV = 'vault_inbox_priv';
const _vEC = { name: 'ECDH', namedCurve: 'P-256' };
let _vInboxHold = false;   // PIN 바꾸는 동안에는 열쇠를 새로 만들지 않음(옛 열쇠를 새 PIN 으로 옮김)
async function _vInboxEnsureKeys() {
  if (!_vaultKey || _vInboxHold) return false;
  const st = await _vStoreGet('local', [VAULT_INBOX_PUB, VAULT_INBOX_PRIV]);
  if (st[VAULT_INBOX_PUB] && st[VAULT_INBOX_PRIV]) {
    try { await _vDecrypt(_vaultKey, st[VAULT_INBOX_PRIV]); return true; } catch (e) {}   // 다른 PIN 으로 바뀌었으면 새로 만듦
  }
  const kp = await crypto.subtle.generateKey(_vEC, true, ['deriveKey']);
  const pub = await crypto.subtle.exportKey('jwk', kp.publicKey);
  const priv = await crypto.subtle.exportKey('jwk', kp.privateKey);
  await _vStoreSet('local', { [VAULT_INBOX_PUB]: pub, [VAULT_INBOX_PRIV]: await _vEncrypt(_vaultKey, JSON.stringify(priv)) });
  return true;
}
async function vaultInboxReady() { const st = await _vStoreGet('local', [VAULT_INBOX_PUB]); return !!st[VAULT_INBOX_PUB]; }
// 잠긴 상태에서 넣기. kind: 'customer-import' 등. 성공하면 true
async function vaultInboxAdd(kind, data) {
  const st = await _vStoreGet('local', [VAULT_INBOX_PUB, VAULT_INBOX_KEY]);
  if (!st[VAULT_INBOX_PUB]) return false;
  const pub = await crypto.subtle.importKey('jwk', st[VAULT_INBOX_PUB], _vEC, false, []);
  const eph = await crypto.subtle.generateKey(_vEC, true, ['deriveKey']);
  const k = await crypto.subtle.deriveKey({ name: 'ECDH', public: pub }, eph.privateKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const box = await _vEncrypt(k, JSON.stringify({ kind, data, at: Date.now() }));
  const list = Array.isArray(st[VAULT_INBOX_KEY]) ? st[VAULT_INBOX_KEY] : [];
  list.push({ epk: await crypto.subtle.exportKey('jwk', eph.publicKey), box });
  await _vStoreSet('local', { [VAULT_INBOX_KEY]: list });
  return true;
}
async function vaultInboxCount() { const st = await _vStoreGet('local', [VAULT_INBOX_KEY]); return (st[VAULT_INBOX_KEY] || []).length; }
// 열린 상태에서 꺼내기 — 꺼낸 항목 배열(오래된 것부터). 꺼내면 받은편지함은 비운다.
async function vaultInboxTake() {
  if (!_vaultKey) return [];
  const st = await _vStoreGet('local', [VAULT_INBOX_KEY, VAULT_INBOX_PRIV]);
  const list = Array.isArray(st[VAULT_INBOX_KEY]) ? st[VAULT_INBOX_KEY] : [];
  if (!list.length || !st[VAULT_INBOX_PRIV]) return [];
  let priv;
  try { priv = await crypto.subtle.importKey('jwk', JSON.parse(await _vDecrypt(_vaultKey, st[VAULT_INBOX_PRIV])), _vEC, false, ['deriveKey']); }
  catch (e) { return []; }
  const out = [], keep = [];
  for (const it of list) {
    try {
      const epk = await crypto.subtle.importKey('jwk', it.epk, _vEC, false, []);
      const k = await crypto.subtle.deriveKey({ name: 'ECDH', public: epk }, priv, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
      out.push(JSON.parse(await _vDecrypt(k, it.box)));
    } catch (e) { keep.push(it); }
  }
  await _vStoreSet('local', { [VAULT_INBOX_KEY]: keep });
  out.sort((a, b) => (a.at || 0) - (b.at || 0));
  return out;
}

function vaultWhenUnlocked() {
  return _vaultKey ? Promise.resolve(true) : new Promise(r => _vaultUnlockWaiters.push(r));
}
function _vNotifyUnlocked() {
  _vInboxEnsureKeys().catch(() => {});
  while (_vaultUnlockWaiters.length) { try { _vaultUnlockWaiters.shift()(true); } catch (e) {} }
  document.querySelectorAll('.vault-gate').forEach(g => g.remove());
  document.querySelectorAll('.vault-body').forEach(b => { b.style.display = ''; });
  try { document.dispatchEvent(new Event('vault-unlocked')); } catch (e) {}
}

const VAULT_NAMES = ['creds', 'customers', 'events'];   // events: 🗂 PC 워크스페이스 캘린더 일정

// ── 💻 다른 PC 로 옮기기 — 암호화된 그대로 내보내고/가져온다 (PIN 은 파일에 없음) ──
const VAULT_FILE_APP = 'sangdam-helper-vault';
const VAULT_EXTRA_KEYS = ['cu_health_tpl', 'credCardAuto', 'cred_sites'];   // 암호화 대상은 아니지만 같이 옮길 설정
async function vaultExportFile() {
  if (!_vaultKey) throw new Error('먼저 PIN 으로 금고를 열어 주세요.');
  const keys = [VAULT_META_KEY].concat(VAULT_NAMES.map(n => 'vault_' + n), VAULT_EXTRA_KEYS);
  const st = await _vStoreGet('local', keys);
  if (!st[VAULT_META_KEY]) throw new Error('금고가 없습니다.');
  const counts = {};
  for (const n of VAULT_NAMES) { try { counts[n] = (await vaultGet(n)).length; } catch (e) { counts[n] = 0; } }
  return { app: VAULT_FILE_APP, v: 1, exportedAt: new Date().toISOString(), counts, data: st };
}
function vaultParseFile(obj) {
  if (!obj || !/-vault$/.test(String(obj.app || '')) || !obj.data || !obj.data[VAULT_META_KEY] || !obj.data[VAULT_META_KEY].check)
    throw new Error('상담 도우미 금고 백업 파일이 아닙니다.');
  return obj;
}
async function vaultImportFile(obj) {
  vaultParseFile(obj);
  const keep = {};
  [VAULT_META_KEY].concat(VAULT_NAMES.map(n => 'vault_' + n), VAULT_EXTRA_KEYS).forEach(k => { if (obj.data[k] !== undefined) keep[k] = obj.data[k]; });
  await _vStoreRemove('local', [VAULT_META_KEY, CARD_CACHE_KEY].concat(VAULT_NAMES.map(n => 'vault_' + n)));
  await _vStoreSet('local', keep);
  await vaultLock();   // 가져온 금고는 백업한 PC 의 PIN 으로 연다
}

// 잠금 화면 — 금고를 쓰는 탭(.vault-body 를 가진 tab-content) 안에 그린다
async function vaultRenderGate(pane) {
  if (!pane || _vaultKey) return;
  const body = pane.querySelector('.vault-body');
  if (body) body.style.display = 'none';
  if (pane.querySelector('.vault-gate')) return;
  const setUp = await vaultIsSetUp();
  const g = document.createElement('div');
  g.className = 'vault-gate';
  g.innerHTML = setUp ? `
      <div class="vg-ic">🔒</div>
      <div class="vg-t">PC 금고 잠김</div>
      <div class="vg-s">보험사 비번과 고객정보는 이 PC 에 암호화돼 있습니다.<br>PIN 을 입력하세요.</div>
      <input class="vg-in" type="password" inputmode="numeric" autocomplete="off" placeholder="PIN">
      <button class="btn-primary vg-ok">잠금 해제</button>
      <div class="vg-msg"></div>
      <button class="cred-link vg-reset">PIN 을 잊었어요 (금고 초기화)</button>` : `
      <div class="vg-ic">🔐</div>
      <div class="vg-t">PC 금고 만들기</div>
      <div class="vg-s">보험사 비번과 고객정보를 이 PC 에만 암호화해 저장합니다.<br>
        잠금 PIN 을 정하세요 (4자리 이상). <b>PIN 을 잊으면 복구할 수 없습니다.</b></div>
      <input class="vg-in" type="password" inputmode="numeric" autocomplete="off" placeholder="새 PIN">
      <input class="vg-in2" type="password" inputmode="numeric" autocomplete="off" placeholder="PIN 다시 입력">
      <button class="btn-primary vg-ok">금고 만들기</button>
      <div class="vg-msg"></div>
      <button class="cred-link pc-move-import">💻 다른 PC 의 금고 백업 가져오기</button>`;
  pane.insertBefore(g, pane.firstChild);
  const inp = g.querySelector('.vg-in'), inp2 = g.querySelector('.vg-in2'), msg = g.querySelector('.vg-msg'), ok = g.querySelector('.vg-ok');
  const go = async () => {
    const pin = inp.value;
    msg.textContent = '';
    if (!setUp) {
      if (pin.length < 4) { msg.textContent = 'PIN 은 4자리 이상이어야 합니다.'; return; }
      if (pin !== inp2.value) { msg.textContent = '두 PIN 이 다릅니다.'; return; }
      ok.disabled = true; ok.textContent = '만드는 중…';
      try { await vaultSetup(pin); } catch (e) { msg.textContent = '실패: ' + (e.message || e); ok.disabled = false; ok.textContent = '금고 만들기'; }
      return;
    }
    if (!pin) return;
    ok.disabled = true; ok.textContent = '확인 중…';
    let good = false;
    try { good = await vaultUnlock(pin); } catch (e) { msg.textContent = e.message || String(e); }
    if (!good) { if (!msg.textContent) msg.textContent = 'PIN 이 맞지 않습니다.'; ok.disabled = false; ok.textContent = '잠금 해제'; inp.select(); }
  };
  ok.addEventListener('click', go);
  [inp, inp2].forEach(el => el && el.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); go(); } }));
  const im = g.querySelector('.pc-move-import');
  if (im) im.addEventListener('click', () => { if (typeof pcMoveImport === 'function') pcMoveImport(); });
  const rs = g.querySelector('.vg-reset');
  if (rs) rs.addEventListener('click', async () => {
    const y = await showConfirm('PC 금고를 초기화하면 이 PC 에 저장한 보험사 비번과 고객정보가 모두 지워지고 되돌릴 수 없습니다.\n계속할까요?', '금고 초기화');
    if (!y) return;
    await vaultReset(VAULT_NAMES);
    g.remove();
    vaultRenderGate(pane);
  });
  setTimeout(() => { try { inp.focus(); } catch (e) {} }, 30);
}

// 🔑 PIN 입력 창 — 지금 화면에서 바로 PIN 을 묻는다(잠금 화면이 있는 탭으로 옮기지 않아도 됨).
//   금고가 아직 없으면 새 PIN 을 두 번 받아 만든다. 열리면 true.
async function vaultAskPin(reason) {
  if (_vaultKey) return true;
  const ask = async (msg, title) => {
    const pr = showPrompt(msg, title);
    let inp = null;
    try { inp = __dlgEls().input; inp.type = 'password'; inp.setAttribute('inputmode', 'numeric'); inp.value = ''; setTimeout(() => { try { inp.focus(); } catch (e) {} }, 30); } catch (e) {}
    const v = await pr;
    if (inp) inp.type = 'text';
    return v == null ? null : String(v);
  };
  const why = reason ? reason + '\n\n' : '';
  if (!(await vaultIsSetUp())) {
    for (let i = 0; i < 3; i++) {
      const p1 = await ask(why + '이 PC 금고를 처음 만듭니다. 사용할 PIN 을 정하세요 (4자리 이상).\nPIN 을 잊으면 복구할 수 없습니다.' + (i ? '\n\n❌ 다시 입력해 주세요.' : ''), '🔐 PIN 만들기');
      if (p1 == null) return false;
      if (p1.length < 4) continue;
      const p2 = await ask('같은 PIN 을 한 번 더 입력하세요.', '🔐 PIN 확인');
      if (p2 == null) return false;
      if (p1 !== p2) continue;
      await vaultSetup(p1);
      return true;
    }
    return false;
  }
  for (let i = 0; i < 5; i++) {
    const pin = await ask(why + 'PC 금고 PIN 을 입력하세요.' + (i ? '\n\n❌ PIN 이 맞지 않습니다. 다시 입력하세요.' : ''), '🔒 PIN 입력');
    if (pin == null) return false;
    if (pin && await vaultUnlock(pin)) return true;
  }
  return false;
}

async function vaultLockAndShowGates() {
  await vaultLock();
  document.querySelectorAll('.tab-content.active').forEach(p => { if (p.querySelector('.vault-body')) vaultRenderGate(p); });
  ['tab-cred', 'tab-cust'].forEach(id => { const p = document.getElementById(id); if (p) vaultRenderGate(p); });
}

async function vaultChangePinFlow() {
  const oldPin = await showPrompt('현재 PIN', 'PIN 변경');
  if (oldPin == null) return;
  const newPin = await showPrompt('새 PIN (4자리 이상)', 'PIN 변경');
  if (newPin == null) return;
  if (String(newPin).length < 4) { await showAlert('PIN 은 4자리 이상이어야 합니다.'); return; }
  const again = await showPrompt('새 PIN 다시 입력', 'PIN 변경');
  if (again !== newPin) { await showAlert('두 PIN 이 다릅니다.'); return; }
  const ok = await vaultChangePin(String(oldPin), String(newPin), VAULT_NAMES);
  if (!ok) await showAlert('현재 PIN 이 맞지 않습니다.');
  else {
    showToast('🔑 PIN 을 바꿨습니다');
    if (typeof sfSync === 'function') sfSync({ interactive: true });   // 폴더 파일도 새 PIN 으로 (바꾸기 전 PIN 한 번 확인)
  }
}

// 팝업 시작 — 6시간 안에 풀었던 금고면 자동 해제, 아니면 금고 탭들에 잠금 화면
document.addEventListener('DOMContentLoaded', async () => {
  try { if (window._extAuthReady && !(await window._extAuthReady)) return; } catch (e) { return; }
  const restored = await _vRestoreSession();
  if (restored) _vNotifyUnlocked();
  else ['tab-cred', 'tab-cust'].forEach(id => vaultRenderGate(document.getElementById(id)));
  document.querySelectorAll('.vault-lock-btn').forEach(b => b.addEventListener('click', vaultLockAndShowGates));
  document.querySelectorAll('.vault-pin-btn').forEach(b => b.addEventListener('click', vaultChangePinFlow));
});

// 창을 오래 열어 둔 경우(고객관리 팝업 창·크게 보기)에도 6시간이 지나면 잠근다
setInterval(() => {
  if (typeof window === 'undefined') return;   // 백그라운드(서비스 워커)는 화면 잠금과 상관없이 동기화
  if (_vaultKey && _vaultExp && Date.now() > _vaultExp && typeof vaultLockAndShowGates === 'function') {
    vaultLockAndShowGates();
    try { showToast('🔒 PIN 을 넣은 지 6시간이 지나 잠갔습니다 — PIN 을 다시 입력하세요'); } catch (e) {}
  }
}, 60 * 1000);

