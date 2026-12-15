// ═══════════════════════════════════════════════════════════════════
// 🔑🌐 비번 동기화 — 확장 금고 'creds' ↔ 웹 워크스페이스 Firestore 'credentials' (양방향)
//
//   · 사용자가 켠 경우에만 (사용자 요청 2026-11-30). 한쪽에서 등록·수정·삭제하면 다른 쪽에도 반영.
//   · Firestore 에는 금고 PIN 으로 암호화해서 올린다 — 평문 칸(ID·비밀번호·생년월일·년월일·비고)은 비우고
//     enc:{iv,ct} 에 담음. 구분·보험사·순서는 목록·검색용이라 평문.
//   · 웹이 같은 PIN 으로 풀 수 있게 금고 설정(salt·iter·check)을 'vault_meta/{계정}' 에 올린다.
//     웹 화면: 고객관리/claude/public/js/jmin-credlock.js (PIN 을 넣으면 그 창에서만 풀림)
//   · 웹에 남아 있던 평문 비번은 동기화할 때 암호화로 바꿔 다시 쓴다.
//   · 짝 찾기: 웹 문서 ext_id = 확장 doc_id. 처음 맞출 때는 보험사·ID·비번이 같으면 같은 것으로 봄
//     (비번이 다르면 둘 다 남김 — 어느 쪽이 맞는지 모르므로 지우지 않음).
//   · PC 별 기록 chrome.storage.local 'credsync_map' { <doc_id>: { w: 웹문서id, h: 맞춘내용 } }
// ═══════════════════════════════════════════════════════════════════
const CRS_KEYS = { map: 'credsync_map', opt: 'credsync_opt', state: 'credsync_state' };
const CRS_FS = 'https://firestore.googleapis.com/v1/projects/ympaint-86457/databases/(default)/documents';
const CRS_FS_KEY = 'AIzaSyDdXNSnNwsAX_kCzbbfOa8p0iYRDpQR2VU';   // 웹 앱 공개 키 (firebase-init.js 와 같음)
const CRS_SECRET = ['ID', '비밀번호', '생년월일', '년월일', '비고'];
let _crsBusy = false, _crsTimer = null;

function _crsGet(keys) { return new Promise(r => { try { chrome.storage.local.get(keys, v => r(v || {})); } catch (e) { r({}); } }); }
function _crsSet(obj) { return new Promise(r => { try { chrome.storage.local.set(obj, () => r()); } catch (e) { r(); } }); }
async function crsOptions() { const o = (await _crsGet([CRS_KEYS.opt]))[CRS_KEYS.opt] || {}; return { web: !!o.web }; }
async function crsSetOptions(p) { const o = Object.assign(await crsOptions(), p); await _crsSet({ [CRS_KEYS.opt]: o }); return o; }
async function crsState() { return (await _crsGet([CRS_KEYS.state]))[CRS_KEYS.state] || {}; }
async function _crsSetState(p) { const s = Object.assign(await crsState(), p); await _crsSet({ [CRS_KEYS.state]: s }); try { document.dispatchEvent(new Event('credsync-state')); } catch (e) {} }

// 맞춰 볼 내용 — 이게 같으면 같은 계정 (확장 전용 '사이트' 칸은 빼고)
const _crsView = c => ({ 구분: String(c['구분'] || ''), 보험사: String(c['보험사'] || ''), ID: String(c['ID'] || ''), 비밀번호: String(c['비밀번호'] || ''),
  생년월일: String(c['생년월일'] || ''), 년월일: String(c['년월일'] || ''), 순서: Number(c['순서']) || 99, 비고: String(c['비고'] || '') });
const _crsSig = c => JSON.stringify(_crsView(c));
const _crsNorm = s => String(s || '').replace(/\s+/g, '').toLowerCase();

// ── Firestore REST ──
function _crsVal(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'object') { const f = {}; Object.keys(v).forEach(k => { f[k] = _crsVal(v[k]); }); return { mapValue: { fields: f } }; }
  return { stringValue: String(v) };
}
function _crsPlain(f) {
  const o = {};
  Object.keys(f || {}).forEach(k => {
    const v = f[k];
    o[k] = 'stringValue' in v ? v.stringValue : 'booleanValue' in v ? v.booleanValue : 'integerValue' in v ? Number(v.integerValue)
      : 'doubleValue' in v ? v.doubleValue : 'timestampValue' in v ? v.timestampValue : 'mapValue' in v ? _crsPlain(v.mapValue.fields) : null;
  });
  return o;
}
async function _crsFetch(url, opt) {
  const o = Object.assign({ headers: { 'Content-Type': 'application/json' } }, opt);
  let r = await fetch(url + (url.includes('?') ? '&' : '?') + 'key=' + CRS_FS_KEY, o);
  if (r.status === 403) r = await fetch(url, o);
  if (r.status === 404 && opt && opt.allow404) return null;
  if (!r.ok) throw new Error('웹 워크스페이스 응답 ' + r.status);
  return r.status === 204 ? null : r.json();
}
async function _crsOwners() {
  const ids = typeof _gcUserIds === 'function' ? await _gcUserIds() : [];
  if (!ids.length) throw new Error('웹 워크스페이스 계정을 모릅니다 — 확장에 로그인했는지 확인하세요');
  let owner = ids[0];
  for (const id of ids) {
    try { const r = await fetch(`${CRS_FS}/users/${encodeURIComponent(id)}?key=${CRS_FS_KEY}`); if (r.ok) { owner = id; break; } } catch (e) {}
  }
  return { owner, ids };
}
async function _crsPutDoc(path, data, id) {
  const f = {}; Object.keys(data).forEach(k => { f[k] = _crsVal(data[k]); });
  if (!id) return (await _crsFetch(`${CRS_FS}/${path}`, { method: 'POST', body: JSON.stringify({ fields: f }) })).name.split('/').pop();
  const mask = Object.keys(data).map(k => 'updateMask.fieldPaths=' + encodeURIComponent(k)).join('&');
  await _crsFetch(`${CRS_FS}/${path}/${encodeURIComponent(id)}?${mask}`, { method: 'PATCH', body: JSON.stringify({ fields: f }) });
  return id;
}

// ── 금고 설정을 웹에 — 웹이 같은 PIN 으로 키를 만들 수 있게 (PIN 자체는 올리지 않음) ──
async function _crsPushMeta(ws) {
  const meta = await vaultMeta();
  if (!meta || !meta.salt || !meta.check) throw new Error('금고 설정이 없습니다');
  const cur = await _crsFetch(`${CRS_FS}/vault_meta/${encodeURIComponent(ws.owner)}`, { allow404: true });
  const c = cur ? _crsPlain(cur.fields) : null;
  const same = c && c.salt === meta.salt && Number(c.iter) === Number(meta.iter || VAULT_ITER) && c.check && c.check.ct === meta.check.ct;
  if (!same) await _crsPutDoc('vault_meta', { salt: meta.salt, iter: Number(meta.iter || VAULT_ITER), check: { iv: meta.check.iv, ct: meta.check.ct }, updated_at: Date.now() }, ws.owner);
  return !same;   // true = PIN 이 바뀌었거나 처음 → 웹 비번을 모두 새 키로 다시 써야 함
}

async function _crsList(ids, key) {
  const res = await _crsFetch(CRS_FS + ':runQuery', { method: 'POST', body: JSON.stringify({ structuredQuery: {
    from: [{ collectionId: 'credentials' }],
    where: { fieldFilter: { field: { fieldPath: 'owner_id' }, op: 'IN', value: { arrayValue: { values: ids.slice(0, 10).map(_crsVal) } } } }
  } }) });
  const out = [];
  for (const x of (res || [])) {
    if (!x.document) continue;
    const d = _crsPlain(x.document.fields), id = x.document.name.split('/').pop();
    let ev = _crsView(d), locked = false;
    if (d.enc && d.enc.ct) {
      try { Object.assign(ev, _crsView(Object.assign({}, d, JSON.parse(await vaultDecryptWith(key, d.enc))))); }
      catch (e) { locked = true; }   // 예전 PIN 으로 잠긴 문서
    }
    out.push({ id, extId: d.ext_id || '', ev, updatedAt: Number(d.updated_at) || 0, plain: !(d.enc && d.enc.ct) && CRS_SECRET.some(k => d[k]), locked });
  }
  return out;
}
async function _crsToWeb(c, owner, key) {
  const v = _crsView(c), sec = {};
  CRS_SECRET.forEach(k => { sec[k] = v[k]; });
  const data = { 구분: v.구분, 보험사: v.보험사, 순서: v.순서, owner_id: owner, enc: await vaultEncryptWith(key, JSON.stringify(sec)),
    ext_id: c.doc_id, source: 'ext', updated_at: Date.now() };
  CRS_SECRET.forEach(k => { data[k] = ''; });   // 평문 칸은 비움
  return data;
}

async function crsSync(opt) {
  opt = opt || {};
  if (_crsBusy) return null;
  const o = await crsOptions();
  if (!o.web) return null;
  if (typeof vaultIsUnlocked !== 'function' || !vaultIsUnlocked()) return null;
  _crsBusy = true;
  try {
    const key = vaultCurrentKey();
    const ws = await _crsOwners();
    const rekey = await _crsPushMeta(ws);
    const list = await vaultGet('creds');
    const map = (await _crsGet([CRS_KEYS.map]))[CRS_KEYS.map] || {};
    const tomb = (((await _crsGet(['vault_tomb']))['vault_tomb']) || {}).creds || {};
    const remote = await _crsList(ws.ids, key);
    const byId = new Map(remote.map(r => [r.id, r])), byExt = new Map(remote.filter(r => r.extId).map(r => [r.extId, r]));
    const local = new Map(list.map(c => [c.doc_id, c]));
    const used = new Set();
    let up = 0, down = 0, del = 0, changed = false, locked = 0;
    const put = async (c, r) => { const id = await _crsPutDoc('credentials', await _crsToWeb(c, ws.owner, key), r ? r.id : ''); map[c.doc_id] = { w: id, h: _crsSig(c) }; used.add(id); up++; };
    // 처음 맞추기: 짝이 없는 확장 계정 ↔ 짝이 없는 웹 계정 (보험사·ID·비번이 같을 때만)
    const pairedW = new Set(Object.values(map).map(m => m.w).filter(Boolean));
    for (const c of list) {
      if (map[c.doc_id] && map[c.doc_id].w) continue;
      if (byExt.get(c.doc_id)) continue;
      const r = remote.find(x => !x.locked && !pairedW.has(x.id) && !x.extId && _crsNorm(x.ev.보험사) === _crsNorm(c['보험사']) && x.ev.ID === String(c['ID'] || '') && x.ev.비밀번호 === String(c['비밀번호'] || ''));
      if (r) { map[c.doc_id] = { w: r.id }; pairedW.add(r.id); }
    }
    // ① 확장 계정 기준
    for (const c of list.slice()) {
      const lk = map[c.doc_id] = map[c.doc_id] || {};
      let r = lk.w ? byId.get(lk.w) : null;
      if (!r) r = byExt.get(c.doc_id) || null;
      if (r) used.add(r.id);
      if (!r && lk.w) {   // 웹에서 지움
        if (lk.h === _crsSig(c)) { list.splice(list.indexOf(c), 1); local.delete(c.doc_id); delete map[c.doc_id]; del++; changed = true; continue; }
        delete lk.w;     // 확장에서 그 뒤에 고쳤으면 다시 올림
      }
      if (!r) { await put(c, null); continue; }
      lk.w = r.id;
      if (r.locked) { await put(c, r); continue; }   // 예전 PIN 으로 잠긴 문서 → 지금 키로 다시
      const rs = _crsSig(r.ev), es = _crsSig(c);
      if (rs === es) { lk.h = es; if (rekey || r.plain) await put(c, r); continue; }
      const extCh = lk.h ? es !== lk.h : null, remCh = lk.h ? rs !== lk.h : null;
      let pushIt;
      if (extCh === null) pushIt = (c._u || 0) >= (r.updatedAt || 0);
      else if (extCh && !remCh) pushIt = true;
      else if (!extCh && remCh) pushIt = false;
      else pushIt = (c._u || 0) >= (r.updatedAt || 0);
      if (pushIt) await put(c, r);
      else {
        Object.assign(c, _crsView(r.ev)); lk.h = rs; down++; changed = true;
        if (rekey || r.plain) await put(c, r);   // 웹 평문 → 암호화로 다시 씀 (내용은 웹 것 그대로)
      }
    }
    // ② 확장에서 지운 계정 → 웹도 지움
    for (const id of Object.keys(map)) {
      if (local.has(id)) continue;
      const w = map[id].w, r = w && byId.get(w);
      if (r) { await _crsFetch(`${CRS_FS}/credentials/${encodeURIComponent(r.id)}`, { method: 'DELETE', allow404: true }); used.add(r.id); del++; }
      delete map[id];
    }
    // ③ 웹에만 있는 계정 → 확장으로
    for (const r of remote) {
      if (used.has(r.id)) continue;
      if (r.locked) { locked++; continue; }
      const id = r.extId || ('w' + r.id);
      if (local.has(id)) continue;
      if (tomb[id]) { await _crsFetch(`${CRS_FS}/credentials/${encodeURIComponent(r.id)}`, { method: 'DELETE', allow404: true }); del++; continue; }
      const c = Object.assign({ doc_id: id }, _crsView(r.ev));
      list.push(c); local.set(id, c); map[id] = { w: r.id, h: _crsSig(c) }; down++; changed = true;
      if (r.plain || !r.extId) await put(c, r);   // ext_id 를 달고 암호화로 다시 씀
    }
    await _crsSet({ [CRS_KEYS.map]: map });
    if (changed) {
      await vaultPut('creds', list);
      try { if (typeof credLoad === 'function') credLoad(); } catch (e) {}
    }
    const msg = `웹 ↑${up} ↓${down}${del ? ' ✕' + del : ''}${locked ? ` · 다른 PIN 으로 잠긴 웹 비번 ${locked}개` : ''}`;
    await _crsSetState({ at: Date.now(), err: '', msg });
    if (opt.interactive && typeof showToast === 'function') showToast('🔑🌐 비번 동기화 — ' + msg);
    return msg;
  } catch (e) {
    await _crsSetState({ err: String(e.message || e) });
    if (opt.interactive && typeof showToast === 'function') showToast('🔑🌐 비번 동기화 실패 — ' + (e.message || e));
    return null;
  } finally { _crsBusy = false; }
}

// 자동: 비번을 저장하면 3초 뒤 · 금고를 열 때 · 폴더 동기화 뒤 · 화면이 열려 있는 동안 3분마다
// 사이트 카드(insurer-card.js)에서 계정을 고치면 background 가 알려 줌 → 다시 읽고 동기화
try { chrome.runtime.onMessage.addListener(m => { if (m && m.action === 'vaultChangedBg' && m.name === 'creds' && !_crsBusy) { try { if (typeof credLoad === 'function') credLoad(); } catch (e) {} clearTimeout(_crsTimer); _crsTimer = setTimeout(() => crsSync({}), 3000); } }); } catch (e) {}
document.addEventListener('vault-changed', e => { if (e.detail && e.detail.name === 'creds' && !_crsBusy) { clearTimeout(_crsTimer); _crsTimer = setTimeout(() => crsSync({}), 3000); } });
// 🪙⚡ 팝업을 열 때마다·창마다 웹(Firestore)을 읽지 않도록 — 자동 실행은 모든 창을 통틀어 10분에 한 번 (비번을 바꿨을 때는 위에서 바로)
function _crsAuto() {
  try {
    chrome.storage.local.get(['crs_autoAt'], v => {
      if (Date.now() - ((v && v.crs_autoAt) || 0) < 600000) return;
      chrome.storage.local.set({ crs_autoAt: Date.now() }, () => crsSync({}));
    });
  } catch (e) {}
}
document.addEventListener('vault-unlocked', () => setTimeout(_crsAuto, 1800));
document.addEventListener('vault-synced', () => { clearTimeout(_crsTimer); _crsTimer = setTimeout(_crsAuto, 2500); });
setInterval(() => { if (document.visibilityState === 'visible') _crsAuto(); }, 600000);   // 🪙 2026-12-15 3분 → 10분

// ── 팝업 🔑 탭의 켜기/끄기 ──
document.addEventListener('DOMContentLoaded', () => {
  const chk = document.getElementById('credWebChk'), st = document.getElementById('credWebStatus'), now = document.getElementById('credWebNow');
  if (!chk) return;
  const paint = async () => {
    const o = await crsOptions(), s = await crsState();
    chk.checked = o.web;
    if (st) st.textContent = !o.web ? '' : s.err ? '⚠ ' + s.err : s.at ? `마지막 ${new Date(s.at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })} · ${s.msg || ''}` : '아직 맞추지 않음';
    if (now) now.style.display = o.web ? '' : 'none';
  };
  chk.addEventListener('change', async () => {
    if (chk.checked) {
      const ok = typeof showConfirm === 'function' ? await showConfirm('보험사 비번을 웹 워크스페이스(jmin1318)와 양방향으로 맞춥니다.\n\n· 웹에는 금고 PIN 으로 암호화해서 올립니다 (웹에서 볼 때 같은 PIN 입력)\n· 웹에 평문으로 있던 비번도 암호화로 바꿉니다\n· 보험사·ID·비번이 같은 계정은 하나로 합치고, 다른 것은 양쪽에 모두 남깁니다', '🔑🌐 비번 동기화 켜기') : true;
      if (!ok) { chk.checked = false; return; }
    }
    await crsSetOptions({ web: chk.checked });
    await paint();
    if (chk.checked) crsSync({ interactive: true });
  });
  if (now) now.addEventListener('click', () => crsSync({ interactive: true }));
  document.addEventListener('credsync-state', paint);
  paint();
});
