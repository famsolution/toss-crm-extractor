// ═══════════════════════════════════════════════════════════════════
// 🔄 캘린더 동기화 — PC 워크스페이스 일정(금고 'events') ↔ 웹 워크스페이스 · 네이버 캘린더
//
//   · 가운데는 이 확장의 일정. 웹·네이버에서 만든 일정은 이쪽으로 들어오고, 이쪽 일정은 양쪽으로 나간다.
//   · 웹 워크스페이스: Firestore 'schedules' (웹 캘린더가 그대로 보여 주는 곳)
//       {title, datetime:'YYYY-MM-DD HH:MM', memo, color, owner_id, created_at,
//        source:'ext', ext_id, ext_type, ext_done, ext_customer_id, updated_at}
//   · 네이버 캘린더: CalDAV (네이버 아이디 + '애플리케이션 비밀번호'). 계정은 🔑 비번 금고에
//       보험사 칸 '네이버 캘린더' 로 저장 (다른 PC 와 같이 동기화됨).
//   · 같은 일정이 여러 PC 에서 따로 생기지 않도록: 웹 문서는 ext_id, 네이버 일정은 UID 'sdh-<id>' 로 짝을 찾는다.
//   · PC 별 기록(마지막으로 맞춘 내용) — chrome.storage.local 'calsync_map'
//       { <일정id>: { w: 웹문서id, wh: 맞춘내용, n: 네이버href, ne: etag, nh: 맞춘내용 } }
//   ⚠ 일정(제목에 들어간 고객 이름 포함)이 웹 서버·네이버로 나간다 — 사용자가 켠 경우에만.
// ═══════════════════════════════════════════════════════════════════
const CS_KEYS = { map: 'calsync_map', opt: 'calsync_opt', state: 'calsync_state' };
const CS_FS = 'https://firestore.googleapis.com/v1/projects/ympaint-86457/databases/(default)/documents';
const CS_FS_KEY = 'AIzaSyDdXNSnNwsAX_kCzbbfOa8p0iYRDpQR2VU';   // 웹 앱 공개 키 (firebase-init.js 와 같음)
const CS_NAVER = 'https://caldav.calendar.naver.com';
const CS_NAVER_LABEL = '네이버 캘린더';
const CS_COLORS = { '상담': '#2383E2', '청약': '#0F7B6C', '전화': '#D9730D', '서류': '#9065B0', '기타': '#787774' };
let _csBusy = false;
const _csMe = Math.random().toString(36).slice(2);   // 화면·백그라운드가 동시에 맞추지 않도록 잠금 주인 표시

function _csGet(keys) { return new Promise(r => { try { chrome.storage.local.get(keys, v => r(v || {})); } catch (e) { r({}); } }); }
function _csSet(obj) { return new Promise(r => { try { chrome.storage.local.set(obj, () => r()); } catch (e) { r(); } }); }
// 고객 동기화를 켰으면 일정도 웹과 맞춤 (따로 켜는 걸 놓쳐서 일정만 안 맞는 일이 없도록) — 일정만 끄려면 webOff
async function csOptions() { const g = await _csGet([CS_KEYS.opt, 'custsync_opt']); const o = g[CS_KEYS.opt] || {}, co = g['custsync_opt'] || {}; // 웹 워크스페이스가 중심: PC ↔ 웹 ↔ 네이버. 웹을 켜면 네이버도 함께(🔑 에 네이버 계정이 있을 때). 구글 직접 동기화는 따로 켤 때만.
const web = !!o.web || (!!co.on && !o.webOff); const naver = (!!o.naver || web) && !o.naverOff; return { web, google: !!o.google && !o.googleOff, naver, naverAuto: !o.naver, hideName: !!o.hideName }; }
async function csSetOptions(p) { if ('web' in p) p = Object.assign({ webOff: !p.web }, p); if ('google' in p) p = Object.assign({ googleOff: !p.google }, p); if ('naver' in p) p = Object.assign({ naverOff: !p.naver }, p); const o = Object.assign((await _csGet([CS_KEYS.opt]))[CS_KEYS.opt] || {}, p); await _csSet({ [CS_KEYS.opt]: o }); return o; }
async function csState() { return (await _csGet([CS_KEYS.state]))[CS_KEYS.state] || {}; }
async function _csSetState(p) { const s = Object.assign(await csState(), p); await _csSet({ [CS_KEYS.state]: s }); try { document.dispatchEvent(new Event('calsync-state')); } catch (e) {} }

// 맞춰 볼 내용 (이게 같으면 같은 일정)
const _csSig = e => JSON.stringify([String(e.title || ''), String(e.date || ''), String(e.time || ''), String(e.memo || ''), !!e.done]);
const _csInWindow = d => { const t = Date.parse(d); if (isNaN(t)) return false; const now = Date.now(); return t > now - 120 * 864e5 && t < now + 400 * 864e5; };
// 네이버로 보낼 제목 — '이름 가리기' 를 켜면 홍길동 → 홍○동
function _csMask(name) { name = String(name || ''); return name.length <= 1 ? name : name.length === 2 ? name[0] + '○' : name[0] + '○'.repeat(name.length - 2) + name[name.length - 1]; }
function _csOutTitle(e, opt) {
  let t = String(e.title || e.customerName || e.type || '일정');
  if (opt && opt.hideName && e.customerName) t = t.split(e.customerName).join(_csMask(e.customerName));
  return t;
}

// ══════════════ 웹 워크스페이스 (Firestore REST) ══════════════
function _fsVal(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  return { stringValue: String(v) };
}
function _fsPlain(f) {
  const o = {};
  Object.keys(f || {}).forEach(k => {
    const v = f[k];
    o[k] = 'stringValue' in v ? v.stringValue : 'booleanValue' in v ? v.booleanValue : 'integerValue' in v ? Number(v.integerValue)
      : 'doubleValue' in v ? v.doubleValue : 'timestampValue' in v ? v.timestampValue : null;
  });
  return o;
}
async function _fsFetch(url, opt) {
  const o = Object.assign({ headers: { 'Content-Type': 'application/json' } }, opt);
  let r = await _csTFetch(url + (url.includes('?') ? '&' : '?') + 'key=' + CS_FS_KEY, o);
  if (r.status === 403) r = await _csTFetch(url, o);   // 키가 웹 주소 전용으로 묶여 있으면 키 없이 (문서 규칙이 허용하는 범위)
  if (!r.ok) throw new Error('웹 워크스페이스 응답 ' + r.status);
  return r.status === 204 ? null : r.json();
}
// 🔗 확장 계정 → 웹 워크스페이스 계정 찾기 (누구든 자기 계정끼리 동기화)
//   웹은 users/{아이디} 문서의 아이디를 owner_id 로 쓴다. 웹 로그인과 같은 순서로 찾는다:
//   ① 설정에서 직접 넣은 계정 ② users 중 email 이 확장 로그인 이메일과 같은 것 ③ company_email 이 같은 것
//   ④ 이메일 그대로의 문서 ⑤ 이메일 앞부분(아이디)의 문서.  찾은 결과는 이 PC 에 기억(이메일이 바뀌면 다시 찾음).
async function _csFindUser(field, v) {
  try {
    const res = await _fsFetch(CS_FS + ':runQuery', { method: 'POST', body: JSON.stringify({ structuredQuery: {
      from: [{ collectionId: 'users' }], where: { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: { stringValue: v } } }, limit: 1 } }) });
    const d = (res || []).find(x => x.document);
    return d ? { id: decodeURIComponent(d.document.name.split('/').pop()), email: ((d.document.fields || {}).email || {}).stringValue || '' } : null;
  } catch (e) { return null; }
}
async function _csUserDoc(id) {
  try { const d = await _fsFetch(`${CS_FS}/users/${encodeURIComponent(id)}`, { method: 'GET' }); return d && d.fields ? { id, email: (d.fields.email || {}).stringValue || '' } : null; } catch (e) { return null; }
}
async function _csOwners() {
  const st = await _csGet(['gcContactUserId', 'extEmail', 'ws_owner']);
  let email = String(st.extEmail || '').trim();
  try { const u = (typeof window !== 'undefined' && window._fbAuth && window._fbAuth.currentUser); if (u && u.email) email = u.email; } catch (e) {}
  const manual = String(st.gcContactUserId || '').trim();
  const key = (manual || '') + '|' + email.toLowerCase();
  let hit = st.ws_owner && st.ws_owner.key === key && Date.now() - st.ws_owner.at < 24 * 3600 * 1000 ? st.ws_owner : null;
  if (!hit) {
    let u = null;
    if (manual) u = (await _csUserDoc(manual)) || (manual.includes('@') ? (await _csFindUser('email', manual)) || (await _csFindUser('company_email', manual)) : null) || { id: manual, email: '' };
    else if (email) u = (await _csFindUser('email', email)) || (await _csFindUser('company_email', email)) || (await _csUserDoc(email)) || (await _csUserDoc(email.split('@')[0]));
    if (!u) throw new Error(email ? `웹 워크스페이스에서 '${email}' 계정을 찾지 못했습니다 — 설정 → 🔗 웹 워크스페이스 계정에 웹 로그인 아이디를 넣어 주세요` : '확장에 로그인되어 있지 않습니다 — 확장에 로그인하거나 설정에서 웹 워크스페이스 계정을 넣어 주세요');
    hit = { key, id: u.id, email: u.email || '', at: Date.now() };
    await _csSet({ ws_owner: hit });
  }
  // 웹(jmin.js OWNER_ID_ALTS)과 같은 규칙으로 같은 사람의 다른 표기도 함께 읽음
  const owner = hit.id, ids = [owner];
  const add = v => { v = String(v || '').trim(); if (v && !ids.includes(v)) ids.push(v); };
  if (!owner.includes('@')) add(owner + '@naver.com'); else add(owner.split('@')[0]);
  add(hit.email);
  return { owner, ids };
}
async function _csWebList(ids) {
  const res = await _fsFetch(CS_FS + ':runQuery', { method: 'POST', body: JSON.stringify({ structuredQuery: {
    from: [{ collectionId: 'schedules' }],
    where: { fieldFilter: { field: { fieldPath: 'owner_id' }, op: 'IN', value: { arrayValue: { values: ids.slice(0, 10).map(_fsVal) } } } }
  } }) });
  return (res || []).filter(x => x.document).map(x => Object.assign(_fsPlain(x.document.fields), { _id: x.document.name.split('/').pop() }));
}
function _csToWeb(e, owner) {
  return { title: String(e.title || e.customerName || e.type || '일정'), datetime: e.date + (e.time ? ' ' + e.time : ''), memo: String(e.memo || ''),
    color: CS_COLORS[e.type] || CS_COLORS['기타'], owner_id: owner, source: 'ext', ext_id: e.id, ext_type: e.type || '기타',
    ext_done: !!e.done, ext_customer_id: e.customerId || '', updated_at: Date.now(), ...(e.gev ? { google_event_id: e.gev } : {}) };
}
function _csFromWeb(d) {
  const dt = String(d.datetime || '').replace('T', ' ');
  return { title: String(d.title || ''), date: dt.slice(0, 10), time: /\d{2}:\d{2}/.test(dt.slice(11, 16)) ? dt.slice(11, 16) : '', memo: String(d.memo || ''),
    type: d.ext_type || (/상담/.test(d.title || '') ? '상담' : '기타'), done: !!d.ext_done, customerId: d.ext_customer_id || '', gev: d.google_event_id || '' };
}
async function _csWebPut(id, data) {
  const f = {}; Object.keys(data).forEach(k => { f[k] = _fsVal(data[k]); });
  if (!id) { f.created_at = _fsVal(new Date().toISOString().replace('T', ' ').slice(0, 19)); return (await _fsFetch(CS_FS + '/schedules', { method: 'POST', body: JSON.stringify({ fields: f }) })).name.split('/').pop(); }
  const mask = Object.keys(data).map(k => 'updateMask.fieldPaths=' + encodeURIComponent(k)).join('&');
  await _fsFetch(`${CS_FS}/schedules/${id}?${mask}`, { method: 'PATCH', body: JSON.stringify({ fields: f }) });
  return id;
}
// 🚫 구글 캘린더에서 온 웹 일정을 지우면 웹이 다시 가져오지 않도록 users/{계정}.gcal_ignored 에 그 구글 일정 id 를 더함 (웹 jmin.js 와 같은 목록)
async function _csGcalIgnore(owner, gev) {
  if (!owner || !gev) return;
  const doc = CS_FS.replace(/^https:\/\/firestore\.googleapis\.com\/v1\//, '') + '/users/' + encodeURIComponent(owner);
  try { await _fsFetch(CS_FS + ':commit', { method: 'POST', body: JSON.stringify({ writes: [{ transform: { document: doc, fieldTransforms: [{ fieldPath: 'gcal_ignored', appendMissingElements: { values: [{ stringValue: String(gev) }] } }] } }] }) }); } catch (e) {}
}
async function _csWebDel(id) { try { await _fsFetch(`${CS_FS}/schedules/${id}`, { method: 'DELETE' }); } catch (e) { if (!/404/.test(e.message)) throw e; } }

// ══════════════ 네이버 캘린더 (CalDAV) ══════════════
async function _csNaverCred() {
  if (typeof vaultIsUnlocked !== 'function' || !vaultIsUnlocked()) return null;
  const list = await vaultGet('creds');
  return list.find(c => String(c['보험사'] || '').replace(/\s/g, '') === CS_NAVER_LABEL.replace(/\s/g, '') && c['ID'] && c['비밀번호']) || null;
}
// 네이버 CalDAV 로그인 이름 — 보통 아이디만(jmin1318), 안 되면 이메일 전체(jmin1318@naver.com). 되는 쪽을 기억.
function _csAuthAs(c, full) {
  const id = String(c['ID'] || '').trim(), user = full ? (id.includes('@') ? id : id + '@naver.com') : id.replace(/@naver\.com$/i, '');
  return 'Basic ' + btoa(unescape(encodeURIComponent(user + ':' + String(c['비밀번호'] || '').replace(/\s/g, ''))));
}
function _csAuth(c) { return _csAuthAs(c, false); }
async function _csAuthFor(c) { const st = await csState(); return _csAuthAs(c, !!st.naverFull); }
// 응답이 없을 때 동기화가 영영 멈추지 않도록 40초 제한
function _csTFetch(url, o) {
  const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const t = ac ? setTimeout(() => ac.abort(), 40000) : null;
  return fetch(url, Object.assign({}, o, ac ? { signal: ac.signal } : {})).catch(e => { throw new Error(e && e.name === 'AbortError' ? '응답 없음(40초) — ' + String(url).replace(/^https:\/\/[^/]+/, '').slice(0, 60) : (e.message || e)); }).finally(() => t && clearTimeout(t));
}
async function _davRaw(url, method, auth, body, headers) {
  return _csTFetch(url, { method, headers: Object.assign({ Authorization: auth, 'Content-Type': 'application/xml; charset=utf-8' }, headers || {}), body, credentials: 'omit', cache: 'no-store' });
}
async function _dav(url, method, auth, body, headers) {
  const r = await _davRaw(url, method, auth, body, headers);
  if (r.status === 401) throw new Error('네이버 로그인 실패(401) — 아이디와 애플리케이션 비밀번호를 확인하세요');
  if (r.status === 403) throw new Error('네이버가 접근을 거부했습니다(403) — ' + url.replace(CS_NAVER, ''));
  return r;
}
// 백그라운드(서비스 워커)에는 DOMParser 가 없어 아주 작은 XML 읽개로 대신 (필요한 것: 태그 이름·글자·속성)
function _csMiniXml(t) {
  const dec = x => x.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (m, c) => c[0] === '#' ? String.fromCodePoint(c[1].toLowerCase() === 'x' ? parseInt(c.slice(2), 16) : parseInt(c.slice(1), 10)) : ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" })[c.toLowerCase()]);
  const mk = (name, attrs) => ({ localName: name.includes(':') ? name.split(':').pop() : name, attrs, parts: [],
    get textContent() { return this.parts.map(p => typeof p === 'string' ? p : p.textContent).join(''); },
    getAttribute(n) { if (n in this.attrs) return this.attrs[n]; const k = Object.keys(this.attrs).find(a => a.split(':').pop() === n); return k ? this.attrs[k] : null; },
    getElementsByTagName() { const out = []; const walk = nd => nd.parts.forEach(p => { if (typeof p !== 'string') { out.push(p); walk(p); } }); walk(this); return out; } });
  const root = mk('#document', {}), stack = [root];
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<[?!][\s\S]*?>|<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(t))) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.parts.push(m[1]);
    else if (m[6] !== undefined) top.parts.push(dec(m[6]));
    else if (m[3]) {
      if (m[2] === '/') { if (stack.length > 1) stack.pop(); continue; }
      const attrs = {}; (m[4] || '').replace(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g, (x, k, v, a, b) => { attrs[k] = dec(a !== undefined ? a : b); return ''; });
      const nd = mk(m[3], attrs); top.parts.push(nd);
      if (m[5] !== '/') stack.push(nd);
    }
  }
  return root;
}
const _xmlDoc = t => typeof DOMParser !== 'undefined' ? new DOMParser().parseFromString(t, 'application/xml') : _csMiniXml(t);
const _xq = (node, local) => Array.prototype.filter.call(node.getElementsByTagName('*'), n => n.localName === local);
const _abs = (base, href) => new URL(href, base).href;
// 캘린더 주소 찾기: 내 정보 → 캘린더 모음 → 일정을 담는 첫 캘린더 (찾은 주소는 기억)
//   표준 찾기(.well-known)가 안 되면 네이버에서 흔히 쓰는 주소들을 차례로 시도하고, 실패하면 시도한 주소·응답을 오류에 남긴다.
// 아이디만 → 이메일 전체 순서로 로그인해 보고, 되는 쪽을 기억
async function _csNaverCalAny(c) {
  const st = await csState();
  const order = st.naverFull ? [true, false] : [false, true];
  let last = null;
  for (const full of order) {
    try { const cal = await _csNaverCal(_csAuthAs(c, full), c['ID']); if (!!st.naverFull !== full) await _csSetState({ naverFull: full }); return cal; }
    catch (e) { last = e; if (!e.auth401) throw e; }
  }
  throw last;
}
async function _csNaverCal(auth, id) {
  const st = await csState();
  if (st.naverCal && st.naverReadCals && st.naverReadV === 2) return st.naverCal;
  id = encodeURIComponent(String(id || '').replace(/@naver\.com$/i, '').trim());
  const pf = b => `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${b}</d:propfind>`;
  const tried = []; let authFail = 0;
  const short = u => u.replace(CS_NAVER, '').replace(id, '{아이디}') || '/';
  const find = async (url, prop, depth) => {
    let r;
    try { r = await _davRaw(url, 'PROPFIND', auth, pf(prop), { Depth: depth }); }
    catch (e) { tried.push(short(url) + ' 연결 오류(' + ((e && e.message) || e) + ')'); return null; }
    tried.push(short(url) + ' ' + r.status);
    if (r.status === 401) authFail++;
    if (/nid\.naver\.com|login/i.test(r.url || '')) throw new Error('네이버 로그인 실패 — 아이디와 애플리케이션 비밀번호를 확인하세요 (로그인 화면으로 넘어감)');
    if (!(r.ok || r.status === 207)) return null;
    const t = await r.text();
    if (!/multistatus/i.test(t)) return null;
    return { doc: _xmlDoc(t), base: r.url || url };
  };
  const hrefOf = (x, tag) => { const n = x && _xq(x.doc, tag)[0]; const h = n && _xq(n, 'href')[0]; return h ? _abs(x.base, h.textContent.trim()) : ''; };
  const ASK = '<d:prop><d:current-user-principal/><c:calendar-home-set/></d:prop>';
  let home = '', purl = '';
  // ① 내 정보(principal) 또는 캘린더 모음 주소
  // 네이버 안내 주소: 서버 caldav.calendar.naver.com, 경로 /principals/users/아이디 — 먼저 시도
  for (const u of [CS_NAVER + '/principals/users/' + id, CS_NAVER + '/principals/users/' + id + '/', CS_NAVER + '/.well-known/caldav', CS_NAVER + '/principals/', CS_NAVER + '/']) {
    const x = await find(u, ASK, '0');
    home = hrefOf(x, 'calendar-home-set'); if (home) break;
    purl = hrefOf(x, 'current-user-principal'); if (purl) break;
  }
  if (!home && purl) home = hrefOf(await find(purl, '<d:prop><c:calendar-home-set/></d:prop>', '0'), 'calendar-home-set');
  // ② 캘린더 모음에서 일정 캘린더 고르기 (못 찾았으면 흔한 주소로)
  const homes = home ? [home] : [CS_NAVER + '/caldav/' + id + '/calendar/', CS_NAVER + '/calendars/' + id + '/', CS_NAVER + '/caldav/' + id + '/'];
  for (const h of homes) {
    const x = await find(h, '<d:prop><d:resourcetype/><d:displayname/><c:supported-calendar-component-set/><d:current-user-privilege-set/></d:prop>', '1');
    if (!x) continue;
    const cals = _xq(x.doc, 'response').map(rr => {
      const href = (_xq(rr, 'href')[0] || {}).textContent || '';
      const isCal = _xq(rr, 'calendar').length > 0;
      const comps = _xq(rr, 'comp').map(c => c.getAttribute('name'));
      const name = ((_xq(rr, 'displayname')[0] || {}).textContent || '').trim();
      // 쓸 수 있는 캘린더인지 (공휴일·구독 캘린더는 읽기 전용) — 권한 정보가 없으면 쓸 수 있다고 봄
      const privs = _xq(rr, 'privilege').map(p => Array.prototype.map.call(p.getElementsByTagName('*'), e => e.localName).join(',')).join(',');
      const canWrite = !_xq(rr, 'current-user-privilege-set').length || /\b(write|write-content|all|bind)\b/.test(privs);
      return { href: _abs(x.base, href.trim()), isCal, ev: !comps.length || comps.includes('VEVENT'), name, canWrite };
    }).filter(c => c.isCal && c.ev);
    if (!cals.length) continue;
    await _csSetState({ naverAllCals: cals.map(c => ({ href: c.href, name: c.name, w: !!c.canWrite })) });
    // 한 번 쓰기를 거부한 캘린더(구글 연동·구독 등)는 다시 고르지 않음
    const bad = st.naverCalBad || [];
    const ext = c => /구글|google|구독|공휴일|기념일|휴일|holiday|subscri/i.test(c.name);
    const okW = cals.filter(c => c.canWrite && !bad.includes(c.href));
    if (!okW.length) {   // 쓸 캘린더가 없어도 읽어 오기는 계속
      const read = cals.filter(c => !/공휴일|기념일|휴일|holiday|구독|subscri/i.test(c.name)).map(c => ({ href: c.href, name: c.name, w: false }));
      const first = (read[0] || cals[0]).href;
      await _csSetState({ naverCal: first, naverCalName: '', naverRO: true, naverReadV: 2, naverReadCals: read.length ? read : [{ href: first, name: '', w: false }] });
      return first;
    }
    const pick = okW.find(c => /상담/.test(c.name) && !ext(c)) || okW.find(c => /내\s*캘린더|기본/.test(c.name) && !ext(c)) || okW.find(c => !ext(c)) || okW[0];
    // 읽어 올 캘린더 — 쓰는 캘린더 + 네이버의 다른 내 캘린더들 (구글 연동·구독·공휴일은 제외: 구글 일정은 웹 워크스페이스로 이미 들어옴)
    const skipRead = c => /공휴일|기념일|휴일|holiday|구독|subscri/i.test(c.name);   // 구글 연동 캘린더도 읽음 (휴대폰 구글 캘린더 일정이 여기에만 있음)
    const read = cals.filter(c => c.href === pick.href || !skipRead(c)).map(c => ({ href: c.href, name: c.name, w: c.canWrite && !bad.includes(c.href) }));
    await _csSetState({ naverCal: pick.href, naverCalName: pick.name, naverRO: false, naverReadV: 2, naverReadCals: read });
    return pick.href;
  }
  if (authFail && authFail >= tried.filter(t => !/연결 오류/.test(t)).length) {
    const e = new Error('네이버 로그인 실패(401) — 아이디와 애플리케이션 비밀번호를 확인하세요 · 시도: ' + tried.join(', ')); e.auth401 = true; throw e;
  }
  throw new Error('네이버 캘린더 정보를 찾지 못했습니다 — 시도: ' + tried.join(', '));
}
const _icsEsc = s => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const _icsUn = s => String(s || '').replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
function _csToIcs(e, opt) {
  const d = e.date.replace(/-/g, ''), now = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  let when;
  if (e.time) {
    const [h, m] = e.time.split(':').map(Number);
    const end = new Date(Date.UTC(+e.date.slice(0, 4), +e.date.slice(5, 7) - 1, +e.date.slice(8, 10), h + 1, m));
    const ed = end.toISOString().slice(0, 10).replace(/-/g, '') + 'T' + String(end.getUTCHours()).padStart(2, '0') + String(end.getUTCMinutes()).padStart(2, '0') + '00';
    when = [`DTSTART;TZID=Asia/Seoul:${d}T${e.time.replace(':', '')}00`, `DTEND;TZID=Asia/Seoul:${ed}`];
  } else {
    const n = new Date(Date.UTC(+e.date.slice(0, 4), +e.date.slice(5, 7) - 1, +e.date.slice(8, 10) + 1)).toISOString().slice(0, 10).replace(/-/g, '');
    when = [`DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${n}`];
  }
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//sangdam-helper//KO', 'CALSCALE:GREGORIAN',
    'BEGIN:VTIMEZONE', 'TZID:Asia/Seoul', 'BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:+0900', 'TZOFFSETTO:+0900', 'TZNAME:KST', 'END:STANDARD', 'END:VTIMEZONE',
    'BEGIN:VEVENT', 'UID:sdh-' + e.id, 'DTSTAMP:' + now, ...when,
    'SUMMARY:' + _icsEsc(_csOutTitle(e, opt)), e.memo ? 'DESCRIPTION:' + _icsEsc(e.memo) : '',
    'CATEGORIES:' + _icsEsc(e.type || '기타'), e.done ? 'X-SDH-DONE:1' : '', 'END:VEVENT', 'END:VCALENDAR'].filter(Boolean).join('\r\n');
}
function _csFromIcs(text) { return _csFromIcsAll(text)[0] || null; }
function _csFromIcsAll(text) {
  const lines = String(text || '').replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const out = []; let ev = null;
  for (const ln of lines) {
    if (ln === 'BEGIN:VEVENT') { ev = {}; continue; }
    if (ln === 'END:VEVENT') { const x = ev && _csIcsEv(ev); if (x) out.push(x); ev = null; continue; }
    if (!ev) continue;
    const i = ln.indexOf(':'); if (i < 0) continue;
    const head = ln.slice(0, i), val = ln.slice(i + 1), name = head.split(';')[0].toUpperCase();
    if (!(name in ev)) ev[name] = { head, val };
  }
  return out;
}
function _csIcsEv(ev) {
  if (!ev || !ev.DTSTART) return null;
  const dv = ev.DTSTART.val, m = dv.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/);
  if (!m) return null;
  let date = `${m[1]}-${m[2]}-${m[3]}`, time = m[4] ? `${m[4]}:${m[5]}` : '';
  if (m[7]) {   // UTC → 한국 시간
    const t = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] + 9, +m[5]));
    date = t.toISOString().slice(0, 10); time = t.toISOString().slice(11, 16);
  }
  const cat = ev.CATEGORIES ? _icsUn(ev.CATEGORIES.val).split(',')[0] : '';
  return { uid: ev.UID ? ev.UID.val : '', title: _icsUn(ev.SUMMARY ? ev.SUMMARY.val : ''), date, time, memo: _icsUn(ev.DESCRIPTION ? ev.DESCRIPTION.val : ''),
    type: CS_COLORS[cat] ? cat : (/상담/.test(ev.SUMMARY ? ev.SUMMARY.val : '') ? '상담' : '기타'), done: !!ev['X-SDH-DONE'], rrule: !!ev.RRULE, rid: ev['RECURRENCE-ID'] ? ev['RECURRENCE-ID'].val : '' };
}
async function _csNaverList(cal, auth) {
  const from = new Date(Date.now() - 120 * 864e5).toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const to = new Date(Date.now() + 400 * 864e5).toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const body = `<?xml version="1.0"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data/></d:prop>
    <c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${from}" end="${to}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
  const r = await _dav(cal, 'REPORT', auth, body, { Depth: '1' });
  if (!r.ok && r.status !== 207) throw new Error('네이버 일정 읽기 실패 (' + r.status + ')');
  const parse = t => {
    const out = [];
    _xq(_xmlDoc(t), 'response').forEach(x => {
      const href = _abs(cal, ((_xq(x, 'href')[0] || {}).textContent || '').trim());
      const etag = ((_xq(x, 'getetag')[0] || {}).textContent || '').trim();
      _csFromIcsAll((_xq(x, 'calendar-data')[0] || {}).textContent || '').forEach(ev => out.push(Object.assign(ev, { href, etag })));
    });
    return out;
  };
  const rt = await r.text();
  let all = parse(rt);
  const info = { report: _xq(_xmlDoc(rt), 'response').length, got: all.length, list: 0, multi: 0, get: 0 };
  // 기간 검색(REPORT)이 일정을 안 돌려주는 서버 → 캘린더의 일정 파일 목록을 받아 직접 읽음
  if (!all.length) {
    try {
      const pr = await _davRaw(cal, 'PROPFIND', auth, '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:getetag/><d:getcontenttype/><d:resourcetype/></d:prop></d:propfind>', { Depth: '1' });
      if (pr.ok || pr.status === 207) {
        const base = cal.replace(/\/?$/, '/');
        const files = _xq(_xmlDoc(await pr.text()), 'response').map(x => ({ href: _abs(cal, ((_xq(x, 'href')[0] || {}).textContent || '').trim()), etag: ((_xq(x, 'getetag')[0] || {}).textContent || '').trim(), col: _xq(x, 'collection').length > 0 }))
          .filter(f => !f.col && f.href.replace(/\/?$/, '/') !== base);
        info.list = files.length;
        // ① 여러 개를 한 번에 (calendar-multiget)
        for (let i = 0; i < files.length; i += 50) {
          const part = files.slice(i, i + 50);
          const mb = `<?xml version="1.0" encoding="utf-8"?><c:calendar-multiget xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data/></d:prop>${part.map(f => '<d:href>' + new URL(f.href).pathname.replace(/&/g, '&amp;') + '</d:href>').join('')}</c:calendar-multiget>`;
          try { const mr = await _davRaw(cal, 'REPORT', auth, mb, { Depth: '1' }); if (mr.ok || mr.status === 207) { const got = parse(await mr.text()); info.multi += got.length; all = all.concat(got); } } catch (e) {}
        }
        // ② 그래도 없으면 하나씩 (최대 400개)
        if (!all.length) {
          for (const f of files.slice(0, 400)) {
            try { const gr = await _davRaw(f.href, 'GET', auth); if (gr.ok) { const evs = _csFromIcsAll(await gr.text()); evs.forEach(ev => all.push(Object.assign(ev, { href: f.href, etag: gr.headers.get('ETag') || f.etag }))); info.get += evs.length; } } catch (e) {}
          }
        }
        const lo = Date.now() - 120 * 864e5, hi = Date.now() + 400 * 864e5;
        all = all.filter(x => x.rrule || x.rid || (Date.parse(x.date) > lo && Date.parse(x.date) < hi));
      }
    } catch (e) {}
  }
  (globalThis._csListInfo = globalThis._csListInfo || {})[cal] = info;
  const plain = all.filter(x => !x.rrule && !x.rid);
  // 반복 일정: 서버에 날짜별로 펼쳐 달라고 한 번 더 물음 (지난 30일 ~ 앞으로 180일, 한 반복당 최대 30개). 펼친 것은 읽기만.
  if (all.some(x => x.rrule || x.rid)) {
    try {
      const f2 = new Date(Date.now() - 30 * 864e5).toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
      const t2 = new Date(Date.now() + 180 * 864e5).toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
      const b2 = body.replace('<c:calendar-data/>', `<c:calendar-data><c:expand start="${f2}" end="${t2}"/></c:calendar-data>`).replace(`start="${from}" end="${to}"`, `start="${f2}" end="${t2}"`);
      const r2 = await _dav(cal, 'REPORT', auth, b2, { Depth: '1' });
      if (r2.ok || r2.status === 207) {
        const per = {};
        const lo = Date.now() - 31 * 864e5, hi = Date.now() + 181 * 864e5;
        parse(await r2.text()).filter(x => (x.rid || x.rrule) && Date.parse(x.date) > lo && Date.parse(x.date) < hi).forEach(x => {
          const k = x.uid || x.href; per[k] = (per[k] || 0) + 1; if (per[k] > 30) return;
          const key = (x.uid || x.href) + '@' + x.date + (x.time || '');
          plain.push(Object.assign(x, { ro: true, rkey: key, rrule: false }));
        });
      }
    } catch (e) {}
  }
  return plain;
}
async function _csNaverPut(cal, auth, e, link, opt) {
  if ((await csState()).naverRO) return null;   // 쓸 수 있는 네이버 캘린더가 없음 — 읽기만
  // 파일 이름은 영문·숫자·- 만 (네이버가 ':' 같은 글자가 든 이름을 거부함, 예: sdh-w:… → 403)
  const href = (link && link.n) || (cal.replace(/\/?$/, '/') + 'sdh-' + String(e.id).replace(/[^A-Za-z0-9-]/g, '-') + '.ics');
  const h = { 'Content-Type': 'text/calendar; charset=utf-8' };
  if (link && link.n && link.ne) h['If-Match'] = link.ne; else if (!(link && link.n)) h['If-None-Match'] = '*';
  let r = await _davRaw(href, 'PUT', auth, _csToIcs(e, opt), h);
  if (r.status === 403 && h['If-None-Match']) { delete h['If-None-Match']; r = await _davRaw(href, 'PUT', auth, _csToIcs(e, opt), h); }   // 조건부 생성을 막는 서버
  if (r.status === 401) { const er = new Error('네이버 로그인 실패(401) — 아이디와 애플리케이션 비밀번호를 확인하세요'); er.fatal = true; throw er; }
  if (r.status === 403 && link && link.n && !link.n.startsWith(cal.replace(/\/?$/, '/'))) return { href, etag: link.ne || '' };   // 다른 캘린더(읽기 전용)의 일정 — 고친 내용은 이쪽에만
  if (r.status === 403) { const st = await csState(); await _csSetState({ naverCal: '', naverRO: true, naverCalBad: [...new Set([...(st.naverCalBad || []), cal])] }); throw new Error(`네이버가 '${(await csState()).naverCalName || '선택된'}' 캘린더에 쓰기를 거부했습니다(403) — 다음 동기화 때 쓸 수 있는 캘린더를 다시 찾습니다`); }
  if (r.status === 412) { delete h['If-Match']; delete h['If-None-Match']; r = await _dav(href, 'PUT', auth, _csToIcs(e, opt), h); }   // 서버 쪽이 바뀌었으면 덮어씀(이쪽이 더 새 것일 때만 여기로 옴)
  if (!r.ok) throw new Error('네이버에 일정 저장 실패 (' + r.status + ')');
  return { href, etag: r.headers.get('ETag') || '' };
}
async function _csNaverDel(href, auth) { const r = await _davRaw(href, 'DELETE', auth); if (r.status === 401) throw new Error('네이버 로그인 실패(401)'); if (r.status === 403) return; if (!r.ok && r.status !== 404) throw new Error('네이버 일정 삭제 실패 (' + r.status + ')'); }
// 연결 확인 (설정 화면 [연결 확인])
async function csNaverTest() {
  const c = await _csNaverCred(); if (!c) throw new Error(`🔑 비번에 보험사 이름 '${CS_NAVER_LABEL}' 로 네이버 아이디와 애플리케이션 비밀번호를 먼저 저장하세요`);
  await _csSetState({ naverCal: '' });
  const cal = await _csNaverCalAny(c), auth = await _csAuthFor(c);
  const st = await csState();
  // 캘린더마다: 이름 · 쓰기 가능 · 읽기 결과(앞으로 2주 일정 수 / 그중 상담 일정 수) — 일정 내용은 보이지 않음
  const lines = [];
  const now = Date.now(), d14 = now + 14 * 864e5;
  for (const k of (st.naverAllCals || [])) {
    const read = (st.naverReadCals || []).some(r => r.href === k.href);
    let info;
    try {
      const l = await _csNaverList(k.href, auth);
      const near = l.filter(x => { const t = Date.parse(x.date); return t >= now - 864e5 && t <= d14; });
      const li = (globalThis._csListInfo || {})[k.href] || {};
      info = `앞으로 2주 ${near.length}개 (상담 ${near.filter(x => _csParseConsult(x.title)).length}) · 전체 ${l.length} [검색 ${li.report || 0}/${li.got || 0} · 파일 ${li.list || 0} · 묶음 ${li.multi || 0} · 낱개 ${li.get || 0}]`;
    } catch (e) { info = '읽기 실패: ' + (e.message || e); }
    lines.push(`${k.href === cal ? '✏️' : read ? '📖' : '⛔'} ${k.name || '(이름 없음)'} — ${info}${k.w ? '' : ' · 읽기 전용'}`);
  }
  return { name: st.naverCalName || cal, lines };
}

// 네이버의 읽어 올 캘린더 전부에서 일정 모으기 (쓰는 캘린더는 꼭 포함)
async function _csNaverListAll(cal, auth) {
  const st = await csState();
  const cals = (st.naverReadCals || []).map(c => c.href);
  if (!cals.includes(cal)) cals.unshift(cal);
  const out = []; out.okCals = [];
  for (const h of cals) {
    try { (await _csNaverList(h, auth)).forEach(x => { if (h !== cal && !(st.naverReadCals || []).some(c => c.href === h && c.w)) x.ro = x.ro || true, x.rkey = x.rkey || (x.uid || x.href); out.push(x); });
      out.okCals.push(h);
    } catch (e) { if (h === cal) throw e; }
  }
  return out;
}

// 네이버에서 읽은 일정 중 이미 다른 모양으로 있는 것은 빼고 가져옴:
//   ① 고객의 다음 상담 예약과 같은 사람·같은 시각 (PC 에서 📞 예약으로 이미 보임)  ② 웹이 구글에서 가져온 같은 구글 일정
async function _csNaverDupFilter(events, map, noGev) {
  const appt = new Set();
  try { (await vaultGet('customers') || []).forEach(c => { const d = _csApptDt(c['다음예약일시']); if (d && c['고객명']) appt.add(String(c['고객명']).replace(/\s+/g, '') + '|' + d.date + '|' + d.time); }); } catch (e) {}
  const gevs = new Set(events.filter(e => e.gev && !(map[e.id] && map[e.id].n)).map(e => e.gev));
  return x => {
    if (appt.has(_csPersonOf(x) + '|' + x.date + '|' + (x.time || ''))) return true;
    const g = /@google\.com$/i.test(x.uid || '') ? x.uid.replace(/@google\.com$/i, '') : '';
    return !!(g && !noGev && gevs.has(g));
  };
}

// 📥 네이버에서 다른 사람이 넣어 둔 상담 일정 → 고객의 다음 상담 예약 (날짜·시간·고객명·상담 단계)
//   같은 이름의 고객이 있으면 예약 시간·단계를 바꾸고, 없으면 새 고객으로 만듦 (→ 고객 동기화로 웹 워크스페이스까지).
//   한 번 받아 온 일정은 네이버에서 바뀔 때만 다시 반영 (이쪽에서 고친 내용을 덮어쓰지 않게).
const CS_IMP_KEY = 'calsync_consult_imp';
async function _csConsultImport(nAll) {
  if (typeof vaultGet !== 'function') return '';
  const list = await vaultGet('customers'); if (!Array.isArray(list)) return '';
  const imp = (await _csGet([CS_IMP_KEY]))[CS_IMP_KEY] || {};
  const now = Date.now(), lo = now - 14 * 864e5, hi = now + 170 * 864e5;
  const byName = {};
  nAll.forEach(x => {
    if (/^sdh-/.test(x.uid || '')) return;   // 확장이 올린 것
    const pc = _csParseConsult(x.title); if (!pc || !x.date) return;
    const t = Date.parse(x.date); if (isNaN(t) || t < lo || t > hi) return;
    const key = (x.uid || x.href) + '@' + x.date, dt = x.date + (x.time ? ' ' + x.time : '');
    if (imp[key] === dt + '|' + pc.stage) return;   // 이미 받아 온 그대로
    (byName[pc.name] = byName[pc.name] || []).push({ key, dt, stage: pc.stage, t: Date.parse(x.date + 'T' + (x.time || '00:00')) });
  });
  let upd = 0, add = 0;
  const today = new Date(now + 9 * 3600e3).toISOString().slice(0, 10);
  for (const name of Object.keys(byName)) {
    const evs = byName[name].sort((a, b) => a.t - b.t);
    const fut = evs.filter(e => e.dt.slice(0, 10) >= today);
    const pick = fut[0] || evs[evs.length - 1];
    const cands = list.filter(c => String(c['고객명'] || '').replace(/\s+/g, '') === name)
      .sort((a, b) => String(b['수정일'] || '').localeCompare(String(a['수정일'] || '')));
    const c = cands[0];
    const cur = c ? String(c['다음예약일시'] || '').replace('T', ' ').slice(0, 16) : '';
    if (c) {
      // 이미 더 가까운 다음 예약이 있으면 그대로 (지난 일정은 예약이 비었거나 더 옛날일 때만)
      const curT = cur ? Date.parse(cur.replace(' ', 'T')) : NaN;
      const pickFuture = pick.dt.slice(0, 10) >= today;
      // 기존 고객은 앞으로의 일정만 반영 (지난 일정으로 단계·예약을 되돌리지 않음), 같은 시각 같은 단계가 이미 있으면 그대로
      const same = evs.some(e => e.dt === cur && e.stage === String(c['상담단계'] || ''));
      const better = !same && pickFuture && (!cur || isNaN(curT) || curT < now || pick.t <= curT);
      if (better && (cur !== pick.dt || String(c['상담단계'] || '') !== pick.stage)) { c['다음예약일시'] = pick.dt; c['상담단계'] = pick.stage; c['수정일'] = new Date(now + 9 * 3600e3).toISOString().replace('T', ' ').slice(0, 16); c._u = now; upd++; }
    } else {
      list.push({ id: 'u' + now.toString(36) + Math.random().toString(36).slice(2, 7), '고객명': name, '상담단계': pick.stage, '다음예약일시': pick.dt,
        '메모': '네이버 캘린더 일정에서 가져옴', '등록일': new Date(now + 9 * 3600e3).toISOString().replace('T', ' ').slice(0, 16), '수정일': new Date(now + 9 * 3600e3).toISOString().replace('T', ' ').slice(0, 16), _u: now });
      add++;
    }
    evs.forEach(e => { imp[e.key] = e.dt + '|' + e.stage; });
  }
  Object.keys(imp).forEach(k => { const d = Date.parse(k.split('@').pop()); if (!isNaN(d) && d < now - 60 * 864e5) delete imp[k]; });
  await _csSet({ [CS_IMP_KEY]: imp });
  if (upd || add) await vaultPut('customers', list);
  return (upd || add) ? `네이버 상담 일정 → 고객 예약 ${upd ? '바뀜 ' + upd : ''}${upd && add ? ' · ' : ''}${add ? '새 고객 ' + add : ''}` : '';
}

// 📞 고객의 '다음 상담 예약'(웹 워크스페이스의 상담 일정, 구글 캘린더와 이어진 것 포함) → 네이버 캘린더
//   고객마다 네이버 일정 하나(UID sdh-appt-고객id). 네이버에서 시간을 옮기면 고객의 다음예약일시도 바뀜(→ 고객 동기화로 웹까지).
//   네이버에서 지우면 그 예약 시간이 바뀌기 전까지 다시 만들지 않음.
const CS_APPT_KEY = 'calsync_appt';
function _csApptDt(v) { const s = String(v || '').replace('T', ' ').trim(); const m = s.match(/^(\d{4}-\d{2}-\d{2})(?:\s+(\d{1,2}):(\d{2}))?/); return m ? { date: m[1], time: m[2] ? m[2].padStart(2, '0') + ':' + m[3] : '' } : null; }
function _csApptEv(c, opt) {
  const d = _csApptDt(c['다음예약일시']); if (!d) return null;
  const name = String(c['고객명'] || '고객'), st = String(c['상담단계'] || '').trim();
  const shown = opt && opt.hideName ? _csMask(name) : name;
  return { id: 'appt-' + c.id, date: d.date, time: d.time, title: st ? `[${st}] ${shown}` : `${shown} 상담`, type: '상담', memo: '' };   // 일정 외 정보(연락처 등)는 보내지 않음
}
async function _csApptPass(cal, auth, opt, nAll) {
  if (typeof vaultGet !== 'function') return '';
  const list = await vaultGet('customers');
  if (!Array.isArray(list)) return '';
  const am = (await _csGet([CS_APPT_KEY]))[CS_APPT_KEY] || {};
  const remote = new Map();
  const others = new Set();
  (nAll || await _csNaverList(cal, auth)).forEach(x => { const m = /^sdh-appt-(.+)$/.exec(x.uid || ''); if (m) remote.set(m[1], x); else others.add(_csPersonOf(x) + '|' + x.date + '|' + (x.time || '')); });
  const mine = new Map(list.filter(c => c && c.id).map(c => [String(c.id), c]));
  let up = 0, mv = 0, del = 0, custChanged = false;
  for (const [cid, c] of mine) {
    const ev = _csApptEv(c, opt);
    const inWin = ev && _csInWindow(ev.date);
    const r = remote.get(cid), prev = am[cid];
    const cur = ev ? ev.date + ' ' + ev.time : '';
    const shown = inWin && others.has(String(c['고객명'] || '').replace(/\s+/g, '') + '|' + ev.date + '|' + (ev.time || ''));   // 구글 연동 캘린더 등으로 네이버에 이미 보임
    if (!inWin || shown) { if (r) { await _csNaverDel(r.href, auth); del++; } delete am[cid]; continue; }
    if (r && prev && prev.s === cur && (r.date + ' ' + r.time) !== cur) {   // 네이버에서 시간을 옮김 → 고객 예약 시간 바꿈
      c['다음예약일시'] = r.date + (r.time ? ' ' + r.time : ''); c._u = Date.now();
      am[cid] = { s: r.date + ' ' + r.time, sig: '' }; mv++; custChanged = true; continue;
    }
    if (!r && prev && prev.s === cur) continue;                       // 네이버에서 지움 → 예약 시간이 바뀌기 전엔 다시 안 만듦
    const sig = _csSig(ev);
    if (r && prev && prev.sig === sig && (r.date + ' ' + r.time) === cur) continue;
    const res = await _csNaverPut(cal, auth, ev, r ? { n: r.href, ne: r.etag } : null, null);
    am[cid] = { s: cur, sig, h: res.href }; up++;
  }
  for (const [cid, r] of remote) if (!mine.has(cid)) { await _csNaverDel(r.href, auth); delete am[cid]; del++; }
  Object.keys(am).forEach(cid => { if (!mine.has(cid)) delete am[cid]; });
  await _csSet({ [CS_APPT_KEY]: am });
  if (custChanged) await vaultPut('customers', list);
  return (up || mv || del) ? `상담예약 ↑${up}${mv ? ' ↓' + mv : ''}${del ? ' ✕' + del : ''}` : '';
}

// ══════════════ 구글 캘린더 (웹 워크스페이스에 연동한 구글 계정) ══════════════
//   구글 캘린더를 가운데에 둠: PC ↔ 구글 ↔ (네이버가 자체 구글 연동으로 보여 줌, 웹도 구글과 연동)
//   토큰은 웹 워크스페이스의 구글 연동(서버에 저장된 갱신 토큰)으로 받음 — 이 PC 에 비밀번호를 두지 않음
const CS_GFN = 'https://asia-northeast3-ympaint-86457.cloudfunctions.net/gcalToken';
const CS_GCAL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
async function _csGToken(owner, force) {
  const k = 'gcal_tok', cur = (await _csGet([k]))[k];
  if (!force && cur && cur.o === owner && cur.exp > Date.now() + 60000) return cur.t;
  const r = await _csTFetch(CS_GFN, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: owner }) });
  if (r.status === 404 || r.status === 401) { const e = new Error('구글 연동이 필요합니다 — 웹 워크스페이스 사이드바 🔗 Google 패널에서 구글 계정을 (다시) 연동해 주세요'); e.fatal = true; throw e; }
  if (!r.ok) throw new Error('구글 토큰 받기 실패 (' + r.status + ')');
  const d = await r.json();
  await _csSet({ [k]: { o: owner, t: d.access_token, exp: Date.now() + (d.expires_in || 3600) * 1000 } });
  return d.access_token;
}
async function _csG(owner, url, opt) {
  for (let i = 0; i < 2; i++) {
    const t = await _csGToken(owner, i > 0);
    const r = await _csTFetch(url, Object.assign({}, opt, { headers: Object.assign({ Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, (opt || {}).headers || {}) }));
    if (r.status === 401 && i === 0) continue;
    return r;
  }
}
function _csGTime(st) {   // 구글 시작 시각 → 한국 날짜·시간
  if (!st) return null;
  if (st.date) return { date: st.date, time: '' };
  const t = Date.parse(st.dateTime); if (isNaN(t)) return null;
  const k = new Date(t + 9 * 3600e3).toISOString();
  return { date: k.slice(0, 10), time: k.slice(11, 16) };
}
async function _csGList(owner) {
  const lo = new Date(Date.now() - 60 * 864e5).toISOString(), hi = new Date(Date.now() + 365 * 864e5).toISOString();
  const out = []; let page = '';
  for (let i = 0; i < 10; i++) {
    const u = `${CS_GCAL}?singleEvents=true&maxResults=2500&timeMin=${encodeURIComponent(lo)}&timeMax=${encodeURIComponent(hi)}${page ? '&pageToken=' + encodeURIComponent(page) : ''}`;
    const r = await _csG(owner, u, { method: 'GET' });
    if (r.status === 403) { const e = new Error('구글 캘린더 읽기 권한이 없습니다 — 웹 워크스페이스에서 구글을 다시 연동해 주세요'); e.fatal = true; throw e; }
    if (!r.ok) throw new Error('구글 캘린더 읽기 실패 (' + r.status + ')');
    const d = await r.json();
    (d.items || []).forEach(x => out.push(x));
    if (!d.nextPageToken) break; page = d.nextPageToken;
  }
  return out;
}
function _csGBody(e, opt) {
  const t = _csOutTitle(e, opt), b = { summary: t, description: String(e.memo || ''), extendedProperties: { private: { sdh_id: String(e.id) } } };
  if (e.time) {
    const [h, m] = e.time.split(':').map(Number);
    const end = new Date(Date.UTC(+e.date.slice(0, 4), +e.date.slice(5, 7) - 1, +e.date.slice(8, 10), h + 1, m)).toISOString();
    b.start = { dateTime: `${e.date}T${e.time}:00`, timeZone: 'Asia/Seoul' };
    b.end = { dateTime: `${end.slice(0, 10)}T${end.slice(11, 16)}:00`, timeZone: 'Asia/Seoul' };
  } else {
    const n = new Date(Date.UTC(+e.date.slice(0, 4), +e.date.slice(5, 7) - 1, +e.date.slice(8, 10) + 1)).toISOString().slice(0, 10);
    b.start = { date: e.date }; b.end = { date: n };
  }
  return b;
}
function _csGooglePass(events, map, tomb, owner, opt, skip) {
  const byGev = {}; events.forEach(e => { if (e.gev) byGev[e.gev] = e.id; });   // 웹이 구글에서 가져온 일정 = 같은 구글 일정 → 짝으로
  return _csSyncSide(events, map, tomb, {
    key: 'g',
    list: async () => (await _csGList(owner)).filter(x => x.status !== 'cancelled').map(x => {
      const w = _csGTime(x.start); if (!w) return null;
      const pp = (x.extendedProperties && x.extendedProperties.private) || {};
      if (pp.crm_customer_id) return null;   // 웹이 올린 고객 상담 예약 — PC 에서는 📞 예약으로 이미 보임
      const ev = { title: String(x.summary || '(제목 없음)'), date: w.date, time: w.time, memo: String(x.description || ''), type: /상담|1차|2차|가설계|TA|보장분석/.test(x.summary || '') ? '상담' : '기타', done: false, gev: x.id };
      if (!pp.sdh_id && skip(Object.assign({ uid: x.id + '@google.com' }, ev))) return null;
      const fromN = pp.naver_uid ? 'n:' + String(pp.naver_uid).replace(/[^\w.-]/g, '').slice(-40) : '';
      return { id: x.id, ro: !!x.recurringEventId, extId: pp.sdh_id || fromN || byGev[x.id] || 'g:' + x.id, ev, updatedAt: Date.parse(x.updated) || 0 };
    }).filter(Boolean),
    put: async (e, r) => {
      if (!r && (e.gev || /^n:.*google/i.test(e.id))) return null;   // 원래 구글에서 온 일정(네이버의 구글 연동 캘린더로 들어온 것 포함) — 새로 만들지 않음
      const res = await _csG(owner, r ? `${CS_GCAL}/${encodeURIComponent(r.id)}` : CS_GCAL, { method: r ? 'PATCH' : 'POST', body: JSON.stringify(_csGBody(e, opt)) });
      if (res.status === 404 && r) return null;
      if (!res.ok) throw new Error('구글 캘린더 저장 실패 (' + res.status + ')');
      const d = await res.json(); if (!e.gev) e.gev = d.id;
      return { id: d.id, mut: true };
    },
    del: async r => { const res = await _csG(owner, `${CS_GCAL}/${encodeURIComponent(r.id)}`, { method: 'DELETE' }); if (!res.ok && res.status !== 404 && res.status !== 410) throw new Error('구글 일정 삭제 실패 (' + res.status + ')'); },
    view: e => Object.assign({}, e, { title: _csOutTitle(e, opt) }),
    pick: (ev, e) => ({ title: e && ev.title === _csOutTitle(e, opt) ? e.title : ev.title, date: ev.date, time: ev.time, memo: ev.memo, type: e && e.type || ev.type, done: e ? e.done : false, gev: ev.gev }),
    inScope: e => _csInWindow(e.date),
    newId: r => 'g:' + r.id
  });
}

// ══════════════ 네이버 ↔ 구글 캘린더 다리 ══════════════
//   ① 네이버에서 직접 만든 일정 → 구글 기본 캘린더 (→ 웹 워크스페이스가 구글에서 가져감)
//   ② 구글 일정(내 기본 캘린더 + 일정 내용을 볼 수 있게 공유받은 다른 사람 캘린더) → 네이버 (네이버에 같은 일정이 이미 보이면 건너뜀)
//   양쪽에서 고치거나 지우면 반대쪽도 따라감. 다른 사람 캘린더 일정은 네이버에서 보기만.
//   웹이 올린 고객 상담 예약(구글의 crm 일정)은 '상담예약'(고객 → 네이버)이 따로 맞춤.
const CS_GN_KEY = 'calsync_gn';
const _gnSig = e => JSON.stringify([String(e.title || '').trim(), e.date || '', e.time || '', String(e.memo || '').trim()]);
const _gnWin = d => { const t = Date.parse(d); return !isNaN(t) && t > Date.now() - 55 * 864e5 && t < Date.now() + 170 * 864e5; };
async function _csGListCal(owner, calId) {
  const lo = new Date(Date.now() - 60 * 864e5).toISOString(), hi = new Date(Date.now() + 365 * 864e5).toISOString();
  const out = []; let page = '';
  for (let i = 0; i < 10; i++) {
    const r = await _csG(owner, `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calId)}/events?singleEvents=true&maxResults=2500&timeMin=${encodeURIComponent(lo)}&timeMax=${encodeURIComponent(hi)}${page ? '&pageToken=' + encodeURIComponent(page) : ''}`, { method: 'GET' });
    if (!r.ok) { if (calId === 'primary') throw new Error('구글 캘린더 읽기 실패 (' + r.status + ')'); return null; }
    const d = await r.json(); (d.items || []).forEach(x => out.push(x));
    if (!d.nextPageToken) break; page = d.nextPageToken;
  }
  return out;
}
async function _csBridge(owner, cal, auth, nAll) {
  const gm = (await _csGet([CS_GN_KEY]))[CS_GN_KEY] || {};
  const fails = []; let toG = 0, toN = 0, upG = 0, upN = 0, del = 0;
  // 구글 일정 모으기
  const gl = [], gOk = new Set(['primary']);
  const prim = await _csGListCal(owner, 'primary');
  prim.forEach(x => gl.push({ x, calId: 'primary', mine: true }));
  try {
    const cl = await (await _csG(owner, 'https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=250', { method: 'GET' })).json();
    for (const c of (cl.items || [])) {
      if (c.primary || !/^(reader|writer|owner)$/.test(c.accessRole || '') || /holiday|#contacts@|addressbook/.test(c.id)) continue;
      const items = await _csGListCal(owner, c.id); if (!items) continue; gOk.add(c.id);
      const who = String(c.summaryOverride || c.summary || '').split('@')[0].slice(0, 12);
      items.forEach(x => gl.push({ x, calId: c.id, mine: false, who }));
    }
  } catch (e) {}
  const G = new Map();
  gl.forEach(({ x, calId, mine, who }) => {
    if (x.status === 'cancelled') return;
    const w = _csGTime(x.start); if (!w) return;
    const pp = (x.extendedProperties && x.extendedProperties.private) || {};
    if (pp.crm_customer_id) return;
    const title = (who ? `(${who}) ` : '') + String(x.summary || '(제목 없음)');
    G.set(calId + '|' + x.id, { id: x.id, calId, mine: mine && !x.recurringEventId, sdh: pp.sdh_id || '', nu: pp.naver_uid || '', ev: { title, date: w.date, time: w.time, memo: String(x.description || '') } });
  });
  // 네이버 일정
  const N = new Map(); nAll.forEach(x => { if (x.uid && !x.ro) N.set(x.uid, x); });
  // 네이버에서 하나도 못 읽었는데 전에 맞춘 짝이 있으면 = 읽기 실패로 보고 멈춤 (지운 걸로 착각해 구글 일정을 지우지 않도록)
  if (!N.size && Object.keys(gm).some(k => gm[k].h || k.startsWith('n|'))) throw new Error('네이버 일정을 읽지 못해 이번에는 건너뜁니다 (지우기 보류) — 🟢 네이버 연결 확인 결과를 알려 주세요');
  const okCals = nAll.okCals || [cal], calOf = h => okCals.find(c => String(h || '').startsWith(c)) || '';
  const shown = new Set(nAll.map(x => _csPersonOf(x) + '|' + x.date + '|' + (x.time || '')));
  const gByNu = new Map(), gBySdh = new Map();
  G.forEach(g => { if (g.calId !== 'primary') return; if (g.nu) gByNu.set(g.nu, g); if (g.sdh) gBySdh.set(g.sdh, g); });
  const nEv = x => ({ title: x.title, date: x.date, time: x.time, memo: x.memo });
  const gPatch = async (g, ev) => { const r = await _csG(owner, `${CS_GCAL}/${encodeURIComponent(g.id)}`, { method: 'PATCH', body: JSON.stringify(Object.assign(_csGBody(Object.assign({ id: g.sdh || '' }, ev), null), g.sdh ? {} : { extendedProperties: { private: g.nu ? { naver_uid: g.nu } : {} } })) }); if (!r.ok) throw new Error('구글 일정 고치기 실패 (' + r.status + ')'); };
  const gDel = async id => { const r = await _csG(owner, `${CS_GCAL}/${encodeURIComponent(id)}`, { method: 'DELETE' }); if (!r.ok && r.status !== 404 && r.status !== 410) throw new Error('구글 일정 삭제 실패 (' + r.status + ')'); };
  const nPut = async (id, ev, link) => { const res = await _csNaverPut(cal, auth, Object.assign({ id }, ev, { type: '기타' }), link, null); if (!res) throw new Error('네이버에 쓸 수 있는 캘린더가 없음'); return res; };
  const seenN = new Set(), seenG = new Set();
  // ① 네이버에서 만든 일정 → 구글
  for (const [uid, x] of N) {
    if (/^sdh-/.test(uid) || /@google\.com$/i.test(uid) || x.rrule || x.rid) continue;
    const k = 'n|' + uid, m = gm[k]; seenN.add(k);
    if (!m && _csParseConsult(x.title)) continue;   // 상담 일정 → 고객 예약으로 받아 옴 (구글엔 웹이 고객 예약으로 올림)
    if (!_gnWin(x.date) && !m) continue;
    try {
      // 예전(네이버 직접 동기화)에 PC 로 들어와 구글에 올라간 같은 일정도 짝으로
      const g = gByNu.get(uid) || gBySdh.get('n:' + uid.replace(/[^\w.-]/g, '').slice(-40)) || (m && m.g ? G.get('primary|' + m.g) : null);
      const sn = _gnSig(nEv(x));
      if (!g) {
        if (m && m.g && m.sn === sn) { await _csNaverDel(x.href, auth); delete gm[k]; del++; continue; }   // 구글(웹)에서 지움 → 네이버도
        const body = _csGBody(Object.assign({ id: '' }, nEv(x)), null); body.extendedProperties = { private: { naver_uid: uid } };
        const r = await _csG(owner, CS_GCAL, { method: 'POST', body: JSON.stringify(body) });
        if (!r.ok) throw new Error('구글에 일정 만들기 실패 (' + r.status + ')');
        const d = await r.json(); gm[k] = { g: d.id, sn, sg: sn, d: x.date, c: calOf(x.href) }; toG++; continue;
      }
      seenG.add('primary|' + g.id);
      const sg = _gnSig(g.ev);
      if (!m) { gm[k] = { g: g.id, sn, sg, d: x.date, c: calOf(x.href) }; continue; }
      if (sn !== m.sn && sg === m.sg) { await gPatch(g, nEv(x)); gm[k] = { g: g.id, sn, sg: sn, d: x.date }; upG++; }
      else if (sg !== m.sg && sn === m.sn) { const res = await nPut(uid.replace(/^sdh-/, ''), g.ev, { n: x.href, ne: x.etag }); gm[k] = { g: g.id, sn: sg, sg, d: g.ev.date }; upN++; void res; }
      else if (sg !== m.sg && sn !== m.sn) { await gPatch(g, nEv(x)); gm[k] = { g: g.id, sn, sg: sn, d: x.date }; upG++; }
    } catch (e) { fails.push(e.message || String(e)); }
  }
  // ② 구글 일정 → 네이버
  for (const [gk, g] of G) {
    if (g.nu || seenG.has(gk)) continue;
    const k = 'g|' + gk, m = gm[k];
    const target = g.sdh ? 'sdh-' + g.sdh : 'sdh-g-' + String(g.id).replace(/[^A-Za-z0-9-]/g, '-').slice(-60);
    const x = N.get(target), sg = _gnSig(g.ev);
    if (!_gnWin(g.ev.date) && !m && !x) continue;
    try {
      if (!x) {
        if (m && m.h) {   // 네이버에서 지움
          if (m.sg === sg && g.mine) { await gDel(g.id); delete gm[k]; del++; }
          else if (m.sg === sg) { gm[k] = Object.assign(m, { h: '' , off: 1 }); }
          else { const res = await nPut(target.slice(4), g.ev, null); gm[k] = { h: res.href, sg, sn: sg, d: g.ev.date }; toN++; }
          continue;
        }
        if (m && m.off && m.sg === sg) continue;
        if (shown.has(_csPersonOf(g.ev) + '|' + g.ev.date + '|' + (g.ev.time || ''))) { gm[k] = { skip: 1, sg }; continue; }   // 네이버에 이미 보임(구글 연동 캘린더 등)
        const res = await nPut(target.slice(4), g.ev, null); gm[k] = { h: res.href, sg, sn: sg, d: g.ev.date }; toN++; continue;
      }
      const sn = _gnSig(nEv(x));
      if (!m || !m.h) { if (sn !== sg) { await nPut(target.slice(4), g.ev, { n: x.href, ne: x.etag }); upN++; } gm[k] = { h: x.href, sg, sn: sg, d: g.ev.date }; continue; }
      if (sg !== m.sg) { await nPut(target.slice(4), g.ev, { n: x.href, ne: x.etag }); gm[k] = { h: x.href, sg, sn: sg, d: g.ev.date }; upN++; }
      else if (sn !== m.sn && g.mine) { await gPatch(g, nEv(x)); gm[k] = { h: x.href, sg: sn, sn, d: x.date }; upG++; }
    } catch (e) { fails.push(e.message || String(e)); }
  }
  // ③ 사라진 짝 정리 (기간 안에서만 — 기간 밖은 목록에 안 나올 뿐)
  for (const k of Object.keys(gm)) {
    const m = gm[k];
    try {
      if (k.startsWith('g|') && !G.has(k.slice(2)) && gOk.has(k.slice(2).split('|')[0])) {
        if (m.h && m.d && _gnWin(m.d)) { await _csNaverDel(m.h, auth); del++; }
        if (!m.d || _gnWin(m.d)) delete gm[k];
      } else if (k.startsWith('n|') && !seenN.has(k) && (!m.c || okCals.includes(m.c))) {
        if (m.g && m.d && _gnWin(m.d)) { await gDel(m.g); del++; }   // 네이버에서 지움 → 구글(→웹)도
        if (!m.d || _gnWin(m.d)) delete gm[k];
      }
    } catch (e) { fails.push(e.message || String(e)); }
  }
  await _csSet({ [CS_GN_KEY]: gm });
  const parts = [];
  if (toG || upG) parts.push(`네이버→구글 ${toG + upG}`);
  if (toN || upN) parts.push(`구글→네이버 ${toN + upN}`);
  if (del) parts.push(`삭제 ${del}`);
  return { text: parts.join(' · ') || '바뀐 것 없음', fails, toGoogle: toG + upG + del };
}

// ══════════════ 한 번 맞추기 ══════════════
// 한 쪽(웹 또는 네이버)과 금고 일정을 맞춘다. side 객체가 그 쪽의 읽기/쓰기를 맡는다.
async function _csSyncSide(events, map, tomb, side) {
  const L = side.key, H = side.key + 'h';   // map 필드: 짝 id, 맞춘 내용
  const remote = await side.list();
  const byId = new Map(remote.map(x => [x.id, x]));          // 원격 문서 id/href → 항목
  const byExt = new Map(remote.filter(x => x.extId).map(x => [x.extId, x]));
  const evMap = new Map(events.map(e => [e.id, e]));
  let pushed = 0, pulled = 0, removed = 0, changed = false;
  const usedRemote = new Set(), fails = [];
  // ① 이쪽 일정 기준
  for (const e of events.slice()) {
    const lk = map[e.id] = map[e.id] || {};
    let r = lk[L] ? byId.get(lk[L]) : null;
    if (!r) r = byExt.get(e.id) || null;                       // 다른 PC 가 올린 같은 일정
    if (r) usedRemote.add(r.id);
    if (!r && lk[L]) {                                           // 짝이 원격에서 지워짐
      if (side.inScope(e) && lk[H] === _csSig(side.view ? side.view(e) : e)) { events.splice(events.indexOf(e), 1); evMap.delete(e.id); delete lk[L]; delete lk[H]; removed++; changed = true; continue; }
      delete lk[L];                                              // 이쪽이 그 뒤 고쳤으면 다시 올림
    }
    if (!r) {
      if (!side.inScope(e)) continue;
      let res; try { res = await side.put(e, null); } catch (err) { if (err.fatal) throw err; fails.push(err.message || String(err)); continue; }
      if (!res) continue;
      if (res.mut) changed = true;
      lk[L] = res.id; if (res.etag !== undefined) lk.ne = res.etag; lk[H] = _csSig(side.view ? side.view(e) : e); pushed++; continue;
    }
    lk[L] = r.id; if (r.etag !== undefined && !lk.ne) lk.ne = r.etag;
    const rs = _csSig(r.ev), es = _csSig(side.view ? side.view(e) : e);
    if (rs === es) { lk[H] = es; if (r.etag !== undefined) lk.ne = r.etag; continue; }
    const extChanged = lk[H] ? es !== lk[H] : null, remChanged = lk[H] ? rs !== lk[H] : null;
    let pushIt;
    if (r.ro) pushIt = false;                                   // 읽기 전용(반복 일정 등) — 네이버 쪽이 기준
    else if (extChanged === null) pushIt = (e._u || 0) > (r.updatedAt || 0);   // 처음 맞추는 짝: 더 최근 것
    else if (extChanged && !remChanged) pushIt = true;
    else if (!extChanged && remChanged) pushIt = false;
    else pushIt = (e._u || 0) > (r.updatedAt || 0);
    if (pushIt) { let res; try { res = await side.put(e, r); } catch (err) { if (err.fatal) throw err; fails.push(err.message || String(err)); continue; } if (!res) continue; if (res.mut) changed = true; lk[L] = res.id; if (res.etag !== undefined) lk.ne = res.etag; lk[H] = es; pushed++; }
    else { Object.assign(e, side.pick(r.ev, e)); lk[H] = rs; if (r.etag !== undefined) lk.ne = r.etag; pulled++; changed = true; }
  }
  // ② 이쪽에서 지운 일정 → 원격도 지움
  for (const id of Object.keys(map)) {
    if (evMap.has(id) || !map[id][L]) continue;
    // 이 PC 에서 짝을 맺었던 일정이 이제 없음 = 이쪽에서 지움 (다른 PC 에서 지운 것도 폴더 동기화로 여기 반영됨)
    const r = byId.get(map[id][L]);
    if (r) { if (!r.ro) { try { await side.del(r); removed++; } catch (err) { fails.push(err.message || String(err)); continue; } } usedRemote.add(r.id); }
    delete map[id][L]; delete map[id][H]; delete map[id].ne;
  }
  // ③ 원격에만 있는 일정 → 이쪽으로
  for (const r of remote) {
    if (usedRemote.has(r.id)) continue;
    const id = r.extId || side.newId(r);
    if (evMap.has(id)) continue;
    if (tomb[id]) { if (!r.ro) { await side.del(r); removed++; } continue; }   // 이쪽에서 이미 지운 일정
    const e = Object.assign({ id, customerName: '', created: Date.now() }, side.pick(r.ev));
    events.push(e); evMap.set(id, e);
    map[id] = Object.assign(map[id] || {}, { [L]: r.id, [H]: _csSig(r.ev) }); if (r.etag !== undefined) map[id].ne = r.etag;
    pulled++; changed = true;
  }
  return { pushed, pulled, removed, changed, fails };
}

function _csWebPass(events, map, tomb, ws) {
  return _csSyncSide(events, map, tomb, {
    key: 'w',
    list: async () => (await _csWebList(ws.ids)).map(d => ({ id: d._id, extId: d.source === 'ext' && d.ext_id ? d.ext_id : 'w:' + d._id, ev: _csFromWeb(d), updatedAt: d.updated_at || 0, src: d.source, gev: d.google_event_id || '' })),
    put: async (e, r) => ({ id: await _csWebPut(r ? r.id : '', _csToWeb(e, ws.owner)) }),
    del: async r => { if (r && r.gev) await _csGcalIgnore(ws.owner, r.gev); return _csWebDel(r.id); },
    view: e => Object.assign({}, e, { title: String(e.title || e.customerName || e.type || '일정') }),
    pick: ev => ev,
    inScope: () => true,
    ownedRemote: r => !!(r && r.src === 'ext'),
    newId: r => 'w:' + r.id
  });
}

async function csSync(opt) {
  opt = opt || {};
  if (_csBusy) return null;
  const o = await csOptions();
  if (!o.web && !o.naver) return null;
  if (typeof vaultIsUnlocked !== 'function' || !vaultIsUnlocked()) { if (opt.interactive) throw new Error('금고가 잠겨 있습니다 — PIN 을 먼저 입력하세요'); return null; }
  // 다른 곳(워크스페이스 창·백그라운드)이 지금 맞추는 중이면 건너뜀 — 같은 일정이 두 번 올라가지 않게 (직접 누른 경우는 잠깐 기다림)
  for (let i = 0; ; i++) {
    const lk = (await _csGet(['calsync_lock']))['calsync_lock'];
    if (!(lk && lk.by !== _csMe && Date.now() - lk.at < 120000)) break;
    if (!opt.interactive || i >= 20) return null;
    await new Promise(r => setTimeout(r, 500));
  }
  await _csSet({ calsync_lock: { by: _csMe, at: Date.now() } });
  _csBusy = true;
  const report = [];
  try { return await _csSyncRun(opt, o, report); }
  catch (e) {   // 어디서 멈췄는지 화면(설정 → 캘린더 동기화)에 보이도록
    const m = String((e && e.message) || e);
    await _csSetState(Object.assign({}, o.web ? { webErr: m } : {}, o.naver ? { naverErr: m } : {}));
    if (opt.interactive && typeof showToast === 'function') showToast('🔄 동기화 실패: ' + m);
    return ['실패: ' + m];
  } finally {
    _csBusy = false;
    try { const cur = (await _csGet(['calsync_lock']))['calsync_lock']; if (cur && cur.by === _csMe) await new Promise(r => chrome.storage.local.remove('calsync_lock', () => r())); } catch (e) {}
  }
}
// 🔗 같은 일정 하나로 — 같은 이름(고객 이름, 없으면 제목에서 '[..]·님·상담' 등을 뺀 이름) + 같은 날짜·시각
//   남길 일정: 다른 곳(웹·네이버)과 더 많이 이어진 것 → 먼저 만든 것. 메모는 합치고 비어 있는 칸은 채움.
//   뺀 일정은 이 PC 에서 지워지고, 다음 단계(②)에서 그 짝인 웹·네이버 일정도 지워진다.
// 📋 일정 제목에서 고객 이름·상담 단계 읽기 (다른 사람이 네이버에 넣어 둔 상담 일정 형식)
//   [단계] 이름 · [TA] 윤문한 · 1시 20분 최가은 1차 · 6시 반 신지예 1차 · 12시 황옥 1차 · 김해진님 대면 일정 · 홍길동 2차 상담
function _csParseConsult(title) {
  let t = String(title || '').trim(); if (!t) return null;
  let stage = '';
  const br = t.match(/^\s*\[([^\]]{1,10})\]\s*/); if (br) { stage = br[1].trim(); t = t.slice(br[0].length); }
  t = t.replace(/^(오전|오후)?\s*\d{1,2}\s*시(\s*(\d{1,2}\s*분|반))?\s*/, '').replace(/^\d{1,2}:\d{2}\s*/, '');
  const st = t.match(/\s(\d+\s*차|가설계|보장분석|TA|대면|청약|재상담)(\s*(상담|미팅|일정))?\s*$/i);
  if (st) { stage = stage || st[1].replace(/\s+/g, ''); t = t.slice(0, st.index); }
  else if (/\s*(대면|상담|미팅|통화|방문)\s*(일정)?\s*$/.test(t)) { const m = t.match(/\s*(대면|상담|미팅|통화|방문)\s*(일정)?\s*$/); if (!stage && m[1] === '대면') stage = '대면'; t = t.slice(0, m.index); }
  t = t.replace(/님\s*$/, '').trim();
  if (!/^[가-힣]{2,4}\d?$/.test(t.replace(/\s+/g, ''))) return null;   // 사람 이름처럼 보일 때만
  if (!stage) return null;                                              // 상담 단계가 보이는 일정만 상담으로
  return { name: t.replace(/\s+/g, ''), stage };
}
function _csPersonOf(e) {
  const n = String(e.customerName || '').replace(/\s+/g, '');
  if (n) return n;
  const pc = _csParseConsult(e.title); if (pc) return pc.name;
  return String(e.title || '').replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').replace(/님|고객|상담|통화|전화|미팅|방문|예약|\d+\s*차/g, ' ').replace(/[^0-9A-Za-z가-힣]/g, '');
}
function _csDedupe(events, map) {
  const groups = new Map();
  events.forEach(e => {
    const who = _csPersonOf(e); if (!who || !e.date) return;
    const k = who + '|' + e.date + '|' + (e.time || '');
    (groups.get(k) || groups.set(k, []).get(k)).push(e);
  });
  let removed = 0;
  groups.forEach(list => {
    if (list.length < 2) return;
    const links = e => Object.keys((map[e.id] || {})).reduce((a, x) => a + (x === 'g' ? 3 : x === 'w' || x === 'n' ? 1 : 0), 0);
    list.sort((a, b) => links(b) - links(a) || (a.created || 0) - (b.created || 0));
    const keep = list[0];
    list.slice(1).forEach(d => {
      ['customerName', 'customerId', 'type', 'time'].forEach(f => { if (!keep[f] && d[f]) keep[f] = d[f]; });
      const m1 = String(keep.memo || '').trim(), m2 = String(d.memo || '').trim();
      if (m2 && !m1.includes(m2)) keep.memo = m1 ? m1 + '\n' + m2 : m2;
      if (d.done) keep.done = true;
      events.splice(events.indexOf(d), 1); removed++;
    });
  });
  return removed;
}
async function _csSyncRun(opt, o, report) {
  {
    const events = await vaultGet('events');
    const map = (await _csGet([CS_KEYS.map]))[CS_KEYS.map] || {};
    const tomb = (((await _csGet(['vault_tomb']))['vault_tomb']) || {}).events || {};
    let changed = false;
    const dup = _csDedupe(events, map);
    if (dup) { changed = true; report.push(`같은 일정 ${dup}개 합침`); }
    let webSide = null, wr = null;
    if (o.web) {
      try {
        webSide = await _csOwners();
        wr = await _csWebPass(events, map, tomb, webSide);
        changed = changed || wr.changed;
        await _csSetState({ webAt: Date.now(), webErr: '' });
      } catch (e) { await _csSetState({ webErr: String(e.message || e) }); report.push('웹 실패: ' + (e.message || e)); }
    }
    // ⚡ 구글·네이버는 무거움(캘린더 여러 개를 다 읽음) → 1분마다가 아니라: 직접 누를 때 · 일정/고객 예약이 바뀌었을 때 · 5분마다
    let heavySig = '';
    try {
      const cus = typeof vaultGet === 'function' ? (await vaultGet('customers') || []) : [];
      const raw = JSON.stringify([events.map(e => [e.id, e.title, e.date, e.time, e.memo, !!e.done]), cus.map(c => [c.id, c['고객명'], c['다음예약일시'], c['상담단계']])]);
      let h = 0; for (let i = 0; i < raw.length; i++) h = (h * 31 + raw.charCodeAt(i)) | 0; heavySig = raw.length + ':' + h;
    } catch (e) {}
    const hst = await csState();
    const heavy = !!opt.interactive || heavySig !== hst.heavySig || Date.now() - (hst.heavyAt || 0) > 5 * 60e3;
    if (heavy) await _csSetState({ heavyAt: Date.now(), heavySig });
    if (heavy && (o.google || o.naver) && webSide) {   // PC·웹 일정 ↔ 구글 (네이버는 구글을 거쳐 맞춤)
      try {
        const skip = await _csNaverDupFilter(events, map, true);
        const g = await _csGooglePass(events, map, tomb, webSide.owner, o, skip);
        changed = changed || g.changed;
        report.push(`구글 ↑${g.pushed} ↓${g.pulled}${g.removed ? ' ✕' + g.removed : ''}${g.fails.length ? ` (실패 ${g.fails.length}건: ${g.fails[0]})` : ''}`);
        if (g.changed || g.pushed) { try { const w2 = await _csWebPass(events, map, tomb, webSide); if (wr) ['pushed', 'pulled', 'removed'].forEach(k => { wr[k] += w2[k]; }); } catch (e) {} }   // 구글에서 들어온 변경을 웹에도 바로
        await _csSetState({ gAt: Date.now(), gErr: '' });
      } catch (e) { await _csSetState({ gErr: String(e.message || e) }); report.push('구글 실패: ' + (e.message || e)); }
    }
    if (heavy && o.naver) {   // 네이버 ↔ 구글 캘린더 (웹 워크스페이스는 구글과 연동되어 있음)
      try {
        const c = await _csNaverCred();
        if (!c && o.naverAuto) throw Object.assign(new Error('skip'), { skip: true });   // 네이버 계정을 아직 안 넣음 — 조용히 건너뜀
        if (!c) throw new Error(`🔑 비번에 '${CS_NAVER_LABEL}' 계정이 없습니다`);
        if (!webSide) throw new Error('웹 워크스페이스 계정을 먼저 확인해야 네이버를 구글과 맞출 수 있습니다');
        const cal = await _csNaverCalAny(c), auth = await _csAuthFor(c);
        let nAll = await _csNaverListAll(cal, auth);
        try { const im = await _csConsultImport(nAll); if (im) report.push(im); } catch (e) { report.push('네이버 상담 일정 받기 실패: ' + (e.message || e)); }
        try { const a = await _csApptPass(cal, auth, o, nAll); if (a) report.push(a); } catch (e) { report.push('네이버 상담예약 실패: ' + (e.message || e)); }
        nAll = await _csNaverListAll(cal, auth);
        const b = await _csBridge(webSide.owner, cal, auth, nAll);
        const nst = await csState();
        report.push(`네이버↔구글 ${b.text}${nst.naverRO ? ' (네이버에 쓸 수 있는 캘린더가 없어 구글→네이버는 못 함 — 네이버에서 새 캘린더를 만들어 주세요)' : ''}`);
        if (b.fails.length) report.push(`네이버↔구글 실패 ${b.fails.length}건: ${b.fails[0]}`);
        if (b.toGoogle && webSide) {   // 네이버에서 구글로 간 일정을 PC·웹에도 바로
          try { const g2 = await _csGooglePass(events, map, tomb, webSide.owner, o, await _csNaverDupFilter(events, map, true)); changed = changed || g2.changed; const w2 = await _csWebPass(events, map, tomb, webSide); if (wr) ['pushed', 'pulled', 'removed'].forEach(k => { wr[k] += w2[k]; }); } catch (e) {}
        }
        await _csSetState({ naverAt: Date.now(), naverErr: '' });
      } catch (e) { if (!e.skip) { await _csSetState({ naverErr: String(e.message || e) }); report.push('네이버 실패: ' + (e.message || e)); } }
    }
    if (wr) report.unshift(`웹 ↑${wr.pushed} ↓${wr.pulled}${wr.removed ? ' ✕' + wr.removed : ''}${wr.fails && wr.fails.length ? ` (저장 실패 ${wr.fails.length}건: ${wr.fails[0]})` : ''}`);
    await _csSet({ [CS_KEYS.map]: map });
    if (changed) { await vaultPut('events', events); try { document.dispatchEvent(new Event('calsync-pulled')); } catch (e) {} }
    if (opt.interactive && typeof showToast === 'function') showToast('🔄 ' + report.join(' · '));
    return report;
  }
}

// 자동: 일정을 저장하면 3초 뒤 · 화면이 열려 있는 동안 3분마다 · 금고를 열 때
let _csTimer = null;
// 🪙 화면에서는 자동 동기화를 하지 않고 백그라운드 한 곳에서만 (일정을 저장하면 백그라운드가 2.5초 뒤 바로 맞춤)
const _csInPage = typeof window !== 'undefined';
if (!_csInPage) {
document.addEventListener('vault-changed', e => { if (e.detail && e.detail.name === 'events' && !_csBusy) { clearTimeout(_csTimer); _csTimer = setTimeout(() => csSync({}), 3000); } });
document.addEventListener('vault-unlocked', () => setTimeout(() => csSync({}), 1500));
document.addEventListener('vault-synced', () => { clearTimeout(_csTimer); _csTimer = setTimeout(() => csSync({}), 2000); });
}
if (!_csInPage) setInterval(() => { if (document.visibilityState === 'visible') csSync({}); }, 600000);   // 🪙 2026-12-15 3분 → 10분 (매번 웹 일정 전체를 읽음)
