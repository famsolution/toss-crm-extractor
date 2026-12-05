// ═══════════════════════════════════════════════════════════════════
// 🗂 PC 워크스페이스 — 캘린더 + 고객·건강상태 (모두 이 PC 금고에 PIN 암호화 저장)
//   · 일정: 금고 'events' [{id,title,date:'YYYY-MM-DD',time,type,customerId,customerName,memo,done,_u}]
//   · 고객·건강상태: 확장 고객 화면(popup.html?...&solo=1&embed=1)을 그대로 띄워 같은 데이터를 씀
//   · 생일(고객 생년월일)은 달력에 🎂 로 자동 표시
//   · 폴더 동기화(popup/syncfolder.js)를 켜 두면 일정도 다른 PC 와 함께 쓴다
// ═══════════════════════════════════════════════════════════════════
const WS_TYPES = [
  { k: '상담', c: '#2383E2', bg: '#E7F3F8' },
  { k: '청약', c: '#0F7B6C', bg: '#DDEDEA' },
  { k: '연락', c: '#D9730D', bg: '#FAEBDD' },
  { k: '방문', c: '#9065B0', bg: '#EAE4F2' },
  { k: '기념일', c: '#C14C8A', bg: '#F4DFEB' },
  { k: '기타', c: '#787774', bg: '#F1F1EF' }
];
const _wsType = k => WS_TYPES.find(t => t.k === k) || WS_TYPES[WS_TYPES.length - 1];
let _wsEvents = [], _wsCusts = [], _wsMonth = new Date(), _wsSel = null, _wsEdit = null, _wsQuery = '';
const _wsEsc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const _wsPad = n => String(n).padStart(2, '0');
const _wsYmd = d => `${d.getFullYear()}-${_wsPad(d.getMonth() + 1)}-${_wsPad(d.getDate())}`;
const _wsToday = () => _wsYmd(new Date());

// 확장 공용 코드가 부르는 알림 (팝업에서는 render.js 가 정의)
function showToast(msg) {
  const t = document.getElementById('toast'); if (!t) return;
  t.textContent = msg; t.classList.add('show');
  clearTimeout(showToast._t); showToast._t = setTimeout(() => t.classList.remove('show'), 2600);
}

// ── 데이터 ──
async function wsLoad() {
  if (!vaultIsUnlocked()) return;
  try { _wsEvents = await vaultGet('events'); } catch (e) { _wsEvents = []; }
  try { _wsCusts = await vaultGet('customers'); } catch (e) { _wsCusts = []; }
  wsRenderCal(); wsRenderSide(); wsFillCustList(); wsRenderStat(); wsRenderStats();
}
async function wsSaveEvents() { await vaultPut('events', _wsEvents); }

// 고객 생일 → 이 달의 🎂 (생년월일 YYYY-MM-DD / YYYYMMDD / YYMMDD / 주민번호 앞 6자리)
function _wsBirthMD(c) {
  let d = String(c['생년월일'] || '').replace(/[^\d]/g, '');
  if (d.length < 6) d = String(c['주민등록번호'] || '').replace(/[^\d]/g, '').slice(0, 6);
  if (d.length === 8) return d.slice(4, 8);
  if (d.length >= 6) return d.slice(2, 6);
  return '';
}

// 고객에서 나온 달력 항목 — 첫 상담(등록일) · 상담 예약(다음예약일시)
//   고객마다 '등록 → 상담 일정(종류 상담) → 다음 상담 예약' 을 날짜·시간 순으로 세어 N차 상담으로 표시
let _wsAllCi = [];   // 등록일 항목까지 (N차 셈용)
function _wsCustItems() {
  const out = [];
  _wsCusts.forEach(c => {
    const nm = c['고객명'] || '(이름 없음)';
    const rg = String(c['등록일'] || '');
    // 등록일은 N차 셈에만 쓰고 달력에는 올리지 않음 — 웹·네이버와 같은 일정만 보이도록 (웹에서 받아 온 고객의 등록일이 '받은 날'이 되어 오늘 가짜 상담으로 보였음)
    if (/^\d{4}-\d{2}-\d{2}/.test(rg)) out.push({ id: 'cr:' + c.id, kind: 'reg', hidden: true, customerId: c.id, customerName: nm, date: rg.slice(0, 10), time: rg.slice(11, 16), type: '상담' });
    const ap = String(c['다음예약일시'] || '').replace(' ', 'T');
    if (/^\d{4}-\d{2}-\d{2}/.test(ap)) out.push({ id: 'ca:' + c.id, kind: 'appt', stage: String(c['상담단계'] || '').trim(), customerId: c.id, customerName: nm, date: ap.slice(0, 10), time: ap.slice(11, 16), type: '상담' });
  });
  const rounds = _wsRounds(out);
  out.forEach(it => { it.round = rounds[it.id] || 1; it.rd = it.stage || `${it.round}차 상담`; it.title = `${it.customerName} ${it.rd}${it.kind === 'appt' ? ' (예약)' : ''}`; });
  _wsAllCi = out;
  return out.filter(it => !it.hidden);
}
// id → N차 (고객별, 날짜·시간 순)
function _wsRounds(custItems) {
  const per = {};
  const add = (cid, id, date, time) => { (per[cid] = per[cid] || []).push({ id, k: date + ' ' + (time || '00:00') }); };
  (custItems || []).forEach(it => add(it.customerId, it.id, it.date, it.time));
  _wsEvents.forEach(e => { if (e.customerId && e.type === '상담') add(e.customerId, e.id, e.date, e.time); });
  const r = {};
  Object.values(per).forEach(l => { l.sort((a, b) => a.k.localeCompare(b.k)); l.forEach((x, i) => { r[x.id] = i + 1; }); });
  return r;
}
let _wsRoundCache = {};

// ── 달력 ──
function wsRenderCal() {
  const y = _wsMonth.getFullYear(), m = _wsMonth.getMonth();
  document.getElementById('calTitle').textContent = `${y}년 ${m + 1}월`;
  try { wsRenderStats(); } catch (e) {}
  const first = new Date(y, m, 1), start = new Date(y, m, 1 - first.getDay());
  const today = _wsToday(), q = _wsQuery.trim();
  const byDay = {};
  _wsEvents.forEach(e => { if (!q || _wsMatch(e, q)) (byDay[e.date] = byDay[e.date] || []).push(e); });
  Object.values(byDay).forEach(l => l.sort((a, b) => String(a.time || '99').localeCompare(String(b.time || '99'))));
  const ci = _wsCustItems();
  _wsRoundCache = _wsRounds(_wsAllCi);
  ci.forEach(it => { if (!q || _wsMatch(it, q)) (byDay[it.date] = byDay[it.date] || []).push(it); });
  Object.values(byDay).forEach(l => l.sort((a, b) => String(a.time || '99').localeCompare(String(b.time || '99'))));
  const births = {};
  if (!q) _wsCusts.forEach(c => { const md = _wsBirthMD(c); if (md) (births[md] = births[md] || []).push(c); });
  let html = '';
  for (let i = 0; i < 42; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const key = _wsYmd(d), md = key.slice(5, 7) + key.slice(8, 10);
    const evs = byDay[key] || [], bs = births[md] || [];
    const cls = ['ws-day', d.getMonth() !== m ? 'out' : '', key === today ? 'today' : '', key === _wsSel ? 'sel' : '', d.getDay() === 0 ? 'sun' : '', d.getDay() === 6 ? 'sat' : ''].join(' ');
    const chips = bs.map(c => `<div class="ws-chip bday" data-cust="${_wsEsc(c.id)}" data-cname="${_wsEsc(c['고객명'])}" title="${_wsEsc(c['고객명'])} 생일 — 누르면 고객·건강상태 수정">🎂 ${_wsEsc(c['고객명'])}</div>`).join('') +
      evs.slice(0, 4).map(e => { const t = _wsType(e.type);
        if (e.kind) return `<div class="ws-chip ${e.kind}" data-cust="${_wsEsc(e.customerId)}" data-cname="${_wsEsc(e.customerName)}" title="${_wsEsc(e.title)} — 누르면 고객 열기">${e.kind === 'appt' ? '📞 ' : ''}${e.time ? `<b>${_wsEsc(e.time)}</b> ` : ''}${_wsEsc(e.customerName)} <span class="ws-rd">${_wsEsc(e.rd || e.round + '차 상담')}</span></div>`;
        const rd = e.customerId && e.type === '상담' && _wsRoundCache[e.id] ? ` <span class="ws-rd">${_wsRoundCache[e.id]}차</span>` : '';
        return `<div class="ws-chip${e.done ? ' done' : ''}" data-ev="${e.id}" style="background:${t.bg};color:${t.c}">${e.time ? `<b>${_wsEsc(e.time)}</b> ` : ''}${_wsLinkIn(e.title || e.customerName || e.type, e.customerName, _wsCustOf(e))}${rd}</div>`; }).join('') +
      (evs.length > 4 ? `<div class="ws-more">+${evs.length - 4}개 더</div>` : '');
    html += `<div class="${cls}" data-day="${key}"><div class="ws-dnum">${d.getDate()}</div>${chips}</div>`;
  }
  document.getElementById('calGrid').innerHTML = html;
  document.getElementById('calLegend').innerHTML = WS_TYPES.map(t => `<span><i style="background:${t.c}"></i>${t.k}</span>`).join('') + '<span>📞 다음 상담 예약</span><span>🎂 고객 생일</span>'+ '<span id="calSyncSt" class="ws-syncst" title="눌러서 캘린더 동기화 설정 열기"></span>';
  wsRenderSyncSt();
}
// 👤 일정에 붙은 고객 — 고객 id 가 없으면 이름으로 찾음
function _wsCustOf(e) { if (!e) return ''; if (e.customerId) return e.customerId; const c = _wsFindCust(e.customerName); return c && c.id || ''; }
// 고객명을 누르면 그 고객의 고객·건강상태 수정 화면이 열리도록 링크로 감쌈
function _wsNameLink(name, id) { return id ? `<span class="ws-cname" data-cust="${_wsEsc(id)}" data-cname="${_wsEsc(name)}" title="누르면 ${_wsEsc(name)} 고객·건강상태 수정">${_wsEsc(name)}</span>` : _wsEsc(name); }
function _wsLinkIn(text, name, id) {
  text = String(text || ''); name = String(name || '').trim();
  const i = id && name ? text.indexOf(name) : -1;
  if (i < 0) return _wsEsc(text);
  return _wsEsc(text.slice(0, i)) + _wsNameLink(name, id) + _wsEsc(text.slice(i + name.length));
}
// 🔄 달력 아래에 동기화 상태 — 꺼져 있거나 실패하면 바로 보이게
async function wsRenderSyncSt() {
  const el = document.getElementById('calSyncSt'); if (!el || typeof csOptions !== 'function') return;
  const o = await csOptions(), st = await csState();
  const parts = [];
  if (!o.web && !o.naver && !o.google) { el.textContent = '🔄 웹·네이버 동기화 꺼짐 (설정에서 켜기)'; el.className = 'ws-syncst off'; return; }
  if (o.web) parts.push(st.webErr ? '🌐 ⚠ ' + st.webErr : '🌐 ' + (st.webAt ? '✓' : '대기'));
  if (o.google || o.naver) parts.push(st.gErr ? '📅 ⚠ ' + st.gErr : '📅 ' + (st.gAt ? '✓' : '대기'));
  if (o.naver) parts.push(st.naverErr ? '🟢 ⚠ ' + st.naverErr : '🟢 ' + (st.naverAt ? '✓' : '대기'));
  el.textContent = '🔄 ' + parts.join(' · ');
  el.className = 'ws-syncst' + ((o.web && st.webErr) || (o.google && st.gErr) || (o.naver && st.naverErr) ? ' err' : '');
}
function _wsMatch(e, q) { return [e.title, e.customerName, e.memo, e.type].join(' ').toLowerCase().includes(q.toLowerCase()); }

// 오른쪽: 고른 날의 일정 또는 다가오는 일정(오늘부터 14일)
function wsRenderSide() {
  const t = document.getElementById('sideTitle'), box = document.getElementById('sideList');
  let list, head;
  const q = _wsQuery.trim();
  const ci = _wsCustItems(); _wsRoundCache = _wsRounds(_wsAllCi);
  const all = _wsEvents.concat(ci);
  if (q) { list = all.filter(e => _wsMatch(e, q)); head = `🔍 '${q}' 검색 결과 ${list.length}개`; }
  else if (_wsSel) { list = all.filter(e => e.date === _wsSel); head = `${_wsSel.replace(/-/g, '.')} 일정`; }
  else {
    const from = _wsToday(), to = new Date(); to.setDate(to.getDate() + 14);
    list = all.filter(e => e.kind !== 'reg' && e.date >= from && e.date <= _wsYmd(to) && !e.done); head = '다가오는 일정 (2주)';
  }
  list = list.slice().sort((a, b) => (a.date + (a.time || '99')).localeCompare(b.date + (b.time || '99')));
  t.textContent = head;
  const add = _wsSel && !q ? `<button class="btn-secondary ws-side-add" data-add="${_wsSel}">＋ 이 날 일정 추가</button>` : '';
  box.innerHTML = (list.length ? list.map(e => { const ty = _wsType(e.type);
    if (e.kind) return `
    <div class="ws-item ws-item-c" data-cust="${_wsEsc(e.customerId)}" data-cname="${_wsEsc(e.customerName)}">
      <div class="ws-item-ck">${e.kind === 'appt' ? '📞' : '👤'}</div>
      <div class="ws-item-b">
        <div class="ws-item-t">${e.time ? _wsEsc(e.time) + ' ' : ''}${_wsEsc(e.customerName)} <span class="ws-rd">${_wsEsc(e.rd || e.round + '차 상담')}</span>${e.kind === 'appt' ? ' <span class="ws-tag" style="background:#E6F4FF;color:#0B63C4">예약</span>' : ''}</div>
        <div class="ws-item-s">${_wsEsc(e.date.replace(/-/g, '.'))}${e.time ? ' ' + _wsEsc(e.time) : ''} · 누르면 고객 정보 열기</div>
      </div>
    </div>`;
    return `
    <div class="ws-item${e.done ? ' done' : ''}" data-ev="${e.id}">
      <label class="ws-item-ck" title="완료"><input type="checkbox" data-done="${e.id}"${e.done ? ' checked' : ''}></label>
      <div class="ws-item-b">
        <div class="ws-item-t"><span class="ws-tag" style="background:${ty.bg};color:${ty.c}">${_wsEsc(e.type)}</span>${_wsEsc(e.title || '(제목 없음)')}${e.customerId && e.type === '상담' && _wsRoundCache[e.id] ? ` <span class="ws-rd">${_wsRoundCache[e.id]}차</span>` : ''}</div>
        <div class="ws-item-s">${_wsEsc(e.date.replace(/-/g, '.'))}${e.time ? ' ' + _wsEsc(e.time) : ''}${e.customerName ? ' · 👤 ' + _wsNameLink(e.customerName, _wsCustOf(e)) : ''}</div>
        ${e.memo ? `<div class="ws-item-m">${_wsEsc(e.memo)}</div>` : ''}
      </div>
    </div>`; }).join('') : `<div class="cred-empty">${q ? '찾는 일정이 없습니다.' : _wsSel ? '이 날은 일정이 없습니다.' : '2주 안에 잡힌 일정이 없습니다.'}</div>`) + add;
}
function wsFillCustList() {
  document.getElementById('evCustList').innerHTML = _wsCusts
    .filter(c => c['고객명']).map(c => `<option value="${_wsEsc(c['고객명'])}">${_wsEsc([c['연락처'], c['생년월일']].filter(Boolean).join(' · '))}</option>`).join('');
}
// 위쪽 요약 카드 — 오늘 일정 · 이번 주 상담 예약 · 이번 달 새 고객 · 할 일(미완료)
function wsRenderStats() {
  const el = document.getElementById('wsStats'); if (!el) return;
  const today = _wsToday(), now = new Date();
  const wkEnd = new Date(now); wkEnd.setDate(now.getDate() + 7);
  const all = _wsEvents.concat(_wsCustItems());
  const todayN = all.filter(e => e.date === today && e.kind !== 'reg' && !e.done).length;
  const weekAppt = all.filter(e => e.kind !== 'reg' && (e.kind === 'appt' || e.type === '상담') && e.date >= today && e.date <= _wsYmd(wkEnd)).length;
  const ym = today.slice(0, 7);
  const newCust = _wsCusts.filter(c => String(c['등록일'] || '').slice(0, 7) === ym).length;
  const todo = _wsEvents.filter(e => !e.done && e.date >= today).length;
  const card = (ic, n, t, cls) => `<div class="ws-stat-c ${cls}"><div class="ws-stat-ic">${ic}</div><div><div class="ws-stat-n">${n}</div><div class="ws-stat-t">${t}</div></div></div>`;
  el.innerHTML = card('📌', todayN, '오늘 일정', 'c1') + card('📞', weekAppt, '7일 안 상담', 'c2') + card('🆕', newCust, '이번 달 새 고객', 'c3') + card('✅', todo, '남은 일정', 'c4');
  const h = document.getElementById('wsHello');
  if (h) { const d = new Date(); h.textContent = `${d.getMonth() + 1}월 ${d.getDate()}일 ${'일월화수목금토'[d.getDay()]}요일 · 오늘 일정 ${todayN}건`; }
}
function wsRenderStat() {
  const el = document.getElementById('setStat'); if (!el) return;
  el.textContent = `고객 ${_wsCusts.length}명 · 일정 ${_wsEvents.length}개`;
}

// ── 일정 입력 창 ──
function wsOpenEvent(ev, day) {
  _wsEdit = ev ? Object.assign({}, ev) : { id: '', title: '', date: day || _wsSel || _wsToday(), time: '', type: '상담', customerId: '', customerName: '', memo: '', done: false };
  document.getElementById('evTitle').textContent = ev ? '일정 수정' : '새 일정';
  document.getElementById('evType').innerHTML = WS_TYPES.map(t => `<option${t.k === _wsEdit.type ? ' selected' : ''}>${t.k}</option>`).join('');
  document.getElementById('evName').value = _wsEdit.title;
  document.getElementById('evDate').value = _wsEdit.date;
  document.getElementById('evTime').value = _wsEdit.time || '';
  document.getElementById('evCust').value = _wsEdit.customerName || '';
  document.getElementById('evMemo').value = _wsEdit.memo || '';
  document.getElementById('evDone').checked = !!_wsEdit.done;
  document.getElementById('evDel').style.display = ev ? '' : 'none';
  document.getElementById('evOpenCust').style.display = _wsEdit.customerId ? '' : 'none';
  document.getElementById('evBack').hidden = false;
  setTimeout(() => document.getElementById('evName').focus(), 30);
}
function wsCloseEvent() { document.getElementById('evBack').hidden = true; _wsEdit = null; }
function _wsFindCust(name) {
  name = String(name || '').trim(); if (!name) return null;
  const hits = _wsCusts.filter(c => (c['고객명'] || '').trim() === name);
  return hits.length === 1 ? hits[0] : (hits[0] || null);
}
async function wsSaveEvent() {
  const e = _wsEdit; if (!e) return;
  e.title = document.getElementById('evName').value.trim();
  e.date = document.getElementById('evDate').value;
  e.time = document.getElementById('evTime').value;
  e.type = document.getElementById('evType').value;
  e.customerName = document.getElementById('evCust').value.trim();
  const c = _wsFindCust(e.customerName); e.customerId = c ? c.id : '';
  e.memo = document.getElementById('evMemo').value.trim();
  e.done = document.getElementById('evDone').checked;
  if (!e.date) { await showAlert('날짜를 고르세요.'); return; }
  if (!e.title && !e.customerName) { await showAlert('제목이나 고객 이름 중 하나는 입력하세요.'); return; }
  if (!e.title) e.title = `${e.customerName} ${e.type}`;
  const before = _wsEvents.slice();
  if (!e.id) { e.id = 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); e.created = Date.now(); _wsEvents.push(e); }
  else { const i = _wsEvents.findIndex(x => x.id === e.id); if (i >= 0) _wsEvents[i] = e; else _wsEvents.push(e); }
  try { await wsSaveEvents(); } catch (err) { _wsEvents = before; await showAlert('저장 실패: ' + (err.message || err)); return; }
  wsCloseEvent(); _wsSel = e.date; _wsMonth = new Date(e.date + 'T00:00'); wsRenderCal(); wsRenderSide(); wsRenderStat();
  showToast('📅 일정을 저장했습니다');
}
async function wsDeleteEvent() {
  const e = _wsEdit; if (!e || !e.id) return;
  if (!(await showConfirm(`'${e.title}' 일정을 지울까요?`, '일정 삭제'))) return;
  _wsEvents = _wsEvents.filter(x => x.id !== e.id);
  await wsSaveEvents(); wsCloseEvent(); wsRenderCal(); wsRenderSide(); wsRenderStat();
  showToast('🗑 일정을 지웠습니다');
}
async function wsToggleDone(id, on) {
  const e = _wsEvents.find(x => x.id === id); if (!e) return;
  e.done = on; await wsSaveEvents(); wsRenderCal(); wsRenderSide();
}

// ── 고객 화면(확장 고객 탭)을 띄우고, 특정 고객 열기 ──
function wsEnsureFrame() {
  const f = document.getElementById('cuFrame');
  if (!f.src) f.src = chrome.runtime.getURL('popup.html?full=1&tab=cust&solo=1&embed=1');
  return f;
}
// 달력·목록에서 고객 열기 — 항상 그 고객의 정보 화면으로
//   예전엔 고객 화면(프레임)이 늦게 뜨거나, 프레임의 고객 목록이 동기화 전 것이라 그 고객이 없거나(웹에서 새로 들어옴·같은 사람 합치기로 id 바뀜),
//   5초 안에 못 찾으면 그냥 전체 고객 목록에 머물렀음 → 준비될 때까지 기다리고, 목록을 새로 읽고, id → 웹 id → 이름 순으로 찾음
async function wsOpenCustomer(id, name) {
  wsShowView('cust');
  const f = wsEnsureFrame();
  let w = null;
  for (let i = 0; i < 80; i++) {   // 최대 20초: 고객 화면 준비
    try { w = f.contentWindow; if (w && w.cuStore && typeof w.cuOpenForm === 'function' && w.vaultIsUnlocked && w.vaultIsUnlocked()) break; } catch (e) {}
    w = null; await new Promise(r => setTimeout(r, 250));
  }
  if (!w) { showToast('고객 화면을 여는 중입니다 — 잠시 뒤 다시 눌러 주세요'); return; }
  const nm = String(name || '').replace(/\s+/g, '');
  const find = () => {
    const l = w.cuStore.list() || [];
    let c = l.find(x => x.id === id) || l.find(x => x.wsId && x.wsId === id);
    if (!c && nm) {
      const same = l.filter(x => String(x['고객명'] || '').replace(/\s+/g, '') === nm);
      const ref = _wsCusts.find(x => x.id === id);
      c = (ref && ref['연락처'] && same.find(x => String(x['연락처'] || '').replace(/\D/g, '') === String(ref['연락처']).replace(/\D/g, ''))) ||
        same.sort((a, b) => String(b['수정일'] || '').localeCompare(String(a['수정일'] || '')))[0];
    }
    return c;
  };
  let c = find();
  if (!c && w.cuStore.reload) { try { await w.cuStore.reload(); } catch (e) {} c = find(); }
  if (c) { w.cuOpenForm(c); return; }
  showToast(`'${name || '고객'}' 고객 정보를 찾지 못했습니다 — 지워졌거나 다른 고객과 합쳐졌을 수 있어요`);
}

// ── 화면 전환 ──
function wsShowView(v) {
  document.querySelectorAll('.ws-nav-btn').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  document.querySelectorAll('.ws-view').forEach(s => s.classList.toggle('active', s.id === 'view-' + v));
  const pane = document.getElementById('view-' + v);
  if (!vaultIsUnlocked()) { vaultRenderGate(pane); return; }
  if (v === 'cust') wsEnsureFrame();
  if (v === 'set') { wsRenderStat(); if (typeof sfRenderStatus === 'function') sfRenderStatus(); }
  try { history.replaceState(null, '', '#' + v); } catch (e) {}
}

// ── .ics 내보내기 ──
function wsExportIcs() {
  const esc = s => String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, m => '\\' + m);
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//sangdam-helper//pc-workspace//KO', 'CALSCALE:GREGORIAN'];
  _wsEvents.forEach(e => {
    const d = e.date.replace(/-/g, '');
    lines.push('BEGIN:VEVENT', 'UID:' + e.id + '@pc-workspace');
    if (e.time) {
      const t = e.time.replace(':', '') + '00';
      lines.push('DTSTART;TZID=Asia/Seoul:' + d + 'T' + t, 'DURATION:PT1H');
    } else {
      const nx = new Date(e.date + 'T00:00'); nx.setDate(nx.getDate() + 1);
      lines.push('DTSTART;VALUE=DATE:' + d, 'DTEND;VALUE=DATE:' + _wsYmd(nx).replace(/-/g, ''));
    }
    lines.push('SUMMARY:' + esc(`[${e.type}] ${e.title}`));
    const desc = [e.customerName ? '고객: ' + e.customerName : '', e.memo].filter(Boolean).join('\n');
    if (desc) lines.push('DESCRIPTION:' + esc(desc));
    lines.push('END:VEVENT');
  });
  lines.push('END:VCALENDAR');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/calendar' }));
  a.download = 'PC워크스페이스_일정_' + _wsToday() + '.ics';
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  showToast('📥 일정 ' + _wsEvents.length + '개를 내려받았습니다');
}

// ── 시작 ──
document.addEventListener('DOMContentLoaded', async () => {
  // 🔐 확장 로그인·관리자 승인(팝업에서 통과하면 extAuthOK 기록) — 통과 못 하면 막음
  const st = await new Promise(r => { try { chrome.storage.local.get(['extAuthOK'], v => r(v || {})); } catch (e) { r({}); } });
  if (!st.extAuthOK) {
    document.getElementById('wsAuth').style.display = 'flex';
    document.getElementById('wsAuthReload').onclick = () => location.reload();
    document.getElementById('wsAuthLogin').onclick = () => { try { chrome.windows.create({ url: chrome.runtime.getURL('popup.html?full=1'), type: 'popup', width: 460, height: 720 }); } catch (e) { window.open(chrome.runtime.getURL('popup.html?full=1')); } };
    try { chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.extAuthOK && ch.extAuthOK.newValue) location.reload(); }); } catch (e) {}   // 로그인되면 저절로 열림
    return;
  }
  document.getElementById('wsApp').style.display = '';

  document.querySelectorAll('.ws-nav-btn').forEach(b => b.addEventListener('click', () => wsShowView(b.dataset.view)));
  document.getElementById('calPrev').onclick = () => { _wsMonth = new Date(_wsMonth.getFullYear(), _wsMonth.getMonth() - 1, 1); wsRenderCal(); };
  document.getElementById('calNext').onclick = () => { _wsMonth = new Date(_wsMonth.getFullYear(), _wsMonth.getMonth() + 1, 1); wsRenderCal(); };
  document.getElementById('calToday').onclick = () => { _wsMonth = new Date(); _wsSel = _wsToday(); wsRenderCal(); wsRenderSide(); };
  document.getElementById('calAdd').onclick = () => wsOpenEvent(null);
  document.getElementById('calSearch').addEventListener('input', e => { _wsQuery = e.target.value; wsRenderCal(); wsRenderSide(); });
  document.getElementById('calGrid').addEventListener('click', e => {
    const cc = e.target.closest('[data-cust]'); if (cc) { wsOpenCustomer(cc.dataset.cust, cc.dataset.cname); return; }
    const chip = e.target.closest('[data-ev]');
    if (chip) { const ev = _wsEvents.find(x => x.id === chip.dataset.ev); if (ev) wsOpenEvent(ev); return; }
    const day = e.target.closest('[data-day]'); if (!day) return;
    _wsSel = _wsSel === day.dataset.day ? null : day.dataset.day; wsRenderCal(); wsRenderSide();
  });
  document.getElementById('calGrid').addEventListener('dblclick', e => { const day = e.target.closest('[data-day]'); if (day && !e.target.closest('[data-ev]')) wsOpenEvent(null, day.dataset.day); });
  document.getElementById('sideList').addEventListener('click', e => {
    const ck = e.target.closest('[data-done]'); if (ck) { wsToggleDone(ck.dataset.done, ck.checked); return; }
    const add = e.target.closest('[data-add]'); if (add) { wsOpenEvent(null, add.dataset.add); return; }
    const cc = e.target.closest('[data-cust]'); if (cc) { wsOpenCustomer(cc.dataset.cust, cc.dataset.cname); return; }
    const it = e.target.closest('[data-ev]'); if (it) { const ev = _wsEvents.find(x => x.id === it.dataset.ev); if (ev) wsOpenEvent(ev); }
  });
  document.getElementById('evSave').onclick = wsSaveEvent;
  document.getElementById('evCancel').onclick = wsCloseEvent;
  document.getElementById('evDel').onclick = wsDeleteEvent;
  document.getElementById('evOpenCust').onclick = () => { const id = _wsEdit && _wsEdit.customerId; wsCloseEvent(); if (id) wsOpenCustomer(id); };
  document.getElementById('evBack').addEventListener('click', e => { if (e.target.id === 'evBack') wsCloseEvent(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !document.getElementById('evBack').hidden) wsCloseEvent(); });
  document.getElementById('evBack').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) wsSaveEvent(); });
  document.getElementById('setIcs').onclick = wsExportIcs;
  document.getElementById('setPin').onclick = () => vaultChangePinFlow();
  document.getElementById('setGcPat').onclick = () => gcOpenPatternPanel();
  // 🔄 캘린더 동기화 설정
  const csRender = async () => {
    const o = await csOptions(), st = await csState();
    const t = x => x ? new Date(x).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' }) : '';
    document.getElementById('csWeb').checked = o.web; document.getElementById('csNaver').checked = o.naver; document.getElementById('csGoogle').checked = o.google || o.naver;
    const gs = document.getElementById('csGoogleSt'); gs.textContent = !(o.google || o.naver) ? '' : st.gErr ? '⚠ ' + st.gErr : st.gAt ? '✓ ' + t(st.gAt) : '대기 중'; gs.className = 'cs-st' + (o.google && st.gErr ? ' err' : ''); document.getElementById('csHide').checked = o.hideName;
    const w = document.getElementById('csWebSt'), n = document.getElementById('csNaverSt');
    w.textContent = !o.web ? '' : st.webErr ? '⚠ ' + st.webErr : st.webAt ? '✓ ' + t(st.webAt) : '대기 중'; w.className = 'cs-st' + (o.web && st.webErr ? ' err' : '');
    const co = await cusOptions(), cst = await cusState(), cu = document.getElementById('cusSt');
    document.getElementById('cusOn').checked = co.on;
    cu.textContent = !co.on ? '' : cst.err ? '⚠ ' + cst.err : cst.at ? '✓ ' + t(cst.at) + (cst.last && cst.last !== '바뀐 것 없음' ? ' · ' + cst.last : '') + (cst.warn ? ' · ⚠ ' + cst.warn : '') : '대기 중';
    cu.className = 'cs-st' + (co.on && cst.err ? ' err' : '');
    n.textContent = !o.naver ? '' : st.naverErr ? '⚠ ' + st.naverErr : st.naverAt ? '✓ ' + t(st.naverAt) + (st.naverCalName ? ' · ' + st.naverCalName : '') : '대기 중'; n.className = 'cs-st' + (o.naver && st.naverErr ? ' err' : '');
  };
  const csToggle = async (k, el, msg) => {
    if (el.checked && msg && !(await showConfirm(msg, '🔄 캘린더 동기화'))) { el.checked = false; return; }
    await csSetOptions({ [k]: el.checked }); csRender();
    if (el.checked) { await csSync({ interactive: true }); csRender(); }
  };
  document.getElementById('csWeb').onchange = e => csToggle('web', e.target, '웹 워크스페이스와 일정을 서로 맞춥니다.\n\n이 PC 의 일정(고객 이름 포함)이 웹 워크스페이스 서버에 저장되고, 웹 캘린더에서도 보이고 고칠 수 있게 됩니다.\n\n켤까요?');
  document.getElementById('csGoogle').onchange = e => csToggle('google', e.target, '웹 워크스페이스에 연동한 구글 캘린더와 일정을 서로 맞춥니다.\n\n이 PC 의 일정(고객 이름 포함)이 구글 캘린더에 저장되고, 구글 캘린더(와 네이버의 구글 연동 캘린더) 일정이 이 PC·웹으로 들어옵니다.\n\n켤까요?');
  document.getElementById('csNaver').onchange = e => csToggle('naver', e.target, '네이버 캘린더와 일정을 서로 맞춥니다.\n\n이 PC 의 일정(고객 이름 포함)이 네이버 캘린더에 저장되고, 핸드폰 네이버 캘린더에서도 보입니다.\n(이름을 가리려면 아래 「고객 이름을 가려서」 도 켜세요)\n\n켤까요?');
  document.getElementById('csHide').onchange = e => csToggle('hideName', e.target);
  document.getElementById('cusOn').onchange = async e => {
    const el = e.target;
    if (el.checked && !(await showConfirm('PC 고객과 웹 워크스페이스 고객을 서로 맞춥니다.\n\n이 PC 금고의 고객(연락처·주민등록번호·건강상태 포함)이 웹 워크스페이스 서버에 저장되고, 웹에서 고친 고객도 이 PC 로 들어옵니다.\n같은 사람(이름 + 전화·생년월일)은 하나로 합칩니다.\n\n켤까요?', '👤 고객 동기화'))) { el.checked = false; return; }
    await cusSetOptions({ on: el.checked }); csRender();
    if (el.checked) { try { await cusSync({ interactive: true, full: true }); } catch (err) { showToast('👤 고객 동기화 실패: ' + (err.message || err)); } csRender(); }
  };
  document.addEventListener('custsync-state', csRender);
  // 🔗 웹 워크스페이스 계정 — 확장 로그인 이메일과 웹 계정이 다르면 여기서 정함 (gcContactUserId)
  const accEl = document.getElementById('csAcc'), accSt = document.getElementById('csAccSt');
  (async () => { const v = (await new Promise(r => chrome.storage.local.get(['gcContactUserId'], x => r(x || {})))).gcContactUserId; if (v) accEl.value = v; else { try { accEl.placeholder = '자동으로 찾음: ' + (await _csOwners()).owner; } catch (e) { accEl.placeholder = '웹 로그인 아이디 (예: jmin1318@naver.com)'; } } accCheck(true); })();
  async function accCheck(quiet) {
    try {
      const { owner, ids } = await _csOwners();
      const cs = await _cusWebAll(ids), sc = await _csWebList(ids);
      accSt.className = 'cs-st'; accSt.textContent = `✓ ${owner} · 웹 고객 ${cs.filter(d => !d.is_deleted).length}명 · 일정 ${sc.length}개`;
      return true;
    } catch (e) { accSt.className = 'cs-st err'; accSt.textContent = '⚠ ' + (e.message || e); if (!quiet) showToast('🔗 ' + (e.message || e)); return false; }
  }
  document.getElementById('csAccChk').onclick = async () => {
    const v = accEl.value.trim();
    await new Promise(r => chrome.storage.local.set({ gcContactUserId: v }, r));
    accSt.textContent = '확인 중…'; await accCheck();
    syncBanner();
  };
  // 🔄 동기화 안내 띠 — 꺼져 있으면 한 번에 켜고 맞추기, 막혔으면 이유와 다시 시도
  async function syncBanner(msg, kind) {
    const el = document.getElementById('syncBanner'); if (!el) return;
    const o = await csOptions(), co = await cusOptions(), st = await csState(), cst = await cusState();
    if (msg) { el.hidden = false; el.className = 'ws-sync-banner ' + (kind || ''); el.innerHTML = `<span>${_wsEsc(msg)}</span>`; return; }
    if (!o.web || !co.on) {
      el.hidden = false; el.className = 'ws-sync-banner';
      el.innerHTML = '<span>🔄 이 PC 워크스페이스는 웹 워크스페이스와 <b>동기화가 꺼져 있습니다</b> (일정·고객) — PC마다 한 번 켜야 합니다.</span><button class="btn-primary" id="syncOnBtn">지금 켜고 맞추기</button>';
      document.getElementById('syncOnBtn').onclick = syncTurnOn; return;
    }
    const err = st.webErr || cst.err;
    if (err) {
      el.hidden = false; el.className = 'ws-sync-banner err';
      el.innerHTML = `<span>⚠ 웹 워크스페이스 동기화가 멈췄습니다 — ${_wsEsc(err)}</span><button class="btn-secondary" id="syncRetry">다시 시도</button>`;
      document.getElementById('syncRetry').onclick = syncTurnOn; return;
    }
    el.hidden = true;
  }
  async function syncTurnOn() {
    if (typeof vaultIsUnlocked === 'function' && !vaultIsUnlocked()) { showToast('🔒 먼저 PIN 을 입력해 금고를 열어 주세요'); return; }
    const co = await cusOptions();
    if (!co.on && !(await showConfirm('PC 워크스페이스와 웹 워크스페이스의 일정·고객을 서로 맞춥니다.\n\n이 PC 금고의 고객(연락처·주민등록번호·건강상태 포함)이 웹 워크스페이스 서버에 저장되고, 웹에서 고친 고객·일정도 이 PC 로 들어옵니다. 같은 사람은 하나로 합칩니다.\n\n켤까요?', '🔄 웹 워크스페이스 동기화'))) return;
    syncBanner('🔄 맞추는 중… (처음에는 고객이 많으면 1분쯤 걸릴 수 있어요)');
    if (!(await accCheck(true))) { syncBanner('⚠ 웹 워크스페이스 계정을 확인하지 못했습니다 — 설정 → 🔗 웹 워크스페이스 계정을 확인해 주세요 (' + accSt.textContent.replace(/^⚠ /, '') + ')', 'err'); return; }
    await csSetOptions({ web: true }); await cusSetOptions({ on: true });
    const out = [];
    try { const r = await csSync({ interactive: true }); out.push('일정: ' + ((r || []).join(', ') || '바뀐 것 없음')); } catch (e) { out.push('일정 ⚠ ' + (e.message || e)); }
    try { const r = await cusSync({ interactive: true, full: true }); out.push('고객: ' + ((r || []).join(', ') || '바뀐 것 없음')); } catch (e) { out.push('고객 ⚠ ' + (e.message || e)); }
    const bad = out.some(x => x.includes('⚠'));
    syncBanner((bad ? '⚠ ' : '✅ 동기화 완료 — ') + out.join(' · '), bad ? 'err' : 'ok');
    if (!bad) setTimeout(() => syncBanner(), 15000);
    csRender(); wsLoad();
  }
  document.addEventListener('calsync-state', () => syncBanner());
  document.addEventListener('custsync-state', () => syncBanner());
  document.addEventListener('vault-unlocked', () => syncBanner());
  setTimeout(() => syncBanner(), 500);
  document.getElementById('csNow').onclick = async () => {
    const r = await csSync({ interactive: true });
    let c = null; try { c = await cusSync({ interactive: true, full: true }); } catch (err) { showToast('👤 고객 동기화 실패: ' + (err.message || err)); }
    if (!r && !c) showToast('먼저 동기화할 곳(웹·네이버·고객)을 켜세요');
    csRender();
  };
  document.getElementById('csNaverTest').onclick = async () => {
    try { const r = await csNaverTest(); await showAlert(`✅ 네이버 캘린더에 연결되었습니다.\n\n일정을 넣을 캘린더: ${r.name}\n\n네이버에서 보이는 캘린더 (✏️ 쓰는 곳 · 📖 읽어 옴 · ⛔ 안 읽음)\n${r.lines.join('\n') || '(캘린더 목록 없음)'}`, '🟢 네이버 캘린더'); }
    catch (err) { await showAlert('❌ ' + (err.message || err), '🟢 네이버 캘린더'); }
    csRender();
  };
  document.addEventListener('calsync-state', csRender);
  document.addEventListener('calsync-state', wsRenderSyncSt);
  document.getElementById('calLegend').addEventListener('click', e => { if (e.target.closest('#calSyncSt')) wsShowView('set'); });
  document.addEventListener('calsync-pulled', () => wsLoad());
  csRender();
  document.getElementById('setGcGuide').onclick = () => gcOpenGuide();

  document.addEventListener('vault-unlocked', async () => {
    wsLoad();
    // 🔄 잠겨 있는 동안 백그라운드가 맞춘 내역 알려 주기 + 지금 한 번 더 맞추기
    try {
      const log = (await new Promise(r => chrome.storage.local.get(['sync_bglog'], x => r(x || {})))).sync_bglog || [];
      if (log.length) {
        const parts = []; log.forEach(x => (x.cust || []).concat(x.cal || []).forEach(t => parts.push(t)));
        chrome.storage.local.remove('sync_bglog');
        syncBanner(`🔄 잠겨 있는 동안 동기화된 내역 (${log.length}번): ` + parts.slice(-8).join(' · '), 'ok');
        setTimeout(() => syncBanner(), 20000);
      }
    } catch (e) {}
    setTimeout(async () => { try { await cusSync({}); } catch (e) {} try { await csSync({}); } catch (e) {} wsLoad(); }, 1500);
    const active = document.querySelector('.ws-view.active');
    if (active && active.id === 'view-cust') { const f = document.getElementById('cuFrame'); f.src = ''; wsEnsureFrame(); }
  });
  document.addEventListener('vault-synced', wsLoad);
  // 다른 창(확장 고객 탭 등)에서 고객을 바꾸면 달력의 고객 목록·생일도 맞춘다
  try { chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && (ch.vault_customers || ch.vault_events)) wsLoad(); }); } catch (e) {}

  const v = (location.hash || '').slice(1);
  wsShowView(['cal', 'cust', 'set'].includes(v) ? v : v === 'sync' ? 'set' : 'cal');
  // 🔄 팝업의 [🔄 동기화] 로 왔으면 동기화 카드로 바로 내려가 반짝 표시
  const goSync = () => { const c = document.getElementById('csCard'); if (!c) return; c.scrollIntoView({ behavior: 'smooth', block: 'start' }); c.style.transition = 'box-shadow .3s'; c.style.boxShadow = '0 0 0 3px #3182F6'; setTimeout(() => { c.style.boxShadow = ''; }, 2500); };
  if (v === 'sync') setTimeout(goSync, 300);
  window.addEventListener('hashchange', () => { if (location.hash === '#sync') { wsShowView('set'); setTimeout(goSync, 200); } });
  if (vaultIsUnlocked()) wsLoad();
});
