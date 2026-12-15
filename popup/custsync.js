// ═══════════════════════════════════════════════════════════════════
// 👤 고객 동기화 — PC 금고(customers) ↔ 웹 워크스페이스(Firestore customers)
//   ⚠ 사용자 요청(2026-12-01)으로 추가. 설정에서 켠 PC 에서만 동작한다.
//     주민등록번호·건강상태를 포함한 고객 칸이 웹 워크스페이스 서버로 나간다 (웹 고객과 같은 칸·같은 형식).
//   · 링크: 확장 고객 c.wsId ↔ 웹 문서 id (웹 문서에는 ext_id). 링크가 없으면 이름 + (전화·생년월일·주민 앞 6자리)로 짝을 찾는다.
//   · 어느 쪽이 바뀌었는지는 마지막으로 맞춘 내용의 지문(custsync_map)으로 판단 — 둘 다 바뀌었으면 나중에 고친 쪽.
//   · 웹은 '최근수정일' 이후 바뀐 문서만 읽고(읽기 비용 절감), 1시간마다 한 번 전체를 읽는다.
//   · 지우기: 웹은 휴지통(is_deleted) 표시, 확장은 금고에서 삭제 — 양쪽으로 전한다. 한 번에 많이 지워지면 멈추고 알린다.
//   이 파일은 확장 화면(popup.html·workspace.html)과 백그라운드(background.js) 양쪽에서 쓴다 — 화면 전용 API 를 쓰지 말 것.
// ═══════════════════════════════════════════════════════════════════
const CUS_KEYS = { opt: 'custsync_opt', state: 'custsync_state', map: 'custsync_map', qs: 'custsync_qs', lock: 'custsync_lock' };
const CUS_FIELDS = ['고객명', '연락처', '생년월일', '주민등록번호', '성별', '통신사', '직업', '하는일', '키', '몸무게', '운전여부', '이메일', '다음예약일시', '주소', '상담단계'];
// 🚗 운전 정보를 마지막으로 바꾼 때 — 함께 주고받지만 '바뀜' 판단(지문)에는 넣지 않는다 (넣으면 모든 고객이 한꺼번에 다시 올라감)
const CUS_EXTRA = ['운전여부_수정일', '건강운전_수정일'];
const CUS_FULL_MS = 3 * 3600 * 1000;   // 🪙 2026-12-15 1시간 → 3시간 (전체 읽기는 고객 수만큼 읽기 비용이 듦)   // 웹 일부 화면이 최근수정일을 UTC 로 남겨 '바뀐 것만' 에서 빠질 수 있음 → 1시간마다 전체
const _cusMe = Math.random().toString(36).slice(2);
let _cusBusy = false, _cusTimer = null;

function _cusGet(keys) { return new Promise(r => { try { chrome.storage.local.get(keys, v => r(v || {})); } catch (e) { r({}); } }); }
function _cusSet(obj) { return new Promise(r => { try { chrome.storage.local.set(obj, () => r()); } catch (e) { r(); } }); }
async function cusOptions() { const o = (await _cusGet([CUS_KEYS.opt]))[CUS_KEYS.opt] || {}; return { on: !!o.on }; }
async function cusSetOptions(p) { const o = Object.assign(await cusOptions(), p); await _cusSet({ [CUS_KEYS.opt]: o }); return o; }
async function cusState() { return (await _cusGet([CUS_KEYS.state]))[CUS_KEYS.state] || {}; }
async function _cusSetState(p) { const s = Object.assign(await cusState(), p); await _cusSet({ [CUS_KEYS.state]: s }); try { document.dispatchEvent(new Event('custsync-state')); } catch (e) {} }

function _cusNow() { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; }
function _cusMinus(s, min) {   // 'YYYY-MM-DD HH:MM(:SS)' 에서 min 분 뺀 같은 형식
  const t = Date.parse(String(s).replace(' ', 'T')); if (isNaN(t)) return '';
  const d = new Date(t - min * 60000), p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
const _cusMasked = v => /\*{2,}|●{2,}/.test(String(v || ''));
const _cusDigits = v => String(v || '').replace(/[^0-9]/g, '');
function _cusDt(v) { const s = String(v || '').replace('T', ' ').trim(); return s.slice(0, 16); }   // 다음예약일시 비교용

// 순서와 상관없이 같은 내용이면 같은 글자 (건강상태 비교용)
function _cusStable(v) {
  if (Array.isArray(v)) return '[' + v.map(_cusStable).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + _cusStable(v[k])).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}
function _cusHealthEmpty(st) {
  return !Object.keys(st || {}).some(cat => Object.keys(st[cat] || {}).some(i => {
    const v = st[cat][i];
    if (Array.isArray(v)) return v.some(x => String(x || '').trim());
    if (v && typeof v === 'object') return String(v.value || '').trim() || String(v.etc || '').trim();
    return String(v || '').trim();
  }));
}
// 웹 고지사항_내용(@@JSON_START@@ … @@JSON_END@@ [분류] ※ 질문 …) ↔ 확장 health{cat,state}
function _cusHealthFromWeb(type, raw) {
  raw = String(raw || '');
  let state = {}, cat = String(type || '').trim();
  const m = raw.match(/@@JSON_START@@\s*([\s\S]*?)\s*@@JSON_END@@/);
  if (m) { try { state = JSON.parse(m[1]) || {}; } catch (e) { state = {}; } }
  const cm = raw.match(/@@JSON_END@@\s*\n\[([^\]]+)\]/); if (!cat && cm) cat = cm[1];
  return { cat: cat || '일반체', state, legacy: !m && raw.trim() ? raw : '' };
}
function _cusHealthToWeb(h, qsAll, prevRaw) {
  const cat = (h && h.cat) || '일반체', state = (h && h.state) || {};
  let qs = (qsAll && qsAll[cat]) || [];
  if (!qs.length) {   // 질문 문구를 모르면 웹에 있던 글의 질문 줄을 그대로 씀
    const pm = String(prevRaw || '').match(/@@JSON_END@@\s*\n\[([^\]]+)\]/);
    if (pm && pm[1] === cat) { const re = /^※[ \t]*(.+)$/gm; let x; while ((x = re.exec(prevRaw))) qs.push(x[1].trim()); }
  }
  const st = state[cat] || {};
  const lines = qs.map((q, i) => {
    const v = st[i]; let a = '';
    if (Array.isArray(v)) a = v.join(', ');
    else if (v && typeof v === 'object') a = v.value === '기타(직접입력)' && v.etc ? `기타(${v.etc})` : (v.value || '');
    else if (typeof v === 'string') a = v;
    return `※ ${q}\n\n${a}`;
  });
  return { type: cat, text: `@@JSON_START@@\n${JSON.stringify(state)}\n@@JSON_END@@\n[${cat}]\n` + lines.join('\n\n') };
}

// 📝 상담이력(확장 '메모') 합치기 — 웹은 새 내용을 위에 쌓는 누적 이력이라 한쪽으로 덮으면 다른 쪽의 새 기록이 사라진다.
//   한쪽이 다른 쪽을 품고 있으면 긴 쪽, 아니면 웹 이력에 없는 확장 문단을 위에 얹는다.
function _cusMergeMemo(ext, web) {
  const a = String(ext || '').trim(), b = String(web || '').trim();
  if (!a) return b; if (!b) return a;
  if (b.includes(a)) return b; if (a.includes(b)) return a;
  const blocks = t => t.split(/\n\s*\n/).map(x => x.trim()).filter(Boolean);
  const wb = blocks(b), key = x => x.replace(/\s+/g, ' ');
  const wk = new Set(wb.map(key));
  const extra = blocks(a).filter(x => !wk.has(key(x)) && !b.includes(x));
  return extra.length ? extra.join('\n\n') + '\n\n' + b : b;
}
// 🩺 건강상태 합치기 — 같은 질문에 둘 다 답이 있으면 웹 답, 한쪽만 있으면 있는 쪽
function _cusMergeHealth(eh, wh) {
  const es = (eh && eh.state) || {}, ws = (wh && wh.state) || {};
  if (_cusHealthEmpty(es)) return wh && !_cusHealthEmpty(ws) ? { cat: wh.cat, state: ws } : (eh || wh);
  if (_cusHealthEmpty(ws)) return eh;
  const st = JSON.parse(JSON.stringify(es));
  const has = v => Array.isArray(v) ? v.some(x => String(x || '').trim()) : (v && typeof v === 'object') ? !!(String(v.value || '').trim() || String(v.etc || '').trim()) : !!String(v || '').trim();
  Object.keys(ws).forEach(cat => { st[cat] = st[cat] || {}; Object.keys(ws[cat] || {}).forEach(i => { if (has(ws[cat][i]) || !has(st[cat][i])) st[cat][i] = ws[cat][i]; }); });
  return { cat: (wh && wh.cat) || (eh && eh.cat) || '일반체', state: st };
}

// 맞춰 볼 내용 (지문) — 같은 고객의 두 쪽이 같으면 같은 글자가 나온다
function _cusNormExt(c) {
  const o = {}; CUS_FIELDS.forEach(k => { o[k] = k === '다음예약일시' ? _cusDt(c[k]) : String(c[k] == null ? '' : c[k]).trim(); });
  o['메모'] = String(c['메모'] || '').trim();
  const st = (c.health && c.health.state) || {};
  o.h = _cusHealthEmpty(st) ? '' : ((c.health && c.health.cat) || '일반체') + '|' + _cusStable(st);
  return o;
}
function _cusNormWeb(d) {
  const o = {}; CUS_FIELDS.forEach(k => { o[k] = k === '다음예약일시' ? _cusDt(d[k]) : String(d[k] == null ? '' : d[k]).trim(); });
  o['메모'] = String(d['상담이력'] || '').trim();
  const h = _cusHealthFromWeb(d['고지사항_유형'], d['고지사항_내용']);
  o.h = _cusHealthEmpty(h.state) ? '' : h.cat + '|' + _cusStable(h.state);
  return o;
}
const _cusSig = o => JSON.stringify(o);

// ── 웹(Firestore REST) — popup/calsync.js 의 _fsFetch·_fsVal·_fsPlain·_csOwners·CS_FS 를 함께 쓴다 ──
async function _cusQuery(where) {
  const res = await _fsFetch(CS_FS + ':runQuery', { method: 'POST', body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'customers' }], where } }) });
  return (res || []).filter(x => x.document).map(x => Object.assign(_fsPlain(x.document.fields), { _id: x.document.name.split('/').pop() }));
}
async function _cusWebAll(ids) {
  return _cusQuery({ fieldFilter: { field: { fieldPath: 'owner_id' }, op: 'IN', value: { arrayValue: { values: ids.slice(0, 10).map(_fsVal) } } } });
}
// 바뀐 것만 — '최근수정일' 범위로 찾고(색인 추가 없이 되는 조건) 내 계정 것만 남김
async function _cusWebSince(ids, since) {
  const list = await _cusQuery({ fieldFilter: { field: { fieldPath: '`최근수정일`' }, op: 'GREATER_THAN_OR_EQUAL', value: { stringValue: since } } });
  return list.filter(d => ids.includes(d.owner_id));
}
async function _cusWebGet(id) {
  try { const d = await _fsFetch(`${CS_FS}/customers/${id}`, { method: 'GET' }); return d && d.fields ? Object.assign(_fsPlain(d.fields), { _id: id }) : null; }
  catch (e) { if (/404/.test(e.message)) return null; throw e; }
}
async function _cusWebPut(id, data) {
  const f = {}; Object.keys(data).forEach(k => { f[k] = _fsVal(data[k]); });
  if (!id) return (await _fsFetch(CS_FS + '/customers', { method: 'POST', body: JSON.stringify({ fields: f }) })).name.split('/').pop();
  const mask = Object.keys(data).map(k => 'updateMask.fieldPaths=' + encodeURIComponent('`' + k.replace(/`/g, '\\`') + '`')).join('&');
  await _fsFetch(`${CS_FS}/customers/${id}?${mask}`, { method: 'PATCH', body: JSON.stringify({ fields: f }) });
  return id;
}

// 확장 고객 → 웹에 쓸 칸 (가려진 값으로 웹의 온전한 값을 덮지 않음)
function _cusExtToWeb(c, prev, qsAll) {
  const out = {};
  CUS_FIELDS.forEach(k => {
    let v = c[k] == null ? '' : String(c[k]).trim();
    if (k === '다음예약일시') v = _cusDt(v);
    if (_cusMasked(v) && prev && String(prev[k] || '').trim() && !_cusMasked(prev[k])) return;
    out[k] = v;
  });
  out['상담이력'] = prev ? _cusMergeMemo(c['메모'], prev['상담이력']) : String(c['메모'] || '');
  const st = (c.health && c.health.state) || {};
  const prevH = prev ? _cusHealthFromWeb(prev['고지사항_유형'], prev['고지사항_내용']) : null;
  if (prevH && prevH.legacy) { /* 웹의 옛 형식 건강고지는 합칠 수 없으니 그대로 둔다 (웹 저장 규칙과 같음) */ }
  else if (!_cusHealthEmpty(st)) { const h = _cusHealthToWeb(c.health, qsAll, prev && prev['고지사항_내용']); out['고지사항_유형'] = h.type; out['고지사항_내용'] = h.text; }
  else if (prev && !_cusHealthEmpty(_cusHealthFromWeb(prev['고지사항_유형'], prev['고지사항_내용']).state)) { out['고지사항_유형'] = ''; out['고지사항_내용'] = ''; }
  CUS_EXTRA.forEach(k => { const v = String(c[k] || '').trim(); if (v && (!prev || v >= String(prev[k] || ''))) out[k] = v; });
  out['최근수정일'] = _cusNow();
  out.ext_id = c.id;
  return out;
}
// 웹 문서 → 확장 고객에 덮을 칸
function _cusWebToExt(d, cur) {
  const c = Object.assign({}, cur || {});
  CUS_FIELDS.forEach(k => {
    let v = d[k] == null ? '' : String(d[k]).trim();
    if (k === '다음예약일시') v = v ? _cusDt(v).replace(' ', 'T') : '';
    if (_cusMasked(v) && cur && String(cur[k] || '').trim() && !_cusMasked(cur[k])) return;
    c[k] = v;
  });
  c['메모'] = String(d['상담이력'] || '');
  CUS_EXTRA.forEach(k => { const v = String(d[k] || '').trim(); if (v && v >= String(c[k] || '')) c[k] = v; });
  const h = _cusHealthFromWeb(d['고지사항_유형'], d['고지사항_내용']);
  if (h.legacy && cur && cur.health) { /* 웹이 옛 형식 글이면 확장의 건강상태를 그대로 둔다 */ }
  else if (!_cusHealthEmpty(h.state) || (cur && !_cusHealthEmpty(cur.health && cur.health.state))) c.health = { cat: h.cat, state: h.state };
  else if (!c.health) c.health = { cat: h.cat, state: {} };
  if (h.legacy) c['건강고지_옛형식'] = h.legacy;
  c['수정일'] = String(d['최근수정일'] || '').slice(0, 16) || c['수정일'] || '';
  if (!c['등록일'] && (d.created_at || d['등록일'])) c['등록일'] = String(d.created_at || d['등록일']).slice(0, 16);   // 수정일로 채우지 않음 (오늘 등록한 것처럼 보이던 문제)
  c.wsId = d._id;
  return c;
}
function _cusSame(c, d) {   // 링크 없는 두 고객이 같은 사람인지 (웹 저장 규칙과 같음)
  if (String(c['고객명'] || '').trim() !== String(d['고객명'] || '').trim() || !String(c['고객명'] || '').trim()) return false;
  const p1 = _cusDigits(c['연락처']), p2 = _cusDigits(d['연락처']);
  if (p1.length >= 8 && p1 === p2) return true;
  const b1 = _cusDigits(c['생년월일']), b2 = _cusDigits(d['생년월일']);
  if (b1.length >= 6 && b1 === b2) return true;
  const r1 = _cusDigits(c['주민등록번호']).slice(0, 6), r2 = _cusDigits(d['주민등록번호']).slice(0, 6);
  return r1.length === 6 && r1 === r2;
}
const _cusNewId = () => 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// ══════════════ 한 번 맞추기 ══════════════
async function cusSync(opt) {
  opt = opt || {};
  const o = await cusOptions();
  if (!o.on && !opt.force) return null;
  if (typeof vaultIsUnlocked !== 'function' || !vaultIsUnlocked()) { if (opt.interactive) throw new Error('금고가 잠겨 있습니다 — PIN 을 입력하세요'); return null; }
  if (_cusBusy) return null;
  for (let i = 0; ; i++) {
    const lk = (await _cusGet([CUS_KEYS.lock]))[CUS_KEYS.lock];
    if (!(lk && lk.by !== _cusMe && Date.now() - lk.at < 120000)) break;
    if (!opt.interactive || i >= 20) return null;
    await new Promise(r => setTimeout(r, 500));
  }
  await _cusSet({ [CUS_KEYS.lock]: { by: _cusMe, at: Date.now() } });
  _cusBusy = true;
  try {
    const r = await _cusRun(opt);
    await _cusSetState({ at: Date.now(), err: '', last: r.join(' · ') });
    return r;
  } catch (e) {
    const m = String((e && e.message) || e);
    await _cusSetState({ err: m });
    if (opt.interactive) throw e;
    return null;
  } finally {
    _cusBusy = false;
    try { const cur = (await _cusGet([CUS_KEYS.lock]))[CUS_KEYS.lock]; if (cur && cur.by === _cusMe) await new Promise(r => chrome.storage.local.remove(CUS_KEYS.lock, () => r())); } catch (e) {}
  }
}

// 🔗 전화번호가 같은 고객은 한 사람으로 합침 — 남길 고객: 웹과 이어진 것 → 칸이 더 많이 찬 것.
//   빈 칸은 서로 채우고, 상담이력(메모)·건강상태는 합친다. 뺀 고객이 웹과 이어져 있었으면 그 웹 문서는 휴지통으로.
function _cusDedupe(list) {
  const fill = c => CUS_FIELDS.filter(k => String(c[k] || '').trim()).length + (c.wsId ? 100 : 0);
  const groups = new Map();
  list.forEach(c => {
    const p = _cusDigits(c['연락처']);
    if (p.length < 10 || _cusMasked(c['연락처'])) return;
    (groups.get(p) || groups.set(p, []).get(p)).push(c);
  });
  const gone = [];
  groups.forEach(g => {
    if (g.length < 2) return;
    g.sort((a, b) => fill(b) - fill(a));
    const keep = g[0];
    g.slice(1).forEach(d => {
      CUS_FIELDS.forEach(k => { if (!String(keep[k] || '').trim() && String(d[k] || '').trim()) keep[k] = d[k]; });
      keep['메모'] = _cusMergeMemo(keep['메모'], d['메모']);
      keep.health = _cusMergeHealth(keep.health, d.health);
      if (!keep.wsId && d.wsId) keep.wsId = d.wsId;
      else if (d.wsId && d.wsId !== keep.wsId) gone.push({ id: d.id, wsId: d.wsId });
      else gone.push({ id: d.id, wsId: '' });
      list.splice(list.indexOf(d), 1);
    });
  });
  return gone;
}

async function _cusRun(opt) {
  const { owner, ids } = await _csOwners();
  const st = await cusState();
  const got = await _cusGet([CUS_KEYS.map, CUS_KEYS.qs]);
  const map = got[CUS_KEYS.map] || {};
  const qsAll = got[CUS_KEYS.qs] || {};
  let list = await vaultGet('customers');
  // 같은 전화번호 고객 합치기 (합쳐서 빠진 고객의 웹 문서는 휴지통으로)
  const merged = _cusDedupe(list);
  let mergedN = 0;
  if (merged.length) {
    const nowD = _cusNow();
    for (const g of merged) {
      if (g.wsId) { try { await _cusWebPut(g.wsId, { is_deleted: true, deleted_at: nowD, '최근수정일': nowD }); } catch (e) { if (!/404/.test(e.message)) throw e; } }
      delete map[g.id]; mergedN++;
    }
  }
  // 웹: 처음·6시간마다·직접 누름 → 전체, 그 외엔 바뀐 것만
  const startedAt = Date.now();
  const full = opt.full || !st.ranAt || !st.fullAt || startedAt - st.fullAt > CUS_FULL_MS || startedAt - st.ranAt > 6 * 3600 * 1000;
  // 바뀐 것만 읽을 기준: 지난 실행 5분 전을 'UTC 글자'로 — 웹은 최근수정일을 UTC 로, 확장은 한국 시각(9시간 뒤)으로 남기므로
  //   UTC 기준으로 잡으면 양쪽 다 빠지지 않는다 (한국 시각 값은 늘 그보다 큼)
  const sinceUtc = full ? '' : new Date(st.ranAt - 5 * 60000).toISOString().replace('T', ' ').slice(0, 19);
  const web = full ? await _cusWebAll(ids) : await _cusWebSince(ids, sinceUtc);
  const byId = new Map(web.map(d => [d._id, d]));
  const linkedW = new Set();
  let pushed = 0, pulled = 0, added = 0, created = 0, delW = 0, delE = 0, changed = mergedN > 0;
  const now = _cusNow();

  // ① 확장 고객 하나씩
  for (let i = 0; i < list.length; i++) {
    let c = list[i];
    if (!c || !c.id) continue;
    let wid = c.wsId || (map[c.id] && map[c.id].w) || '';
    let d = wid ? byId.get(wid) : null;
    if (!wid) {   // 링크 없는 고객 — 같은 사람이 웹에 있으면 잇기 (방금 올렸는데 저장 전에 멈춘 경우도 ext_id 로 찾음)
      const free = x => !x.is_deleted && !linkedW.has(x._id) && !list.some(y => y !== c && y.wsId === x._id);
      d = web.find(x => free(x) && x.ext_id === c.id) || (full ? web.find(x => free(x) && _cusSame(c, x)) : null);
      if (d) { wid = d._id; c = list[i] = Object.assign({}, c, { wsId: wid }); changed = true; }
    }
    if (wid) linkedW.add(wid);
    const ne = _cusSig(_cusNormExt(c));
    const lastE = map[c.id] && map[c.id].he, lastW = map[c.id] && map[c.id].hw;   // 지난번 맞춘 때 양쪽 모습
    if (!wid) {   // 웹에 없음 → 새로 올림
      const data = _cusExtToWeb(c, null, qsAll);
      Object.assign(data, { owner_id: owner, created_at: String(c['등록일'] || now).slice(0, 19) });
      if (!data['상담단계']) data['상담단계'] = '보장분석';   // 웹 단계판에 보이도록 — 확장에도 같은 값
      const nid = await _cusWebPut('', data);
      const nc = Object.assign({}, c, { wsId: nid, '상담단계': data['상담단계'] });
      list[i] = nc; changed = true;
      map[c.id] = { w: nid, he: _cusSig(_cusNormExt(nc)), hw: _cusSig(_cusNormWeb(data)) }; linkedW.add(nid); created++;
      continue;
    }
    if (!d && !full) {   // 이번에 안 바뀐 웹 문서 — 확장 쪽만 바뀌었으면 올림
      if (lastE && lastE === ne) continue;
      d = await _cusWebGet(wid);
      if (!d) continue;   // 웹에서 완전히 지워짐 → 다음 전체 읽기 때 처리
    }
    if (!d) { continue; }
    if (d.is_deleted) {   // 웹에서 휴지통으로 → 확장에서도 삭제
      if (lastE && lastE !== ne) {   // 확장에서 고친 뒤라면 되살려 올림
        const data = Object.assign(_cusExtToWeb(c, d, qsAll), { is_deleted: false }); await _cusWebPut(wid, data);
        map[c.id] = { w: wid, he: ne, hw: _cusSig(_cusNormWeb(Object.assign({}, d, data))) }; pushed++; continue;
      }
      list[i] = null; delete map[c.id]; delE++; changed = true; continue;
    }
    const nw = _cusSig(_cusNormWeb(d));
    if (ne === nw || (lastE === ne && lastW === nw)) { map[c.id] = { w: wid, he: ne, hw: nw }; continue; }
    const extChanged = lastE !== ne, webChanged = lastW !== nw;
    // ⚠ 시각으로 어느 쪽이 나중인지 고르지 않는다 — 웹은 최근수정일을 UTC(9시간 이른 값)로, 확장은 한국 시각으로 남겨서
    //   비교하면 늘 확장이 '나중'이 되어 웹에서 새로 쓴 상담이력을 확장의 옛 내용으로 덮었다.
    if ((!lastE && !lastW) || (extChanged && webChanged)) {
      // 처음 이은 고객·양쪽 다 바뀐 고객: 칸마다 합친다 — 빈 칸은 서로 채우고, 둘 다 있으면 웹 값(가려진 값 제외),
      //   상담이력은 양쪽 기록을 모두 남기고, 건강상태는 질문별로 합친다.
      const fromWeb = _cusWebToExt(d, c), mg = Object.assign({}, c);
      CUS_FIELDS.forEach(k => {
        const a = String(c[k] || '').trim(), b = String(fromWeb[k] || '').trim();
        if (b && (!a || !_cusMasked(b) || _cusMasked(a))) mg[k] = fromWeb[k];
      });
      mg['메모'] = _cusMergeMemo(c['메모'], d['상담이력']);
      mg.health = _cusMergeHealth(c.health, fromWeb.health);
      mg.wsId = wid;
      const data = _cusExtToWeb(mg, d, qsAll); await _cusWebPut(wid, data);
      const nn = _cusSig(_cusNormExt(mg));
      if (nn !== ne) { list[i] = mg; changed = true; pulled++; }
      map[c.id] = { w: wid, he: nn, hw: _cusSig(_cusNormWeb(Object.assign({}, d, data))) }; pushed++;
      continue;
    }
    if (extChanged) {
      const data = _cusExtToWeb(c, d, qsAll);
      await _cusWebPut(wid, data);
      // 웹 이력과 합친 상담이력을 확장에도 똑같이
      let cc = c;
      if (String(data['상담이력'] || '') !== String(c['메모'] || '')) { cc = Object.assign({}, c, { '메모': data['상담이력'] }); list[i] = cc; changed = true; }
      map[c.id] = { w: wid, he: _cusSig(_cusNormExt(cc)), hw: _cusSig(_cusNormWeb(Object.assign({}, d, data))) }; pushed++;
    } else {
      const nc = _cusWebToExt(d, c); const nn = _cusSig(_cusNormExt(nc));
      if (nn !== ne) { list[i] = nc; changed = true; pulled++; }
      map[c.id] = { w: wid, he: nn, hw: nw };
    }
  }
  list = list.filter(Boolean);

  // ② 확장에서 지운 고객 (지난번엔 있었는데 이제 없음) → 웹 휴지통으로
  const extIds = new Set(list.map(c => c.id));
  const gone = Object.keys(map).filter(id => !extIds.has(id));
  const goneW = new Set(gone.map(id => map[id].w));   // 확장에서 지운 고객의 웹 문서 — 아래 ③ 에서 다시 들여오지 않게
  if (gone.length && (gone.length <= 5 || gone.length <= Object.keys(map).length * 0.1)) {
    for (const id of gone) {
      const w = map[id].w;
      try { await _cusWebPut(w, { is_deleted: true, deleted_at: now, '최근수정일': now }); } catch (e) { if (!/404/.test(e.message)) throw e; }
      delete map[id]; delW++;
    }
  } else if (gone.length) {
    await _cusSetState({ warn: `확장에서 고객 ${gone.length}명이 한꺼번에 사라져 웹 삭제를 멈췄습니다 — 의도한 것이면 웹에서 직접 지우세요` });
    gone.forEach(id => { delete map[id]; });
  }

  // ③ 웹에만 있는 고객 → 확장으로
  for (const d of web) {
    if (d.is_deleted || linkedW.has(d._id) || goneW.has(d._id)) continue;
    if (list.some(c => c.wsId === d._id)) continue;
    const mine = d.ext_id && list.find(c => c.id === d.ext_id && !c.wsId);
    if (mine) continue;
    const nc = _cusWebToExt(d, { id: d.ext_id && !extIds.has(d.ext_id) && !gone.includes(d.ext_id) ? d.ext_id : _cusNewId() });
    list.push(nc); map[nc.id] = { w: d._id, he: _cusSig(_cusNormExt(nc)), hw: _cusSig(_cusNormWeb(d)) }; added++; changed = true;
  }

  if (changed) {
    await vaultPut('customers', list);
    try { document.dispatchEvent(new Event('custsync-pulled')); } catch (e) {}
  }
  await _cusSet({ [CUS_KEYS.map]: map });
  await _cusSetState(Object.assign({ ranAt: startedAt }, full ? { fullAt: startedAt } : {}));
  const rep = [];
  if (mergedN) rep.push(`같은 전화번호 ${mergedN}명 합침`);
  if (created) rep.push(`웹에 새로 ${created}명`); if (pushed) rep.push(`웹으로 ${pushed}명`); if (pulled) rep.push(`웹에서 ${pulled}명`);
  if (added) rep.push(`웹에서 새로 ${added}명`); if (delW) rep.push(`웹 휴지통 ${delW}명`); if (delE) rep.push(`확장에서 삭제 ${delE}명`);
  return rep.length ? rep : ['바뀐 것 없음'];
}

// 화면이 있으면: 고객을 저장하면 곧바로, 그 외엔 30초마다 (보이는 동안)
// 🪙 화면(워크스페이스·고객 창)에서는 자동 동기화를 하지 않고 백그라운드 한 곳에서만 — 같은 웹 읽기를 두 번 하지 않음.
//   (고객을 저장하면 백그라운드가 저장을 보고 2.5초 뒤 바로 맞춤 · '지금 동기화' 버튼은 화면에서 바로)
const _cusInPage = typeof window !== 'undefined';
if (!_cusInPage) {
document.addEventListener('vault-changed', e => { if (e.detail && e.detail.name === 'customers' && !_cusBusy) { clearTimeout(_cusTimer); _cusTimer = setTimeout(() => cusSync({}), 1500); } });
document.addEventListener('vault-unlocked', () => setTimeout(() => cusSync({}), 2500));
}
// 🪙 2026-12-15 읽기 비용 절감 — 30초 → 5분 (고객을 저장하면 위 vault-changed 로 곧바로 올라감)
if (!_cusInPage) setInterval(() => { if (document.visibilityState === 'visible') cusSync({}); }, 300000);
