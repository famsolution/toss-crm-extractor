// ═══════════════════════════════════════════════════════════════════
// 🖍 보장분석 화면 표시 (crm.tossinsu.com/crm-v2/cover/*)
//   ① 형광펜 — 칸·줄을 눌러 칠하기. '이 고객' 은 그 고객에게만, '모든 고객' 은 같은 줄 이름에 공통 적용
//   ② 보험 순서 기억 — CRM에서 드래그로 바꾼 순서를 고객별로 기억했다가 다시 열면 그대로 맞춘다
//   ③ 글자 수정 — 칸의 글자를 화면에서만 바꾼다(CRM 서버 데이터는 그대로)
//
//   · CRM 화면 자체를 바꾸지 않고, 열 때마다 내 표시를 다시 입힌다. 기능을 끄면(팝업 체크 또는
//     도구 막대 ⏻) 화면은 원래 모습 그대로다.
//   · 표시는 '줄 이름(예: 질병입원의료비) × 보험(증권번호)' 로 찾는다 → 보험 순서가 바뀌거나
//     '보장분석 표 미리보기' 창에서도 같은 칸에 표시된다. CRM '이미지 복사' 는 화면을 그대로
//     그리므로 형광펜·수정 글자가 페인트프로로 가는 이미지에도 그대로 들어간다(2026-11 실측).
//   · 순서 맞추기는 CRM의 끌어 옮기기 기능을 키보드(스페이스·화살표)로 대신 움직인다 —
//     화면 칸을 직접 옮기지 않으므로 CRM 화면이 꼬이지 않는다.
//   · 글자 수정은 칸 안 글자 노드의 내용만 바꾼다(노드를 새로 만들거나 지우지 않음) — CRM(React)
//     화면이 깨지지 않게.
//   · 안전장치: 되돌리기(↶, Ctrl+Z) · 고객별 '원래대로' · 기능 끄기. 저장은 background 가
//     이 PC 전용 키로 암호화(anno_c_<고객번호>). 공통 규칙은 anno_rules.
// ═══════════════════════════════════════════════════════════════════
(function () {
  if (!/(^|\.)tossinsu\.com$/i.test(location.hostname)) return;
  if (window.__sdhAnnoBound) return;
  window.__sdhAnnoBound = true;

  const COLORS = [
    { k: 'y', name: '노랑', bg: 'rgba(255, 230, 0, 0.55)' },
    { k: 'g', name: '초록', bg: 'rgba(52, 211, 153, 0.45)' },
    { k: 'p', name: '분홍', bg: 'rgba(244, 114, 182, 0.45)' },
    { k: 'b', name: '파랑', bg: 'rgba(96, 165, 250, 0.45)' }
  ];
  const colorBg = k => (COLORS.find(c => c.k === k) || COLORS[0]).bg;
  const MARK = 'data-tce';            // 우리가 칠한 칸 표시 (원래 배경은 data-tce-bg 에 보관)

  let enabled = true;
  let cid = '';                       // 고객 번호 (주소 끝 숫자)
  let data = { hl: [], edits: [], order: null, badges: [], strikes: [], circles: [] };   // 이 고객 저장분
  let rules = [];                     // 공통 규칙 [{sec,row,color}]
  let curBadge = 's-keep', customBadge = '';   // 🏷 뱃지 모드에서 붙일 꼬리표
  let mode = 'edit';                  // '' | 'hl' | 'edit' — 기본은 글자 수정
  let curColor = 'y';
  let scope = 'one';                  // 'one' 이 고객 | 'all' 모든 고객
  const undo = [];                    // 되돌리기 스냅샷
  let applying = false;
  const editedNodes = new Map();      // cell → [{node, orig}]
  let lastOrderSig = '';
  let curGhost = null, ghostXY = null;
  // ⌨ 도구 단축키 — 숫자 키로 도구 고르기 (기본: 왼쪽부터 1·2·3…), 더보기에서 바꿈
  const TOOLS = [['mode-off', '보기'], ['mode-hl', '형광펜'], ['mode-edit', '글자'], ['mode-badge', '뱃지'], ['mode-strike', '사선'], ['mode-circle', '원'], ['mode-erase', '지우기']];
  const HK0 = {}; TOOLS.forEach(([a], i) => { HK0[a] = String(i + 1); });
  let hotkeys = Object.assign({}, HK0);
  try { chrome.storage.local.get(['anno_hotkeys'], v => { if (v && v.anno_hotkeys && typeof v.anno_hotkeys === 'object') hotkeys = Object.assign({}, HK0, v.anno_hotkeys); }); } catch (e) {}
  const hkOf = a => (hotkeys[a] && /^[0-9]$/.test(hotkeys[a])) ? hotkeys[a] : '';
  const GEN_LIST = ['🩺 1세대', '🩺 2-1세대', '🩺 2-2세대', '🩺 3세대', '🩺 4세대'];
  const isGenText = t => /^🩺 [\d-]+세대( 실비)?$/.test(String(t || ''));   // 예전 '🩺 3세대 실비' 도 같은 뱃지
  // 📊 1차 상담 — '1차 상담' 을 누르면 켜지고, TA·경고 상품을 누르거나 표시를 끄면 꺼짐. 그 사이엔 글자·형광펜 도구로 바꿔도 유지
  let consultOn = false;
  const CONSULT_TOOLS = /^(badge|strike|circle|erase)$/;
  const inConsult = () => !!(enabled && (consultOn || CONSULT_TOOLS.test(mode)));
  let ppMode = 'ask';   // 🎨 페인트프로로 보낼 때 표시: ask(물어보기) · with(포함) · plain(순서만) — content/paint-pro.js 와 같은 anno_pp_mode
  try { chrome.storage.local.get(['anno_pp_mode'], v => setTimeout(() => { if (v && /^(ask|with|plain)$/.test(v.anno_pp_mode || '')) { ppMode = v.anno_pp_mode; try { renderBar(); } catch (e) {} } }, 0)); chrome.storage.onChanged.addListener((ch, ar) => { if (ar === 'local' && ch.anno_pp_mode) { ppMode = ch.anno_pp_mode.newValue || 'ask'; try { renderBar(); } catch (e) {} } }); } catch (e) {}   // 🏷 커서를 따라다니는 반투명 뱃지
  let bdlHide = false;   // 🏷 뱃지 고르기 창을 ✕ 로 닫았는지 (뱃지 도구를 다시 고르면 다시 뜸)

  let replaying = false;
  let orderReady = false;             // 이 고객 화면에서 저장분 불러오기 + 순서 맞추기가 끝났는지
  let userTouchAt = 0;                // 사용자가 보험 머리칸을 직접 잡은 시각 (끌기·키보드)
  let autoFixes = 0;                  // CRM이 스스로 순서를 되돌렸을 때 다시 맞춘 횟수

  // ── background 저장소 ─────────────────────────────
  const send = msg => new Promise(r => { try { chrome.runtime.sendMessage(msg, x => { void chrome.runtime.lastError; r(x); }); } catch (e) { r(null); } });
  async function loadAll() {
    const st = await new Promise(r => { try { chrome.storage.local.get(['anno_enabled', 'anno_rules'], v => r(v || {})); } catch (e) { r({}); } });
    enabled = st.anno_enabled !== false;
    rules = Array.isArray(st.anno_rules) ? st.anno_rules : [];
    const res = cid ? await send({ action: 'annoLoad', cid }) : null;
    data = (res && res.ok && res.data) || { hl: [], edits: [], order: null };
    data.hl = data.hl || []; data.edits = data.edits || []; data.badges = data.badges || []; data.strikes = data.strikes || []; data.circles = data.circles || []; data.diffOv = data.diffOv || {}; data.warnOff = data.warnOff || {};
  }
  let mySaveAt = 0, myAt = 0;
  async function saveCustomer() { if (!cid) return; mySaveAt = Date.now(); const r = await send({ action: 'annoSave', cid, data }); if (r && r.at) myAt = r.at; }
  // 📁 폴더 동기화로 다른 PC 에서 고친 표시가 들어오면 지금 보는 고객 화면에 바로 반영
  try {
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area !== 'local' || !cid || !alive()) return;
      const c = ch['anno_c_' + cid]; if (!c || !c.newValue) return;
      if (c.newValue.at === myAt || Date.now() - mySaveAt < 1500) return;
      clearTimeout(remoteT); remoteT = setTimeout(reloadRemote, 300);
    });
  } catch (e) {}
  let remoteT = null;
  async function reloadRemote() {
    if (!cid || document.querySelector('[data-tce-ed]')) return;
    const myCid = cid;
    const res = await send({ action: 'annoLoad', cid }); if (cid !== myCid) return;
    closeEditor(); unpaintAll(); restoreEdits();
    data = (res && res.ok && res.data) || { hl: [], edits: [], order: null };
    data.hl = data.hl || []; data.edits = data.edits || []; data.badges = data.badges || []; data.strikes = data.strikes || []; data.circles = data.circles || []; data.diffOv = data.diffOv || {}; data.warnOff = data.warnOff || {};
    undo.length = 0; redo.length = 0;
    try { await replayOrder(); lastOrderSig = currentOrder().join(','); } catch (e) {}
    applyAll(); renderBar();
    toast('📁 다른 PC 에서 바뀐 표시를 불러왔습니다');
  }
  function saveRules() { try { chrome.storage.local.set({ anno_rules: rules }); } catch (e) {} }
  const redo = [];                    // 다시 실행(Ctrl+Shift+Z) 스냅샷
  function snapshot() { undo.push(JSON.stringify({ data, rules })); if (undo.length > 50) undo.shift(); redo.length = 0; renderBar(); }
  async function restoreSnap(s, msg) {
    const o = JSON.parse(s); data = o.data; rules = o.rules;
    closeEditor();
    await saveCustomer(); saveRules(); applyAll(); renderBar(); toast(msg);
  }
  async function doUndo() {
    const s = undo.pop(); if (!s) { toast('되돌릴 작업이 없습니다'); return; }
    redo.push(JSON.stringify({ data, rules }));
    await restoreSnap(s, '↶ 되돌렸습니다 (Ctrl+Shift+Z 로 다시 실행)');
  }
  async function doRedo() {
    const s = redo.pop(); if (!s) { toast('다시 실행할 작업이 없습니다'); return; }
    undo.push(JSON.stringify({ data, rules }));
    await restoreSnap(s, '↷ 다시 실행했습니다');
  }

  // ── 표 해석: 표 → 구역·줄 이름·보험 칸 ──────────────
  const norm = s => String(s || '').replace(/\s+/g, '');
  function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36) + s.length.toString(36); }
  // 칸 글자 — 우리가 붙인 뱃지·경고·사선의 글자는 빼고 읽음 (CRM 원래 글자만)
  const OURS_SEL = '[data-tce-bd],[data-tce-warn],[data-tce-strike],[data-tce-ghost]';
  function ctext(el) {
    if (!el) return '';
    if (!el.querySelector || !el.querySelector(OURS_SEL)) return el.textContent || '';
    let t = ''; const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) if (!(n.parentElement && n.parentElement.closest(OURS_SEL))) t += n.nodeValue;
    return t;
  }
  const cellText = c => norm(c && ctext(c));

  // 한 줄 → { label, labelCells:[], prod:[td...] }  (보험 칸 = 마지막 TH 뒤의 TD 들)
  function parseRow(tr) {
    const cells = Array.prototype.filter.call(tr.children, c => c.tagName === 'TD' || c.tagName === 'TH');
    let k = -1;
    cells.forEach((c, j) => { if (c.tagName === 'TH') k = j; });
    if (k < 0) return null;
    const prev = cells[k - 1];
    // 보장 표: [대분류][소분류][합계 TH][보험...] → 소분류 / 상세 표: [이름 TH][보험...] → TH
    const labelCell = (prev && prev.tagName === 'TD' && prev.rowSpan === 1) ? prev : cells[k];
    // 줄 전체 칠하기용 이름 칸 — 여러 줄에 걸친 칸(대분류·요약 상자)은 빼서 다른 줄까지 칠하지 않게
    return { label: cellText(labelCell), labelCells: cells.slice(0, k + 1).filter(c => c.rowSpan === 1), prod: cells.slice(k + 1).filter(c => c.tagName === 'TD') };
  }

  // 화면 하나(본문 또는 미리보기 창)의 표들을 해석. 보험 칸 키 = 증권번호(없으면 보험명) 해시
  function scanRoot(root) {
    const tables = Array.prototype.slice.call(root.querySelectorAll('table'));
    const parsed = tables.map(t => ({ t, rows: Array.prototype.map.call(t.querySelectorAll('tr'), tr => ({ tr, p: parseRow(tr) })).filter(x => x.p) }));
    let keys = null;
    for (const pt of parsed) {
      const r = pt.rows.find(x => x.p.label === '증권번호') || null;
      if (r) { keys = r.p.prod.map(c => 'n' + hash(cellText(c))); break; }
    }
    // 증권번호가 비었거나(-, 가려진 번호 등) 두 보험이 같으면 구분이 안 돼 순서를 못 다룬다
    //   → 그런 보험만 보험명·보험사·계약일 등을 합쳐 구분하고, 그래도 같으면 순번을 붙인다 (정상인 보험 키는 그대로라 저장된 순서 유지)
    if (keys) {
      const raw = (() => { for (const pt of parsed) { const r = pt.rows.find(x => x.p.label === '증권번호'); if (r) return r.p.prod.map(c => cellText(c).trim()); } return []; })();
      const cnt = {}; keys.forEach(k => { cnt[k] = (cnt[k] || 0) + 1; });
      const bad = keys.map((k, i) => cnt[k] > 1 || !/[0-9A-Za-z가-힣]{3,}/.test((raw[i] || '').replace(/[*●\-\s]/g, '')));
      if (bad.some(Boolean)) {
        const extraRows = [];
        for (const pt of parsed) pt.rows.forEach(x => { if (/^(보험명|상품명|보험사명|보험사|계약일|가입일|계약자|피보험자|월납보험료|보험료)$/.test(x.p.label) && x.p.prod.length === keys.length) extraRows.push(x.p); });
        const seen = {};
        keys = keys.map((k, i) => {
          if (!bad[i]) return k;
          let base = 'c' + hash([raw[i] || ''].concat(extraRows.map(p => cellText(p.prod[i]).trim())).join('|'));
          seen[base] = (seen[base] || 0) + 1;
          return seen[base] > 1 ? base + '_' + seen[base] : base;
        });
      }
    }
    if (!keys) {
      for (const pt of parsed) {
        const r = pt.rows.find(x => x.p.label === '보험명');
        if (r) { keys = r.p.prod.map(c => 'm' + hash(cellText(c))); break; }
      }
    }
    parsed.forEach(pt => { pt.sec = pt.rows.some(x => x.p.label === '증권번호' || x.p.label === '보험사명') ? 'info' : 'cat'; });
    // 보장분석 표만 대상 (상담 메모 등 다른 작은 표는 건드리지 않음): 보험 칸 수가 보험 수와 같은 줄이 있는 표
    const n = (keys || []).length;
    const only = n ? parsed.filter(pt => pt.rows.some(x => x.p.prod.length === n)) : [];
    return { parsed: only, keys: keys || [] };
  }
  function roots() {
    const out = [document];
    document.querySelectorAll('[role="dialog"]').forEach(d => out.push(d));
    return out;
  }
  // 본문 표만(미리보기 창 제외)
  function mainScan() {
    const s = scanRoot(document);
    s.parsed = s.parsed.filter(pt => !pt.t.closest('[role="dialog"]'));
    return s;
  }

  // ── 칠하기 / 지우기 ────────────────────────────────
  // 형광펜 = 글자 위에만 칠하기. 칸 안 글자 자리(Range 사각형)에 맞춘 색 띠를 칸 안에 깔고
  // 글자 '뒤' 에 둔다(z-index -1, 칸을 쌓임 맥락으로). CRM 글자 노드는 건드리지 않음(React 안전).
  // 이 띠도 화면의 일부라 '이미지 복사' 이미지에 그대로 들어간다.
  const HL = 'data-tce-hl';
  const painted = new Map();          // cell → color
  function paint(el, color) { painted.set(el, color); }
  function drawCell(el, color) {
    let ov = Array.prototype.find.call(el.children, c => c.hasAttribute(HL));
    if (ov) ov.textContent = '';
    const tr = textNodes(el);
    if (!tr.length) return;
    if (!el.hasAttribute(MARK)) {
      el.setAttribute('data-tce-pos', el.style.getPropertyValue('position') || '');
      el.setAttribute('data-tce-z', el.style.getPropertyValue('z-index') || '');
      const cs = getComputedStyle(el);
      if (cs.position === 'static') el.style.setProperty('position', 'relative');
      if (cs.zIndex === 'auto') el.style.setProperty('z-index', '0');   // 띠가 칸 배경 위·글자 아래에 오도록
    }
    el.setAttribute(MARK, color);
    if (!ov) {
      ov = document.createElement('div');
      ov.setAttribute(HL, '');
      ov.setAttribute('aria-hidden', 'true');
      ov.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;z-index:-1;pointer-events:none;';
      el.appendChild(ov);
    }
    const box = el.getBoundingClientRect();
    const k = box.width ? el.offsetWidth / box.width : 1;   // 미리보기 창 확대·축소 애니메이션 보정
    const bg = colorBg(color);
    tr.forEach(n => {
      const r = document.createRange(); r.selectNodeContents(n);
      Array.prototype.forEach.call(r.getClientRects(), q => {
        if (q.width < 1 || q.height < 1) return;
        const d = document.createElement('div');
        const x = (q.left - box.left) * k - el.clientLeft, y = (q.top - box.top) * k - el.clientTop;
        const w = q.width * k, h = q.height * k;
        d.style.cssText = `position:absolute;left:${(x - 2).toFixed(1)}px;top:${(y + h * 0.08).toFixed(1)}px;width:${(w + 4).toFixed(1)}px;height:${(h * 0.9).toFixed(1)}px;background:${bg};border-radius:3px;`;
        ov.appendChild(d);
      });
    });
  }
  // ⚠ 경고 — 위쪽 표에서 '갱신'(비갱신 제외)과, 납입기간 줄의 20년 초과 기간에 굵은 빨간 원(깜빡임) + '경고'
  const WARN = 'data-tce-warn';
  // ── ⚠ 경고 규칙 (⚙ 경고 조건 창에서 추가·수정·삭제, 모든 고객 공통) ──
  const WF = [
    { k: 'name', t: '상품명', row: /^보험명$/, kind: 'text' },
    { k: 'co', t: '보험사명', row: /^보험사명$/, kind: 'text' },
    { k: 'renew', t: '갱신 유무', row: /^갱신유무$/, kind: 'text' },
    { k: 'status', t: '계약상태', row: /^계약상태$/, kind: 'text' },
    { k: 'paying', t: '납입 여부', row: /^납입여부$/, kind: 'text' },
    { k: 'payYears', t: '납입기간(년)', row: /납입기간/, kind: 'num' },
    { k: 'prem', t: '월납보험료(원)', row: /^월납보험료$/, kind: 'num' },
    { k: 'age', t: '계약 후 지난 기간(년)', row: /^계약일$/, kind: 'num' },
    { k: 'paid', t: '기납보험료(원)', row: /^기납보험료$/, kind: 'num' },
    { k: 'total', t: '총보험료(원)', row: /^총보험료$/, kind: 'num' },
    { k: 'cov', t: '특약·보장 목록', row: null, kind: 'text' },
    { k: 'who', t: '피보험자', row: null, kind: 'who' }
  ];
  const WOPS = { text: [['has', '포함'], ['not', '미포함']], num: [['ge', '이상'], ['le', '이하'], ['gt', '초과'], ['lt', '미만']], who: [['is', '이(가)']] };
  const DEFAULT_WRULES = [
    { id: 'renew', on: true, name: '갱신형 보험·특약', conds: [{ f: 'renew', op: 'has', v: '갱신형' }, { f: 'renew', op: 'not', v: '비갱신' }, { f: 'name', op: 'not', v: '실손, 실비' }], show: 'line', at: ['renew'] },
    { id: 'pay20', on: true, name: '납입기간 20년 초과', conds: [{ f: 'payYears', op: 'gt', v: '20' }], show: 'line', at: ['payYears'] },
    { id: 'ci', on: true, name: 'CI 특약', conds: [{ f: 'cov', op: 'has', v: 'CI' }, { f: 'name', op: 'not', v: '리빙케어' }], show: 'badge', at: ['name'], text: '⚠ CI', color: 'warn', count: true, numTag: 'CI' },
    { id: 'living', on: true, name: 'CI보험 (리빙케어) 진단금', conds: [{ f: 'name', op: 'has', v: '리빙케어' }, { f: 'cov', op: 'has', v: '진단' }], show: 'badge', at: ['name'], text: 'CI보험', color: 'warn', count: true, above: true },
    { id: 'drv', on: true, name: '운전자·화재 보험료', conds: [{ f: 'name', op: 'has', v: '운전자, 화재, 하우스, 주택' }, { f: 'prem', op: 'ge', v: '15000' }], show: 'line', at: ['prem'] },
    { id: 'new100', on: true, name: '고액 신규 계약', conds: [{ f: 'prem', op: 'ge', v: '100000' }, { f: 'age', op: 'le', v: '3' }], show: 'line', at: ['prem', 'age'] },
    { id: 'x3', on: true, name: '갱신 인상 안내', conds: [{ f: 'renew', op: 'has', v: '갱신형 보험' }, { f: 'name', op: 'not', v: '실손, 실비' }], show: 'badge', at: ['prem'], text: '최대 3배 인상 예정', color: 'warn', count: false, big: true },
    { id: 'conv', on: true, name: '계약 전환 안내', conds: [{ f: 'name', op: 'has', v: '305, 315, 325, 335, 345, 355' }], show: 'badge', at: ['name'], text: '계약 전환 안내 확인 필요', color: 'warn', count: true, above: true },
    { id: 'over25', on: true, name: '보험료 과납입 (납입 25년 이상)', conds: [{ f: 'payYears', op: 'ge', v: '25' }], show: 'badge', at: ['payYears'], text: '보험료 과납입', color: 'warn', count: true, big: true, order: 1 },
    { id: 'add25', on: true, name: '비갱신 25년납 이상 추가납', conds: [{ f: 'payYears', op: 'ge', v: '25' }, { f: 'renew', op: 'has', v: '비갱신' }], show: 'badge', at: ['payYears'], text: '약{납입년}% 추가납', color: 'warn', count: false, big: true },
    { id: 'tot100', on: true, name: '갱신형 100세까지 총 보험료', conds: [{ f: 'renew', op: 'has', v: '갱신형' }, { f: 'renew', op: 'not', v: '비갱신' }, { f: 'who', op: 'is', v: '본인' }, { f: 'name', op: 'not', v: '실손, 실비' }], show: 'badge', at: ['total'], text: '100세까지 약 {100세총액}', color: 'warn', count: false, big: true },
    { id: 'yrs', on: true, name: '100세 기준 납입 연수 (갱신형 보험)', conds: [{ f: 'renew', op: 'has', v: '갱신형 보험' }, { f: 'who', op: 'is', v: '본인' }, { f: 'name', op: 'not', v: '실손, 실비' }], show: 'badge', at: ['payYears'], text: '{100-나이}년납', color: 'care', count: false, big: true, order: 2 },
    { id: 'yrs2', on: true, name: '100세 기준 납입 연수 (갱신형 특약)', conds: [{ f: 'renew', op: 'has', v: '갱신형 특약' }, { f: 'who', op: 'is', v: '본인' }, { f: 'name', op: 'not', v: '실손, 실비' }], show: 'badge', at: ['payYears'], text: '{100-나이}년납 특약', color: 'note', count: false, big: true, order: 3 }
  ];
  const WEXCL0 = '자동차보험, CM개인용';
  let wRules = JSON.parse(JSON.stringify(DEFAULT_WRULES)), wExcl = WEXCL0;
  try { chrome.storage.local.get(['anno_wrules', 'anno_wexcl', 'anno_wdefs', 'anno_wexcl_v'], v => setTimeout(() => {   // (아래 도우미 함수가 준비된 뒤 실행)
    if (v && Array.isArray(v.anno_wrules)) {
      wRules = v.anno_wrules;
      // 예전 '100세 기준 납입 연수'(갱신형 보험·특약 함께)를 보험용으로 바꿈 — 특약은 새 조건('N년납 특약')이 맡음
      const old = wRules.find(r => r.id === 'yrs' && (r.conds || []).some(c => c.f === 'renew' && c.op === 'has' && nsp(c.v) === '갱신형'));
      wRules.forEach(r => (r.conds || []).forEach(c => { if (c.f === 'name' && c.op === 'not' && nsp(c.v) === '실손') { c.v = '실손, 실비'; saveWRules(); } }));   // 실비도 실손과 같이 제외
      { const y2 = wRules.find(r => r.id === 'yrs2'); if (y2 && y2.color === 'care' && !y2.__c2) { y2.color = 'note'; y2.__c2 = 1; saveWRules(); } }   // 'N년납 특약'은 보라색
      wRules.forEach(r => { if (r.text === '{100-나이}년 납입') { r.text = '{100-나이}년납'; saveWRules(); } });   // '53년 납입' → '53년납'
      { const dv = wRules.find(r => r.id === 'drv'); const c = dv && (dv.conds || []).find(c => c.f === 'name' && c.op === 'has'); if (c && !dv.__house) { const ws = wWords(c.v); ['하우스', '주택'].forEach(w => { if (!ws.includes(w)) ws.push(w); }); c.v = ws.join(', '); dv.__house = 1; saveWRules(); } }   // 하우스·주택 = 화재보험
      { const cv = wRules.find(r => r.id === 'conv'); if (cv && !cv.__above) { cv.above = true; cv.__above = 1; saveWRules(); } }
      { const lv = wRules.find(r => r.id === 'living'); if (lv && !lv.__above) { lv.above = true; lv.text = 'CI보험'; delete lv.numTag; lv.__above = 1; saveWRules(); } }
      { const lv = wRules.find(r => r.id === 'living'), ci = wRules.find(r => r.id === 'ci');   // 리빙케어는 CI 특약이 있어도 'CI보험' 하나로 (상품 위)
        if (lv && !lv.__ci2) { lv.conds = (lv.conds || []).filter(c => !(c.f === 'cov' && c.op === 'not' && nsp(c.v) === 'CI')); lv.__ci2 = 1; saveWRules(); }
        if (ci && !ci.__noliv) { ci.conds = ci.conds || []; if (!ci.conds.some(c => c.f === 'name' && c.op === 'not' && /리빙케어/.test(c.v))) ci.conds.push({ f: 'name', op: 'not', v: '리빙케어' }); ci.__noliv = 1; saveWRules(); } }   // 리빙케어 CI보험도 상품 위 경고 표시 위로   // '계약 전환 안내'는 상품 위 경고 표시 위로
      const x3 = wRules.find(r => r.id === 'x3'); if (x3 && x3.big === undefined) { x3.big = true; saveWRules(); }   // '최대 3배 인상 예정' 크게
      wRules.forEach(r => { if ((r.id === 'yrs' || r.id === 'yrs2' || r.id === 'tot100') && !r.__nosil) { r.conds = r.conds || []; if (!r.conds.some(c => c.f === 'name' && c.op === 'not' && /실손/.test(c.v))) r.conds.push({ f: 'name', op: 'not', v: '실손, 실비' }); r.__nosil = 1; saveWRules(); } });   // 실손·실비는 100세 기준 N년납 안 붙임
      if (old) { const fresh = DEFAULT_WRULES.find(d => d.id === 'yrs'); old.conds = JSON.parse(JSON.stringify(fresh.conds)); old.name = fresh.name; saveWRules(); }
      // 업데이트로 새로 생긴 기본 조건은 한 번만 더해 줌 (지운 기본 조건은 되살리지 않음)
      const seen = Array.isArray(v.anno_wdefs) ? v.anno_wdefs : wRules.map(r => r.id);
      const add = DEFAULT_WRULES.filter(d => !seen.includes(d.id) && !wRules.some(r => r.id === d.id));
      if (add.length) { wRules = wRules.concat(JSON.parse(JSON.stringify(add))); saveWRules(); }
    }
    if (v && typeof v.anno_wexcl === 'string') wExcl = v.anno_wexcl;
    if (!(v && v.anno_wexcl_v >= 2)) {   // 업데이트: 'CM개인용' 상품도 경고에서 뺌 (한 번만 더함)
      if (!wWords(wExcl).some(w => nsp(w).toLowerCase() === 'cm개인용')) wExcl = wExcl.trim() ? wExcl.trim().replace(/,\s*$/, '') + ', CM개인용' : 'CM개인용';
      try { chrome.storage.local.set({ anno_wexcl: wExcl, anno_wexcl_v: 2 }); } catch (e) {}
    }
    scheduleApply();
  }, 0)); } catch (e) {}
  function saveWRules() { try { chrome.storage.local.set({ anno_wrules: wRules, anno_wexcl: wExcl, anno_wdefs: DEFAULT_WRULES.map(d => d.id) }); } catch (e) {} }
  const wWords = v => String(v || '').split(/[,，、]/).map(x => x.trim()).filter(Boolean);
  const nsp = x => String(x || '').replace(/\s+/g, '');
  // 금액을 '1억 2,346만원' 처럼
  function wonKo(n) {
    n = Math.round(n); const eok = Math.floor(n / 1e8), man = Math.round((n % 1e8) / 1e4);
    if (eok && man) return `${eok}억 ${man.toLocaleString('ko-KR')}만원`;
    if (eok) return `${eok}억원`;
    return man ? `${man.toLocaleString('ko-KR')}만원` : `${n.toLocaleString('ko-KR')}원`;
  }
  function wHas(text, word) {
    if (/^[A-Za-z]+$/.test(word)) return new RegExp('(^|[^A-Za-z])' + word + '([^A-Za-z]|$)').test(text);
    if (/^\d+$/.test(word)) return new RegExp('(^|\\D)' + word + '(\\D|$)').test(text);   // 숫자는 다른 숫자에 붙은 건 안 셈 (3055 ≠ 305)
    return nsp(text).toLowerCase().includes(nsp(word).toLowerCase());   // 영문 대소문자 무시 (cm개인용 = CM개인용)
  }
  const reEsc = w => nsp(w).split('').map(ch => ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*');
  // 조건 하나 검사
  function wTest(c, vals) {
    const F = WF.find(x => x.k === c.f); if (!F) return false;
    const v = vals[c.f];
    if (F.kind === 'who') return c.v === '다른 사람' ? v === 'other' : v === 'self';
    if (F.kind === 'num') { const n = parseFloat(String(c.v).replace(/,/g, '')); if (v == null || isNaN(n)) return false; return c.op === 'ge' ? v >= n : c.op === 'le' ? v <= n : c.op === 'gt' ? v > n : v < n; }
    const ws = wWords(c.v); if (!ws.length) return true;
    const hit = ws.some(w => wHas(v || '', w));
    return c.op === 'not' ? !hit : hit;
  }
  // 밑줄 칠 부분(정규식) — 같은 항목에 '포함' 조건이 있으면 그 낱말, 아니면 항목별 값 모양
  function wUnderline(rule, f) {
    const c = (rule.conds || []).find(x => x.f === f && x.op === 'has');
    if (c && wWords(c.v).length) return wWords(c.v).map(reEsc).join('|');
    if (f === 'payYears') return '\\d+\\s*년';
    if (f === 'prem') return '\\d[\\d,]*(?:\\s*원)?';
    if (f === 'age') return '\\d{4}[-.\\/]\\d{1,2}[-.\\/]\\d{1,2}';
    return '\\S(?:.*\\S)?';
  }
  function wSummary(r) {
    const cs = (r.conds || []).map(c => {
      const F = WF.find(x => x.k === c.f) || { t: c.f, kind: 'text' };
      if (F.kind === 'who') return `피보험자가 ${c.v}`;
      if (F.kind === 'num') return `${F.t} ${Number(String(c.v).replace(/,/g, '')).toLocaleString('ko-KR')} ${(WOPS.num.find(o => o[0] === c.op) || [, ''])[1]}`;
      return `${F.t}에 '${c.v}' ${c.op === 'not' ? '없음' : '있음'}`;
    }).join(' · ');
    const at = (r.at || []).map(k => (WF.find(x => x.k === k) || { t: k }).t).join('·');
    return `${cs || '조건 없음'} → ${at}에 ${r.show === 'badge' ? `「${r.text || ''}」 뱃지` : '밑줄 경고'}`;
  }
  // 실손 세대 — 계약일 기준 (1세대 ~2009.09 / 2-1세대 ~2013.03 / 2-2세대 ~2017.03 / 3세대 ~2021.06 / 4세대)
  function silsonGen(t) {
    const d = String(t).match(/(\d{4})[-.\/](\d{1,2})/); if (!d) return null;
    const ym = +d[1] * 12 + +d[2];
    return ym <= 2009 * 12 + 9 ? '1세대' : ym <= 2013 * 12 + 3 ? '2-1세대' : ym <= 2017 * 12 + 3 ? '2-2세대' : ym <= 2021 * 12 + 6 ? '3세대' : '4세대';
  }
  // 실손 재가입(재계약) 시점 — 2-2세대·3세대 15년마다, 4세대 5년마다 (1세대·2-1세대는 재가입 없이 갱신만)
  function silsonRenew(g, t) {
    const per = g === '4세대' ? 5 : (g === '2-2세대' || g === '3세대') ? 15 : 0;
    if (!per) return null;   // 1세대·2-1세대는 재가입 없음
    const d = String(t).match(/(\d{4})[-.\/](\d{1,2})[-.\/](\d{1,2})/); if (!d) return null;
    const now = new Date(); let y = +d[1];
    let nx = new Date(y, +d[2] - 1, +d[3]);
    while (nx <= now) { y += per; nx = new Date(y, +d[2] - 1, +d[3]); }
    const mo = (nx.getFullYear() - now.getFullYear()) * 12 + nx.getMonth() - now.getMonth();
    const p2 = n => String(n).padStart(2, '0');
    return { y: nx.getFullYear(), t: `재가입 ${nx.getFullYear()}.${p2(nx.getMonth() + 1)}.${p2(nx.getDate())} (${per}년 주기)`, soon: mo <= 12 };
  }
  const WARN_RE = /(\d+)\s*년|갱신형?/g;
  const warnCells = new Map();   // 칸 → 납입기간 줄인가
  let warnKeys = new Set();       // 경고가 하나라도 있는 보험(번호표에 '경고')
  let ciKeys = new Set();         // CI 특약이 있는 보험(번호표에 'CI')
  let chkKeys = new Set();        // 치아보험 — 경고 대신 '확인' (경고 개수·모으기에서 빠짐)
  let tagKeys = new Map();        // 보험 → 번호표 경고 옆 꼬리말(예: CI)
  let aboveKeys = new Map();      // 보험 → 번호표 '경고' 위에 띄울 글(예: 계약 전환 안내 확인 필요)
  let orderKeys = new Map();      // 보험 → '⚠ 경고' 모으기 순서(작을수록 왼쪽): 과납입 1 · 년납 2 · 년납 특약 3
  const RULE_ORDER = { over25: 1, yrs: 2, yrs2: 3 };
  const warnHit = (m, pay, noRenew) => m[1] ? (pay && +m[1] > 20) : !noRenew;   // 실손 상품의 '갱신'은 경고 안 함
  let warnOn = true;
  try { chrome.storage.local.get(['anno_warn'], v => { warnOn = !(v && v.anno_warn === false); scheduleApply(); }); } catch (e) {}
  // CI 특약 — 아래 '상품별 보장목록'의 표(보장·특약 어느 쪽이든 보이는 것)에 'CI' 낱말이 있으면 그 상품 이름을 기억
  const ciNames = new Set();
  const covText = new Map();   // 상품 이름 → 아래 '상품별 보장목록' 표 글자 (보이는 쪽, 한 번 본 건 기억)
  const covRen = new Map();    // 상품 이름 → { silRen: 실비 대분류 갱신 특약 수, otherRen: 그 밖의 갱신 특약 수 }
  function scanCI() {
    document.querySelectorAll('table').forEach(t => {
      if (t.closest('[role="dialog"]') || t.closest('[data-tce-ui]')) return;
      const head = t.querySelector('tr'); if (!head || !/보장명/.test(head.textContent || '')) return;
      const tt = t.textContent || '';
      // 🩺 갱신 특약을 보장 대분류로 나눠 셈 — '실비' 대분류의 갱신은 갱신으로 보지 않기 위해
      const hd = Array.prototype.map.call(head.children, c => nsp(c.textContent));
      const iCat = hd.findIndex(x => /^보장대분류$/.test(x)), iNm = hd.findIndex(x => /^보장명$/.test(x));
      const rc = { silRen: 0, otherRen: 0 };
      if (iCat >= 0 && iNm >= 0) Array.prototype.slice.call(t.querySelectorAll('tr'), 1).forEach(r => {
        const cs = Array.prototype.filter.call(r.children, c => /^T[DH]$/.test(c.tagName)), off = cs.length - hd.length;
        const cat = nsp((cs[iCat + off] || {}).textContent), nm = nsp((cs[iNm + off] || {}).textContent);
        if (!/갱신/.test(nm.replace(/비갱신/g, ''))) return;
        if (/^(실비|실손)/.test(cat)) rc.silRen++; else rc.otherRen++;
      });
      // 카드 머리의 상품명 — 표 밖의 글자 중 위쪽 표 '보험명' 과 같은 것
      let card = t; while (card.parentElement && card.parentElement !== document.body && card.parentElement.querySelectorAll('table').length === 1) card = card.parentElement;
      const w = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
      for (let x = w.nextNode(); x; x = w.nextNode()) { if (x.parentElement && x.parentElement.closest('table')) continue; const v = x.nodeValue.trim(); if (v.length >= 2) { const old = covText.get(v) || ''; if (!old.includes(tt)) covText.set(v, old + ' ' + tt); if (rc.silRen || rc.otherRen) covRen.set(v, rc); } }
    });
  }
  function drawCI(el) {
    if (!el.hasAttribute('data-tce-wnc')) {
      el.setAttribute('data-tce-wnc', el.style.getPropertyValue('position') || '-');
      if (getComputedStyle(el).position === 'static') el.style.setProperty('position', 'relative');
    }
    const tag = document.createElement('div'); tag.setAttribute(WARN, ''); tag.setAttribute('aria-hidden', 'true'); tag.className = 'tce-warn tce-warn-ci'; tag.textContent = '⚠ CI';
    tag.style.cssText = 'position:absolute;right:3px;top:3px;pointer-events:none;z-index:5;display:block;font:800 11px/1 "Pretendard",-apple-system,"Malgun Gothic",sans-serif;color:#fff;background:#EF2B2B;border-radius:6px;padding:3px 6px;white-space:nowrap;box-shadow:0 2px 6px rgba(239,43,43,.4);';
    el.appendChild(tag);
  }
  function drawWarn(el, pay) {
    const info = pay || {};
    const RE0 = info.res && info.res.length ? new RegExp(info.res.map(x => '(?:' + x + ')').join('|'), 'g') : null;
    Array.prototype.filter.call(el.children, c => c.hasAttribute(WARN)).forEach(c => c.remove());
    if (getComputedStyle(el).display === 'none') return;
    if (!el.hasAttribute('data-tce-wnc')) {
      el.setAttribute('data-tce-wnc', el.style.getPropertyValue('position') || '-');
      if (getComputedStyle(el).position === 'static') el.style.setProperty('position', 'relative');
    }
    const box = el.getBoundingClientRect(); const k = box.width ? el.offsetWidth / box.width : 1;
    // 같은 줄 글자의 오른쪽 끝(칸 기준) — '경고'가 뒤따르는 글자를 가리지 않게
    const lineEnd = (n0, q0) => { let end = 0; textNodes(el).forEach(t => { const r = document.createRange(); r.selectNodeContents(t); Array.prototype.forEach.call(r.getClientRects(), q => { if (q.width > 0 && Math.abs((q.top + q.bottom) / 2 - (q0.top + q0.bottom) / 2) < q0.height / 2) end = Math.max(end, (q.right - box.left) * k - el.clientLeft); }); }); return end; };
    textNodes(el).forEach(n => {
      if (!RE0) return;
      const v = n.nodeValue; const RE = RE0; RE.lastIndex = 0; let m;
      while ((m = RE.exec(v))) {
        if (!m[0]) { RE.lastIndex++; continue; }
        const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
        const q = r.getBoundingClientRect(); if (q.width < 1) continue;
        const x = (q.left - box.left) * k - el.clientLeft, y = (q.top - box.top) * k - el.clientTop, w = q.width * k, h = q.height * k;
        // 굵은 빨간 밑줄 + 낱말 끝 위에 '경고'
        const CL = info.chk ? '#2563EB' : '#EF2B2B';   // 치아보험은 파란 '확인'
        const o = document.createElement('div'); o.setAttribute(WARN, ''); o.setAttribute('aria-hidden', 'true'); o.className = info.chk ? 'tce-chk' : 'tce-warn';
        o.style.cssText = `position:absolute;left:${(x - 1).toFixed(1)}px;top:${(y + h - 1).toFixed(1)}px;width:${(w + 2).toFixed(1)}px;height:3px;`
          + `background:${CL};border-radius:2px;pointer-events:none;z-index:4;`;
        // '경고'는 밑줄 오른쪽, 깜빡이지 않음
        const tag = document.createElement('div'); tag.setAttribute(WARN, ''); tag.setAttribute('aria-hidden', 'true'); tag.className = 'tce-warn-t'; tag.textContent = info.chk ? '확인' : '경고';
        tag.style.cssText = `display:block;font:800 10px/1 "Pretendard",-apple-system,"Malgun Gothic",sans-serif;color:#fff;background:${CL};border-radius:5px;padding:2px 4px;white-space:nowrap;box-shadow:0 2px 6px ${info.chk ? 'rgba(37,99,235,.35)' : 'rgba(239,43,43,.4)'};`;
        tag.style.cssText += `;position:absolute;left:${(Math.max(x + w, lineEnd(n, q)) + 4).toFixed(1)}px;top:${(y + h - 7).toFixed(1)}px;pointer-events:none;z-index:5;`;   // 밑줄 오른쪽 끝에
        el.appendChild(o); el.appendChild(tag);
      }
    });
    if (info.ci) drawCI(el);
  }
  function drawAll() { painted.forEach((color, el) => { if (el.isConnected) drawCell(el, color); }); warnCells.forEach((pay, el) => { if (el.isConnected) drawWarn(el, pay); }); }
  function unWarnAll() {
    warnCells.clear(); warnKeys = new Set(); ciKeys = new Set(); chkKeys = new Set(); tagKeys = new Map(); aboveKeys = new Map(); orderKeys = new Map();
    document.querySelectorAll('[' + WARN + ']').forEach(e => e.remove());
    document.querySelectorAll('[data-tce-wnc]').forEach(c => {
      const v = c.getAttribute('data-tce-wnc');
      if (v && v !== '-') c.style.setProperty('position', v); else if (!c.hasAttribute(MARK) && !c.hasAttribute('data-tce-bdc')) c.style.removeProperty('position');
      c.removeAttribute('data-tce-wnc');
    });
  }
  function unpaintAll() {
    painted.clear();
    document.querySelectorAll('[' + HL + ']').forEach(el => el.remove());
    document.querySelectorAll('[' + MARK + ']').forEach(el => {
      const pos = el.getAttribute('data-tce-pos'), z = el.getAttribute('data-tce-z');
      if (pos) el.style.setProperty('position', pos); else el.style.removeProperty('position');
      if (z) el.style.setProperty('z-index', z); else el.style.removeProperty('z-index');
      el.removeAttribute(MARK); el.removeAttribute('data-tce-pos'); el.removeAttribute('data-tce-z');
    });
  }
  // 칸 너비가 바뀌면(창 크기, 순서 변경 중, 미리보기 창 애니메이션) 띠 위치를 다시 맞춘다
  let redrawTimer = null;
  function scheduleRedraw() { clearTimeout(redrawTimer); redrawTimer = setTimeout(() => { applying = true; try { drawAll(); } finally { setTimeout(() => { applying = false; }, 0); } }, 120); }
  window.addEventListener('resize', scheduleRedraw);
  let rsT = null; window.addEventListener('resize', () => { clearTimeout(rsT); rsT = setTimeout(scheduleApply, 250); });   // 칸 폭이 바뀌면 뱃지 크기·자리 다시 맞춤
  function restoreEdits() {
    editedNodes.forEach(list => list.forEach(x => { try { if (x.node.nodeValue !== x.orig) x.node.nodeValue = x.orig; } catch (e) {} }));
    editedNodes.clear();
    document.querySelectorAll('[data-tce-unit],[data-tce-newtxt]').forEach(el => el.remove());
    document.querySelectorAll('[data-tce-edc]').forEach(el => { const st = el.getAttribute('data-tce-edc'); if (st) el.setAttribute('style', st); else el.removeAttribute('style'); el.removeAttribute('data-tce-edc'); });
    document.querySelectorAll('[data-tce-ed]').forEach(el => { el.removeAttribute('data-tce-ed'); el.removeAttribute('title'); el.style.removeProperty('outline'); el.style.removeProperty('outline-offset'); });
  }
  function textNodes(el) {
    const out = []; const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) if (n.nodeValue.trim() && !(n.parentElement && n.parentElement.closest('[' + HL + '],' + OURS_SEL))) out.push(n);
    return out;
  }
  function originalText(cell) {
    const l = editedNodes.get(cell);
    return l ? l.map(x => x.orig).join('').trim() : ctext(cell).trim();
  }
  // ✏️ 고친 글자 넣기 — CRM 금액 칸('2,000' 진한 글자 + '만원' 옅은 글자)과 똑같은 모양으로
  //   · "3000만원" / "3,000 만원" / 금액 칸에 숫자만 → 천 단위 쉼표 + 단위는 CRM 단위 글자 모양
  //   · 빈 칸('-')처럼 단위 글자가 없던 칸은 같은 표의 금액 칸 모양을 본떠 단위 글자를 붙인다
  //   · color 를 고르면 그 색, 아니면 CRM 금액 숫자 색(진한 색) — 옅은 회색 칸에서도 잘 보이게
  //   · text 가 '' 이면 칸을 비운다
  const AMT_RE = /^\s*([+\-]?\d[\d,]*(?:\.\d+)?)\s*(만\s*원|천\s*원|억\s*원|원|만|억)?\s*$/;
  const UNIT_RE = /(원|만|억)/;
  function fmtNum(n) {
    const neg = /^-/.test(n), raw = n.replace(/[,+\-]/g, ''), [i, d] = raw.split('.');
    return (neg ? '-' : '') + Number(i || 0).toLocaleString('ko-KR') + (d ? '.' + d : '');
  }
  function unitTemplate(cell) {
    const t = cell.closest('table'); if (!t) return null;
    // CRM은 모자란 금액을 빨강으로 표시하므로, 색이 없는(검정·회색) 보통 금액 칸을 본보기로 고른다
    let best = null, bestSat = 2;
    for (const td of t.querySelectorAll('td')) {
      if (td === cell || td.hasAttribute('data-tce-ed')) continue;
      const ns = textNodes(td);
      if (ns.length === 2 && /\d/.test(ns[0].nodeValue) && UNIT_RE.test(ns[1].nodeValue) && ns[0].parentElement !== ns[1].parentElement) {
        const sat = satOf(getComputedStyle(ns[0].parentElement).color);
        if (sat < bestSat) { best = { num: ns[0].parentElement, unit: ns[1].parentElement }; bestSat = sat; }
        if (sat < 0.12) break;
      }
    }
    return best;
  }
  function rgbOf(c) {
    c = String(c || '').trim();
    let m = c.match(/^#([0-9a-f]{6})$/i);
    if (m) { const v = parseInt(m[1], 16); return [v >> 16 & 255, v >> 8 & 255, v & 255]; }
    m = c.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
    return m ? [+m[1], +m[2], +m[3]] : null;
  }
  function satOf(c) { const v = rgbOf(c); if (!v) return 1; const mx = Math.max(...v), mn = Math.min(...v); return mx ? (mx - mn) / mx : 0; }
  // 고른 글자색의 옅은 색 — 단위 글자('만원')용 (CRM 빨강 금액의 옅은 단위색과 같은 방식)
  function tint(c) { const v = rgbOf(c); if (!v) return c; return 'rgb(' + v.map(x => Math.round(x * 0.42 + 255 * 0.58)).join(',') + ')'; }
  function keepStyle(el) { if (el && !el.hasAttribute('data-tce-edc')) el.setAttribute('data-tce-edc', el.getAttribute('style') || ''); }
  function paintText(el, color) {
    if (!el) return;
    keepStyle(el);
    el.style.setProperty('color', color, 'important'); el.style.setProperty('-webkit-text-fill-color', color, 'important'); el.style.setProperty('opacity', '1', 'important');
  }
  // 값이 없는 칸 — CRM의 실제 빈 칸('-', 옅은 회색)과 똑같이
  function emptyTemplate(cell) {
    const t = cell.closest('table'); if (!t) return null;
    for (const td of t.querySelectorAll('td')) {
      if (td === cell || td.hasAttribute('data-tce-ed')) continue;
      const ns = textNodes(td);
      if (ns.length === 1 && ns[0].nodeValue.trim() === '-' && ns[0].parentElement !== td) return ns[0].parentElement;
    }
    return null;
  }
  function setEmpty(cell, list) {
    list.forEach(x => { x.node.nodeValue = ''; });
    list[0].node.nodeValue = '-';
    const host = list[0].node.parentElement;
    const tpl = emptyTemplate(cell);
    if (host && !(list.length === 1 && list[0].orig.trim() === '-')) {   // 원래 빈 칸이면 CRM 모양 그대로
      keepStyle(host);
      if (tpl) {
        const ts = getComputedStyle(tpl);
        host.style.setProperty('color', ts.color, 'important'); host.style.setProperty('-webkit-text-fill-color', ts.color, 'important');
        host.style.setProperty('font-size', ts.fontSize, 'important'); host.style.setProperty('font-weight', ts.fontWeight, 'important');
      } else { host.style.setProperty('color', '#BBBDBF', 'important'); host.style.setProperty('-webkit-text-fill-color', '#BBBDBF', 'important'); host.style.setProperty('font-weight', '400', 'important'); }
    }
    cell.setAttribute('data-tce-ed', '1');
    cell.title = '✏️ 비운 칸 — 원래: ' + list.map(x => x.orig).join('').trim();
  }
  // 매니저 의견·코멘트 칸에 쓰는 글자 — 자동 글자('35년 재계약')와 직접 쓴 글자 모두 같은 크기·두께 (CRM 글자보다 조금 크고 굵게)
  const CMT_FW = 700;
  const CMT_FS = cell => {   // 같은 줄에서 확장이 손대지 않은 CRM 글자 크기(없으면 칸 크기)의 1.1배 — 고친 글자 크기를 다시 읽어 커지지 않게
    const tr = cell.closest('tr'); let el = null;
    for (const td of (tr ? tr.querySelectorAll('td') : [cell])) { const n = textNodes(td).find(x => x.parentElement && !x.parentElement.closest('[data-tce-edc],[data-tce-newtxt]')); if (n) { el = n.parentElement; break; } }
    return Math.round((parseFloat(getComputedStyle(el || cell).fontSize) || 14) * 1.1 * 10) / 10;
  };
  const isCmtCell = cell => { const f = cell.closest('tr') && cell.closest('tr').firstElementChild; return !!f && /^매니저\s*(의견|코멘트)/.test((f.textContent || '').trim()); };
  function setCellText(cell, text, color) {
    let list = editedNodes.get(cell);
    if (!list) {
      list = textNodes(cell).map(n => ({ node: n, orig: n.nodeValue }));
      if (!list.length) {   // 글자가 하나도 없는 빈 칸(예: 치아보험 매니저 코멘트) — 글자 자리를 새로 만들어 넣음 (되돌릴 때 지움)
        if (String(text == null ? '' : text).trim() === '') return;
        const host = cell.querySelector('div,span') || cell;
        const sp = document.createElement('span'); sp.setAttribute('data-tce-newtxt', '');
        sp.appendChild(document.createTextNode('')); host.appendChild(sp);
        list = [{ node: sp.firstChild, orig: '' }];
      }
      editedNodes.set(cell, list);
    }
    cell.querySelectorAll('[data-tce-unit]').forEach(x => x.remove());
    text = String(text == null ? '' : text);
    if (text.trim() === '' || text.trim() === '-') { setEmpty(cell, list); return; }
    const hasUnitNode = list.length >= 2 && UNIT_RE.test(list[list.length - 1].orig) && /\d|-/.test(list[0].orig);
    const m = text.match(AMT_RE);
    const tpl = unitTemplate(cell);
    let numText = text, unitText = null;
    if (m && (m[2] || hasUnitNode)) { numText = fmtNum(m[1]); unitText = m[2] ? m[2].replace(/\s/g, '') : list[list.length - 1].orig.trim(); }
    else if (m && tpl && cell.closest('table') === tpl.num.closest('table')) { numText = fmtNum(m[1]); unitText = (tpl.unit.textContent || '').trim(); }   // 금액 표의 빈 칸에 숫자만 → 같은 표 단위(만원)
    if (unitText === '만') unitText = '만원';   // CRM 표기와 같게
    if (unitText === '억') unitText = '억원';
    // 금액이 아닌 글자(매니저 코멘트 등)는 CRM 회색(반투명) 말고 또렷한 진한 색
    const numColor = color || (unitText === null ? '#1B242D' : tpl ? getComputedStyle(tpl.num).color : '#1B242D');
    list.forEach(x => { x.node.nodeValue = ''; });
    list[0].node.nodeValue = numText;
    const host = list[0].node.parentElement;
    if (unitText !== null && hasUnitNode) {
      const u = list[list.length - 1];
      u.node.nodeValue = u.orig.replace(u.orig.trim(), unitText);
    } else if (unitText !== null && host) {
      // 단위 글자가 없던 칸: 같은 표 금액 칸의 단위 글자 모양을 본떠 붙임
      const sp = document.createElement('span');
      sp.setAttribute('data-tce-unit', '');
      sp.textContent = unitText;
      if (tpl) {
        const us = getComputedStyle(tpl.unit);
        ['color', 'fontSize', 'fontWeight', 'fontFamily', 'lineHeight', 'letterSpacing'].forEach(k => { sp.style[k] = us[k]; });
        sp.style.marginLeft = us.marginLeft !== '0px' ? us.marginLeft : '4px';
        const ns = getComputedStyle(tpl.num);
        if (host) { keepStyle(host); ['fontSize', 'fontWeight'].forEach(k => host.style.setProperty(k === 'fontSize' ? 'font-size' : 'font-weight', ns[k], 'important')); }
      } else { sp.style.marginLeft = '4px'; sp.style.opacity = '.6'; }
      if (host === cell || !cell.contains(host.parentElement)) host.appendChild(sp); else host.insertAdjacentElement('afterend', sp);   // 칸 안에만
    }
    if (text !== '' && (color || !hasUnitNode)) paintText(host, numColor);   // 원래 금액 칸을 기본색으로 고치면 CRM 색(빨강 등) 그대로
    if (host && isCmtCell(cell)) { keepStyle(host); host.style.setProperty('font-size', CMT_FS(cell) + 'px', 'important'); host.style.setProperty('font-weight', String(CMT_FW), 'important'); }
    if (color && unitText !== null) {
      const uEl = hasUnitNode ? list[list.length - 1].node.parentElement : cell.querySelector('[data-tce-unit]');
      if (uEl && uEl !== host) paintText(uEl, tint(color));
    }
    cell.setAttribute('data-tce-ed', '1');
    cell.title = '✏️ 고친 글자 — 원래: ' + list.map(x => x.orig).join('').trim();
  }

  // 🏷 뱃지 — 칸 안에 붙는 둥근 꼬리표(경고·주의·유지…). 🧲 놓은 줄의 높이에 딱 맞게 붙고, 가로 위치는 놓은 자리 그대로.
  //   글자는 ::after 로 그려 칸의 글자(textContent)에 섞이지 않게 한다 — 표 읽기·금액 처리에 영향 없음.
  const BADGES = [
    { k: 'warn', t: '경고', bg: '#FEE2E2', fg: '#B91C1C', bd: '#FCA5A5' },
    { k: 'care', t: '주의', bg: '#FFEDD5', fg: '#C2410C', bd: '#FDBA74' },
    { k: 'keep', t: '유지', bg: '#DCFCE7', fg: '#15803D', bd: '#86EFAC' },
    { k: 'rec', t: '추천', bg: '#DBEAFE', fg: '#1D4ED8', bd: '#93C5FD' },
    { k: 'end', t: '해지', bg: '#F3F4F6', fg: '#374151', bd: '#D1D5DB' },
    { k: 'note', t: '참고', bg: '#EDE9FE', fg: '#6D28D9', bd: '#C4B5FD' },
    // 꽉 찬 색 뱃지 — 보장분석 이미지용 (유지·경고·확인·주의)
    { k: 's-keep', t: '유지', bg: '#1F2937', fg: '#FFFFFF', bd: '#1F2937' },
    { k: 's-warn', t: '경고', bg: '#EF4444', fg: '#FFFFFF', bd: '#EF4444' },
    { k: 's-check', t: '확인', bg: '#3B82F6', fg: '#FFFFFF', bd: '#3B82F6' },
    { k: 's-care', t: '주의', bg: '#F59E0B', fg: '#FFFFFF', bd: '#F59E0B' },
    // 글자만 (사선 옆 자동 금액 등) — 상자 없이 색 글자
    { k: 't-red', t: '', bg: 'transparent', fg: '#EF4444', bd: 'transparent', txt: 1, name: '빨강' },
    { k: 't-blue', t: '', bg: 'transparent', fg: '#2563EB', bd: 'transparent', txt: 1, name: '파랑' },
    { k: 't-black', t: '', bg: 'transparent', fg: '#111827', bd: 'transparent', txt: 1, name: '검정' },
    { k: 't-orange', t: '', bg: 'transparent', fg: '#EA580C', bd: 'transparent', txt: 1, name: '주황' },
    { k: 't-green', t: '', bg: 'transparent', fg: '#16A34A', bd: 'transparent', txt: 1, name: '초록' },
    { k: 't-purple', t: '', bg: 'transparent', fg: '#7C3AED', bd: 'transparent', txt: 1, name: '보라' }
  ];
  const BD = 'data-tce-bd';
  (function badgeCss() {
    const st = document.createElement('style'); st.setAttribute('data-tce-ui', '1');
    st.textContent = '[data-tce-bd].tce-drag{opacity:.35}'
      + '@keyframes tceBlink{0%,100%{opacity:1}50%{opacity:.15}}'
      + '.tce-warn{animation:tceBlink 1s ease-in-out infinite}'
      // 1차 상담 중에는 TA(자동 경고) 표시를 반투명으로 — 그 위에 뱃지·사선을 새로 올림
      + 'html[data-tce-consult] .tce-chk{opacity:.28!important}'
      + 'html[data-tce-consult] .tce-warn,html[data-tce-consult] .tce-warn-t,html[data-tce-consult] [data-tce-bd="auto"]{opacity:.28!important;animation:none!important}'
      + 'html[data-sdh-capturing] .tce-warn{animation:none!important}'
      + 'html[data-sdh-capturing] [data-tce-ghost]{display:none!important}'
      + 'html[data-sdh-vector] [data-tce-bd],html[data-sdh-vector] [data-tce-strike]{visibility:hidden!important}'   // ✏️ 편집 가능 표시로 넘길 때 이미지에선 빼기
      + 'html[data-tce-consult] [data-tce-hideph]{visibility:hidden!important}'
      // 1차 상담 중 이미지로 보낼 때는 1차 상담 내용만 — TA(경고 밑줄·꼬리표·자동 뱃지·CI·확인)는 빼고
      + 'html[data-sdh-capturing][data-tce-consult] .tce-warn,html[data-sdh-capturing][data-tce-consult] .tce-warn-t,html[data-sdh-capturing][data-tce-consult] .tce-chk,html[data-sdh-capturing][data-tce-consult] [data-tce-bd="auto"]{display:none!important}'   // 1차 상담: 매니저 의견 '선택해주세요' 숨김
      // 🎨 페인트프로 '순서만' — 넣은 표시(뱃지·사선·원·형광펜·경고)는 빼고 순서·글자 수정만 찍힘
      + 'html[data-sdh-plain] [data-tce-bd],html[data-sdh-plain] [data-tce-strike],html[data-sdh-plain] [data-tce-warn],html[data-sdh-plain] [data-tce-hl]{display:none!important}'
      + 'html[data-sdh-capturing]:not([data-tce-consult]) .tce-warn{opacity:1!important}';
    (document.head || document.documentElement).appendChild(st);
  })();
  function badgeStyle(k) { return BADGES.find(b => b.k === k) || BADGES[3]; }
  // 직접 붙이는 뱃지는 경고·주의만 제 색, 나머지(확인·추천·참고·해지·실비 세대 등)는 모두 '유지' 색 — 자동(TA) 뱃지는 원래 색
  const OWN_COLOR = /^(s-warn|s-care|warn|care)$/;
  function handLook(k) { const st = badgeStyle(k); return st.txt || OWN_COLOR.test(k) ? st : Object.assign({}, st, { bg: '#1F2937', fg: '#FFFFFF', bd: '#1F2937' }); }
  function drawBadge(cell, b, idx) {
    if (!cell.hasAttribute('data-tce-bdc')) {
      cell.setAttribute('data-tce-bdc', cell.style.getPropertyValue('position') || '-');
      if (getComputedStyle(cell).position === 'static') cell.style.setProperty('position', 'relative');
    }
    const st = idx === 'auto' || b.byGen || isGenText(b.t) ? badgeStyle(b.c) : handLook(b.c);   // TA 에서 온 뱃지(실비 세대)는 TA 색 그대로
    const xl = b.xl || b.byGen;
    const h = xl ? Math.max(24, Math.min(30, cell.clientHeight - 4)) : b.big ? Math.max(22, Math.min(28, cell.clientHeight - 4)) : idx === 'auto' ? Math.max(16, Math.min(20, cell.clientHeight - 6)) : Math.max(16, Math.min(30, cell.clientHeight - 6));     // 🧲 줄 높이에 맞춤 (자동 뱃지는 작게)
    const auto = idx === 'auto';   // 자동 뱃지(최대 3배 인상 등) — 누르거나 옮길 수 없음
    const el = document.createElement('div');
    el.setAttribute(BD, String(idx)); el.setAttribute('aria-hidden', 'true');
    const bt0 = isGenText(b.t) ? b.t.replace(/ 실비$/, '') : (b.t || st.t);   // 실비 세대 뱃지는 '🩺 3세대' 까지만
    el.setAttribute('data-t', bt0); el.textContent = bt0;   // 실제 글자 (이미지 복사에도 똑같이 나오게)
    // 매니저 의견·코멘트 줄의 글자는 그 칸 글자와 같은 크기·두께 (예: '35년 재계약' = CRM '보철 150' 과 같게), 그 밖(사선 옆 금액)은 조금 크고 굵게
    const cmtRow = st.txt && /^매니저\s*(의견|코멘트)/.test(((cell.closest('tr') || {}).firstElementChild || {}).textContent ? cell.closest('tr').firstElementChild.textContent.trim() : '');
    const cellCs = st.txt ? getComputedStyle(cell.querySelector('div,span') || cell) : null;
    const fsTxt = !st.txt ? 0 : cmtRow ? CMT_FS(cell) : Math.max(13.5, Math.min(18, (parseFloat(getComputedStyle(cell).fontSize) || 14) * 1.12));
    const fwTxt = cmtRow ? CMT_FW : 800;
    el.style.cssText = `position:absolute;z-index:3;top:50%;transform:translateY(-50%);height:${h}px;left:0;box-sizing:border-box;`
      + (st.txt ? `display:flex;align-items:center;padding:0 1px;color:${st.fg};font:${fwTxt} ${fsTxt}px/1 ${cmtRow ? cellCs.fontFamily : '"Pretendard","Toss Product Sans",-apple-system,"Malgun Gothic",sans-serif'};`
        : `display:flex;align-items:center;padding:0 ${Math.round(h * 0.38)}px;border-radius:${Math.round(h * 0.32)}px;`
      + `background:${st.bg};color:${st.fg};border:1px solid ${st.bd};font:${b.big || xl ? 800 : 700} ${Math.max(11, Math.round(h * (xl ? 0.62 : b.big ? 0.58 : 0.5)))}px/1 "Pretendard","Toss Product Sans",-apple-system,"Malgun Gothic",sans-serif;`)
      + `white-space:nowrap;letter-spacing:-.2px;pointer-events:${mode === 'badge' && !auto ? 'auto' : 'none'};cursor:${mode === 'badge' && !auto ? 'grab' : 'default'};user-select:none;`;
    cell.appendChild(el);
    // 🧲 가로도 자석 — 글자 바로 뒤('a') 또는 칸 오른쪽 끝('r')에 붙는다. 같은 칸 여러 개면 나란히.
    const w = el.offsetWidth, W = cell.clientWidth;
    if (!cell.__bdSlot) {
      // 글자 끝과 '경고' 꼬리표 끝 중 더 오른쪽 뒤에 붙임
      let a0 = badgeTextEnd(cell);
      const box = cell.getBoundingClientRect(); const k = box.width ? cell.offsetWidth / box.width : 1;
      Array.prototype.forEach.call(cell.querySelectorAll('.tce-warn-t'), t => { const r = t.getBoundingClientRect(); if (r.width) a0 = Math.max(a0, (r.right - box.left) * k - cell.clientLeft); });
      cell.__bdSlot = { a: a0 + 6, r: W - 4 };
    }
    const slot = cell.__bdSlot;
    if (b.byGen && cell.__bdReserve) { if (!Array.prototype.some.call(cell.querySelectorAll('[' + BD + ']'), e => e !== el && e.getAttribute(BD) !== 'auto')) slot.a += cell.__bdReserve; cell.__bdReserve = 0; }   // 유지·경고 뱃지 자리 비워 둠
    let left;
    if (auto && b.aid) el.setAttribute('data-tce-aid', b.aid);
    if (b.vdKey) { el.setAttribute('data-tce-vdk', b.vdKey); el.style.pointerEvents = 'none'; el.style.cursor = 'pointer'; }
    if (auto) { (cell.__autoBd || (cell.__autoBd = [])).push({ el, h, fs: parseFloat(el.style.fontSize) || 12, pos: b.aid && (data.autoPos || {})[b.aid] }); autoCells.add(cell); return; }   // 자동 뱃지는 칸별로 모아서 한 줄에 맞춤
    if (st.txt && b.pos !== 'r' && b.pos !== 'b' && w > W - slot.a - 2) {   // 금액 글자가 칸에 안 들어가면 줄여서 맞춤, 그래도 안 되면 글자 아래 줄로
      const room = W - slot.a - 2, fs0 = parseFloat(el.style.fontSize) || 14, fs = fs0 * room / w;
      if (fs >= 10.5) el.style.fontSize = fs.toFixed(1) + 'px';
      else {
        el.style.fontSize = Math.max(10.5, Math.min(fs0, fs0 * (W - 6) / w)).toFixed(1) + 'px';
        el.style.top = 'auto'; el.style.bottom = '1px'; el.style.transform = 'none'; el.style.height = 'auto';
        el.style.left = '4px'; return;
      }
    }
    const w2 = el.offsetWidth;
    if (b.pos === 'b') {   // 사선 옆 금액 바로 아래 (예: [12만원 절약]) — 그 칸의 위 값은 위쪽으로 올림
      const up = Array.prototype.filter.call(cell.querySelectorAll('[' + BD + ']'), e => e !== el && e.__pos === 'a');
      const lft = up.length ? parseFloat(up[0].style.left) || slot.a : slot.a;
      // 두 줄이 칸 높이 안에 들어가게 — 글자 상자 높이를 글자에 맞추고(겹침 방지) 크기를 칸 높이의 절반 안으로
      const H = cell.clientHeight, half = Math.max(9, Math.floor((H - 3) / 2));
      up.forEach(e => { e.style.height = 'auto'; e.style.lineHeight = '1'; e.style.fontSize = Math.min(parseFloat(e.style.fontSize) || 14, half).toFixed(1) + 'px'; e.style.top = '1px'; e.style.bottom = 'auto'; e.style.transform = 'none'; });
      el.style.height = 'auto'; el.style.lineHeight = '1';
      el.style.fontSize = Math.min((parseFloat(el.style.fontSize) || 14) * 0.86, half * 0.92).toFixed(1) + 'px';
      el.style.top = 'auto'; el.style.bottom = '1px'; el.style.transform = 'none';
      el.style.left = Math.round(Math.max(2, Math.min(W - el.offsetWidth - 2, lft))) + 'px';
      return;
    }
    if (b.pos === 'r') { left = slot.r - w2; slot.r = left - 4; }
    else if (b.pos === 'l') { slot.l = slot.l || 4; left = slot.l; slot.l = left + w2 + 4; if (b.vdKey) slot.a = Math.max(slot.a, slot.l + 2); }   // 왼쪽 판정 뱃지 뒤로 다른 뱃지가 이어지게
    else if (b.pos === 'c') { slot.c = slot.c || 0; left = (W - w2) / 2 + slot.c; slot.c += w2 + 4; }
    else { left = slot.a; slot.a = left + w2 + 4; el.__pos = 'a'; }
    el.style.left = Math.round(Math.max(2, Math.min(W - w2 - 2, left))) + 'px';
  }
  // 자동 뱃지 한 줄 맞춤 — 글자(+'경고') 뒤 남은 자리에 모두 들어가게 크기를 함께 줄인다 (아래로 내려가지 않음)
  const autoCells = new Set();
  function layoutAuto(cell) {
    let list = cell.__autoBd || []; cell.__autoBd = null; if (!list.length) return;
    // 끌어서 자리를 정해 둔 자동 뱃지는 칸 3등분 자리(왼쪽·가운데·오른쪽)에
    list.filter(x => x.pos).forEach(x => { x.el.style.left = Math.round(Math.max(2, thirdLeft(cell, x.pos, x.el.offsetWidth))) + 'px'; });
    list = list.filter(x => !x.pos); if (!list.length) return;
    const W = cell.clientWidth, H = cell.clientHeight; let start = cell.__bdSlot ? cell.__bdSlot.a : badgeTextEnd(cell) + 6;
    if (cell.__bdReserve) { if (!cell.querySelector('[' + BD + ']:not([' + BD + '="auto"])')) start += cell.__bdReserve; cell.__bdReserve = 0; }   // 유지·경고 뱃지 자리
    const room = Math.max(20, W - 3 - start);
    const size = (x, fs, hh) => {
      x.el.style.fontSize = Math.max(7, fs).toFixed(1) + 'px';
      x.el.style.height = Math.max(12, hh).toFixed(1) + 'px';
      x.el.style.paddingLeft = x.el.style.paddingRight = Math.max(2, hh * 0.36).toFixed(1) + 'px';
      x.el.style.borderRadius = Math.max(4, hh * 0.32).toFixed(1) + 'px';
    };
    // ① 한 줄로 나란히 — 남은 폭에 맞춰 함께 줄임
    const total = () => list.reduce((a, x) => a + x.el.offsetWidth, 0) + 4 * (list.length - 1);
    let k = 1;
    for (let i = 0; i < 5 && total() > room; i++) { k *= room / total() * 0.98; list.forEach(x => size(x, x.fs * k, x.h * Math.max(0.7, k))); }
    const fsRow = Math.min(...list.map(x => parseFloat(x.el.style.fontSize)));
    // ② 2개 이상이고 한 줄이면 글자가 너무 작아질 때 — 오른쪽에 위아래로 쌓기 (칸 높이를 나눠 씀)
    if (list.length > 1 && fsRow < 10.5) {
      const hh = Math.max(12, (H - 4 - 2 * (list.length - 1)) / list.length);
      const fs0 = list.map(x => Math.min(x.fs, hh * 0.66));
      list.forEach((x, i) => { size(x, fs0[i], hh); const w = x.el.offsetWidth; if (w > room) size(x, fs0[i] * room / w * 0.98, hh); });
      const fsCol = Math.min(...list.map(x => parseFloat(x.el.style.fontSize)));
      if (fsCol > fsRow) {
        const top0 = (H - (hh * list.length + 2 * (list.length - 1))) / 2;
        list.forEach((x, i) => { x.el.style.transform = 'none'; x.el.style.top = (top0 + i * (hh + 2)).toFixed(1) + 'px'; x.el.style.left = Math.round(start) + 'px'; });
        return;
      }
      k = 1; list.forEach(x => size(x, x.fs, x.h));
      for (let i = 0; i < 5 && total() > room; i++) { k *= room / total() * 0.98; list.forEach(x => size(x, x.fs * k, x.h * Math.max(0.7, k))); }
    }
    let x0 = start;
    list.forEach(x => { x.el.style.left = Math.round(x0) + 'px'; x0 += x.el.offsetWidth + 4; });
  }
  // 칸 안 글자의 오른쪽 끝(칸 기준 px)
  function badgeTextEnd(cell) {
    const box = cell.getBoundingClientRect(); const k = box.width ? cell.offsetWidth / box.width : 1;
    let end = 0;
    textNodes(cell).forEach(n => { const r = document.createRange(); r.selectNodeContents(n); Array.prototype.forEach.call(r.getClientRects(), q => { if (q.width > 0) end = Math.max(end, (q.right - box.left) * k - cell.clientLeft); }); });
    return end || 6;
  }
  // 🧲 칸을 세로로 3등분 — 왼쪽('l')·가운데('c')·오른쪽('r') 중 놓은 쪽에 붙음
  function cellThird(cell, clientX) {
    const r = cell.getBoundingClientRect(); const f = (clientX - r.left) / (r.width || 1);
    return f < 1 / 3 ? 'l' : f < 2 / 3 ? 'c' : 'r';
  }
  function thirdLeft(cell, pos, w) { const W = cell.clientWidth; return pos === 'l' ? 4 : pos === 'c' ? (W - w) / 2 : W - 4 - w; }
  // 놓은 자리가 글자 뒤와 칸 오른쪽 끝 중 어디에 가까운지 (예전 방식)
  function badgeSide(cell, clientX) {
    const box = cell.getBoundingClientRect(); const k = box.width ? cell.offsetWidth / box.width : 1;
    const x = (clientX - box.left) * k, a = badgeTextEnd(cell), r = cell.clientWidth;
    return Math.abs(x - r) < Math.abs(x - a) ? 'r' : 'a';
  }
  // ⟋ 사선 — 칸 글자(금액) 위에 빨간 사선. 글자 영역 왼쪽 아래 → 오른쪽 위
  function drawStrike(cell) {
    if (getComputedStyle(cell).display === 'none') return;
    if (!cell.hasAttribute('data-tce-bdc')) {
      cell.setAttribute('data-tce-bdc', cell.style.getPropertyValue('position') || '-');
      if (getComputedStyle(cell).position === 'static') cell.style.setProperty('position', 'relative');
    }
    const box = cell.getBoundingClientRect(); const k = box.width ? cell.offsetWidth / box.width : 1;
    let L = 1e9, T = 1e9, R = -1e9, B = -1e9;
    textNodes(cell).forEach(n => { const r = document.createRange(); r.selectNodeContents(n); Array.prototype.forEach.call(r.getClientRects(), q => { if (q.width > 0) { L = Math.min(L, q.left); T = Math.min(T, q.top); R = Math.max(R, q.right); B = Math.max(B, q.bottom); } }); });
    if (R < L) return;
    const x = (L - box.left) * k - cell.clientLeft - 3, y = (T - box.top) * k - cell.clientTop - 2, w = (R - L) * k + 6, h = (B - T) * k + 4;
    const NS = 'http://www.w3.org/2000/svg';
    const sv = document.createElementNS(NS, 'svg'); sv.setAttribute('data-tce-strike', ''); sv.setAttribute('aria-hidden', 'true');
    sv.setAttribute('width', w.toFixed(1)); sv.setAttribute('height', h.toFixed(1)); sv.setAttribute('viewBox', `0 0 ${w.toFixed(1)} ${h.toFixed(1)}`);
    sv.style.cssText = `position:absolute;left:${x.toFixed(1)}px;top:${y.toFixed(1)}px;pointer-events:none;z-index:4;overflow:visible`;
    const ln = document.createElementNS(NS, 'line');
    ln.setAttribute('x1', '0'); ln.setAttribute('y1', h.toFixed(1)); ln.setAttribute('x2', w.toFixed(1)); ln.setAttribute('y2', '0');
    ln.setAttribute('stroke', '#EF4444'); ln.setAttribute('stroke-width', '2'); ln.setAttribute('stroke-linecap', 'round');
    sv.appendChild(ln); cell.appendChild(sv);
  }
  // ◯ 원 — 칸 안의 낱말(예: 30년)에 빨간 원
  function wordRect(cell, word) {
    const box = cell.getBoundingClientRect();
    for (const n of textNodes(cell)) {
      const i = word ? n.nodeValue.indexOf(word) : -1;
      const r = document.createRange();
      if (i >= 0) { r.setStart(n, i); r.setEnd(n, i + word.length); } else if (!word) r.selectNodeContents(n); else continue;
      const q = r.getBoundingClientRect(); if (q.width > 0) return { q, box };
    }
    return null;
  }
  // ◯ 빨간 원 (가로·세로 같은 정원). auto=true 는 1차 상담의 25년납 이상 자동 표시
  function drawCircle(cell, word, auto) {
    if (getComputedStyle(cell).display === 'none') return;
    const f = wordRect(cell, word) || wordRect(cell, ''); if (!f) return;
    if (!cell.hasAttribute('data-tce-bdc')) {
      cell.setAttribute('data-tce-bdc', cell.style.getPropertyValue('position') || '-');
      if (getComputedStyle(cell).position === 'static') cell.style.setProperty('position', 'relative');
    }
    const { q, box } = f; const k = box.width ? cell.offsetWidth / box.width : 1;
    // 가로·세로가 같은 원 — 글자 가운데에, 지름 = 글자 폭·높이 중 큰 쪽 + 여백
    const tw = q.width * k, th = q.height * k, dm = Math.max(tw, th) + Math.max(8, th * 0.45);
    const x = (q.left - box.left) * k - cell.clientLeft + tw / 2 - dm / 2, y = (q.top - box.top) * k - cell.clientTop + th / 2 - dm / 2, w = dm, h = dm;
    const NS = 'http://www.w3.org/2000/svg';
    const sv = document.createElementNS(NS, 'svg'); sv.setAttribute('data-tce-strike', ''); if (auto) sv.setAttribute('data-tce-auto', ''); else sv.setAttribute('data-tce-circle', word || ''); sv.setAttribute('aria-hidden', 'true');
    sv.setAttribute('width', w.toFixed(1)); sv.setAttribute('height', h.toFixed(1)); sv.setAttribute('viewBox', `0 0 ${w.toFixed(1)} ${h.toFixed(1)}`);
    sv.style.cssText = `position:absolute;left:${x.toFixed(1)}px;top:${y.toFixed(1)}px;pointer-events:none;z-index:4;overflow:visible`;
    const el = document.createElementNS(NS, 'circle'), sw = 3;
    el.setAttribute('cx', (w / 2).toFixed(1)); el.setAttribute('cy', (h / 2).toFixed(1)); el.setAttribute('r', ((w - sw) / 2).toFixed(1));
    el.setAttribute('fill', 'none'); el.setAttribute('stroke', '#EF4444'); el.setAttribute('stroke-width', String(sw));
    sv.appendChild(el); cell.appendChild(sv);
  }
  // 누른 자리의 낱말 (숫자+년, 또는 띄어쓰기로 나뉜 한 덩어리)
  function wordAt(cell, x, y) {
    let r = null; try { r = document.caretRangeFromPoint ? document.caretRangeFromPoint(x, y) : null; } catch (e) {}
    const n = r && r.startContainer; if (!n || n.nodeType !== 3 || !cell.contains(n)) return '';
    const v = n.nodeValue, i = r.startOffset;
    const re = /\d[\d,.]*\s*(?:년|세|만원|원|%)?|[^\s/|·,]+/g; let m;
    while ((m = re.exec(v))) { if (i >= m.index && i <= m.index + m[0].length) return m[0].trim(); }
    return '';
  }
  function unBadgeAll() {
    document.querySelectorAll('[data-tce-strike]').forEach(el => el.remove());
    document.querySelectorAll('[' + BD + ']').forEach(el => el.remove());
    document.querySelectorAll('[data-tce-bdc]').forEach(c => {
      const v = c.getAttribute('data-tce-bdc');
      if (v && v !== '-') c.style.setProperty('position', v); else if (!c.hasAttribute(MARK)) c.style.removeProperty('position');
      c.removeAttribute('data-tce-bdc'); c.__bdSlot = null;
    });
  }
  function applyAll() {
    if (applying) return;
    applying = true;
    try {
      try { document.documentElement.toggleAttribute('data-tce-consult', inConsult()); } catch (e) {}   // 1차 상담 중 표시
      unWarnAll(); unBadgeAll(); unpaintAll(); restoreEdits(); unhideAll(); hiddenN = 0;
      if (!enabled || !cid) return;
      const badgeQ = [], strikeQ = [], circleQ = [], yrsQ = [], boxQ = [];
      const consult = inConsult();   // 1차 상담 중
      document.querySelectorAll('[data-tce-hideph]').forEach(e => e.removeAttribute('data-tce-hideph'));
      let addedAuto = false;
      if (warnOn) { try { scanCI(); } catch (e) {} }
      roots().forEach(root => {
        const scan = scanRoot(root);
        const { parsed, keys } = scan;
        // 보험 칸 순서별 상품명 (보장 표에서 어느 칸이 운전자보험인지 알려고)
        const nameAt = (() => { for (const pt of parsed) { const r = pt.rows.find(x => /^보험명$/.test(x.p.label.trim())); if (r) return r.p.prod.map(c => ctext(c).trim()); } return []; })();
        if (hideDiff) { if (root === document) scan.parsed = parsed.filter(pt => !pt.t.closest('[role="dialog"]')); const hn = hideDiffCols(scan); if (root === document) hiddenN = hn; scan.parsed = parsed; if (hn) fixSummary(root); }
        parsed.forEach(pt => {
          if (root === document && pt.t.closest('[role="dialog"]')) return;   // 미리보기 표는 따로
          // ⚠ 경고 규칙 적용 — 위쪽 보험 정보 표(증권번호·갱신 유무 줄이 있는 표)에서 보험마다 값을 읽어 규칙 검사
          if (warnOn && pt.rows.some(x => /^(증권번호|갱신\s*유무)$/.test(x.p.label.trim()))) {
            const rowOf = F => F.k === 'name' ? (pt.rows.find(x => /^보험명$/.test(x.p.label.trim())) || pt.rows.find(x => x.tr === pt.t.querySelector('tr')))
              : F.row ? pt.rows.find(x => F.row.test(nsp(x.p.label))) : null;
            const R = {}; WF.forEach(F => { R[F.k] = rowOf(F); });
            const ageM = (document.body.textContent || '').match(/보험\s*나이\s*(\d{1,3})\s*세/);
            const diff = diffKeysIn(scan);
            const excl = wWords(wExcl);
            const n = R.name ? R.name.p.prod.length : 0;
            for (let j = 0; j < n; j++) {
              const key = keys[j];
              const cellOf = f => { const r = R[f === 'cov' ? 'name' : f]; return r ? r.p.prod[j] : null; };
              const txt = f => { const c = cellOf(f); return c ? ctext(c).trim() : ''; };
              const name = txt('name');
              if (excl.some(w => wHas(name, w))) continue;   // 제외 상품(예: 자동차보험)
              if (/실손|실비/.test(nsp(name))) continue;   // 실손(실비) 보험은 경고 대상 아님 → 판정 '유지'
              const num = s0 => { const m = String(s0).replace(/,/g, '').match(/\d+(?:\.\d+)?/); return m ? +m[0] : null; };
              const yrs = (() => { const ms = txt('payYears').match(/(\d+)\s*년/g); return ms ? Math.max(...ms.map(x => parseInt(x, 10))) : null; })();
              const ageY = (() => { const d = txt('age').match(/(\d{4})[-.\/](\d{1,2})[-.\/](\d{1,2})/); return d ? (Date.now() - new Date(+d[1], +d[2] - 1, +d[3])) / (365.25 * 864e5) : null; })();
              // 🩺 갱신 특약이 모두 '실비' 대분류면(실비 특약만 갱신) 갱신으로 보지 않음 → 비갱신형으로 검사
              let renewTxt = txt('renew');
              { const rr = covRen.get(name); if (rr && rr.silRen && !rr.otherRen && /갱신/.test(renewTxt.replace(/비갱신/g, '')) && !/실손|실비/.test(nsp(name))) renewTxt = '비갱신형'; }
              const vals = { name, co: txt('co'), renew: renewTxt, status: txt('status'), paying: txt('paying'), payYears: yrs, prem: num(txt('prem')), age: ageY,
                cov: covText.get(name) || '', who: key && diff.has(key) ? 'other' : 'self', paid: num(txt('paid')), total: num(txt('total')) };
              const wo = data.warnOff || {};
              if (key && wo[key + '|*']) continue;   // 이 보험 경고 모두 해제
              let yrsTo = null;   // 1차 상담: 갱신형 보험 납입기간을 100세 기준 연수로 바꿔 보여 줌
              let addHit = false; // 비갱신 25년납 이상 추가납
              const chk = /치아/.test(nsp(name));   // 치아보험은 경고 대신 '확인'
              const isDrv = /운전자/.test(nsp(name));
              wRules.forEach(rule => {
                if (!rule.on || !(rule.conds || []).length || !rule.conds.every(c => wTest(c, vals))) return;
                // 🚗 운전자보험에는 갱신형 관련 표시(갱신 밑줄·3배 인상·100세 총액·N년납)를 붙이지 않음
                if (isDrv && (rule.conds || []).some(c => c.f === 'renew' && c.op === 'has' && /갱신/.test(c.v) && !/비갱신/.test(c.v))) return;
                let shown = false;
                (rule.at || []).forEach(f => {
                  const c = cellOf(f); if (!c) return;
                  const rowLabel = (R[f === 'cov' ? 'name' : f] || { p: {} }).p.label;
                  if (key && wo[key + '|' + rowLabel]) return;   // 이 칸 경고만 해제
                  if (rule.show === 'badge' && rule.above) {   // 상품 칸 안 대신 번호표 '⚠ 경고' 위에
                    if (root === document && key) { const hc = R.name && R.name.p.prod[j]; if (!hc || !hc.hasAttribute(HIDE)) aboveKeys.set(key, (aboveKeys.has(key) ? aboveKeys.get(key) + ' · ' : '') + String(rule.text || rule.name || '')); }
                    shown = true; return;
                  }
                  if (rule.show === 'badge') {
                    const left100 = ageM ? 100 - +ageM[1] : null;
                    if (consult && rule.id === 'yrs' && f === 'payYears' && left100 != null) { yrsTo = left100; yrsQ.push([c, left100]); shown = true; return; }   // 뱃지 대신 납입기간 숫자를 바꿈
                    if (rule.id === 'add25') addHit = true;
                    const tot100 = left100 != null && vals.prem != null ? (vals.paid || 0) + vals.prem * 12 * left100 : null;
                    const t = String(rule.text || '').replace(/\{100-나이\}/g, left100 != null ? String(left100) : '?')
                      .replace(/\{납입년\}/g, vals.payYears != null ? String(vals.payYears) : '?')
                      .replace(/\{100세총액\}/g, tot100 != null ? wonKo(tot100) : '?');
                    badgeQ.push([c, { c: rule.color || 'warn', t, pos: 'a', big: !!rule.big, aid: key ? key + '|' + rowLabel + '|' + rule.id : '' }, 'auto']);
                  } else {
                    const info = warnCells.get(c) || { res: [] };
                    info.res.push(wUnderline(rule, f)); if (chk) info.chk = true; warnCells.set(c, info);
                  }
                  shown = true;
                });
                const ord = rule.order != null ? rule.order : RULE_ORDER[rule.id];
                if (shown && root === document && key && ord != null && !chk) { const hc0 = R.name && R.name.p.prod[j]; if (!hc0 || !hc0.hasAttribute(HIDE)) orderKeys.set(key, Math.min(orderKeys.get(key) || 99, ord)); }
                if (shown && root === document && key && (rule.show !== 'badge' || rule.count)) {
                  const hc = R.name && R.name.p.prod[j];
                  if (chk) { if (!hc || !hc.hasAttribute(HIDE)) chkKeys.add(key); }
                  else if (!hc || !hc.hasAttribute(HIDE)) { warnKeys.add(key); if (rule.numTag) { if (!tagKeys.has(key)) tagKeys.set(key, new Set()); tagKeys.get(key).add(rule.numTag); } }
                }
              });
              // 1차 상담: 비갱신 25·30년납… → 총보험료 옆에 '약 N원 추가납' (빨간 글자 — 고치기·지우기 가능, 지우면 다시 안 붙음)
              //   추가납 = 총보험료 × 납입년% ÷ (100 + 납입년%)  — 예: 30년납 700만원 → 약 161만원 (20년납이면 냈을 금액보다 더 내는 몫)
              if (consult && root === document && key && addHit && R.total && R.total.p.prod[j] && vals.total && vals.payYears >= 25
                && !(data.addOff || {})[key] && !data.badges.some(b => b.byAdd && b.col === key && b.sec === pt.sec)) {
                const ex = vals.total * vals.payYears / (100 + vals.payYears);
                data.badges.push({ sec: pt.sec, row: R.total.p.label, col: key, pos: 'a', c: 't-red', t: '약 ' + (Math.round(ex / 1000) * 1000).toLocaleString('ko-KR') + '원 추가납', byAdd: 1 });
                addedAuto = true;
              }
              // 1차 상담: 25년납 이상(바꾼 연수 포함)은 납입기간 숫자에 빨간 둥근 테두리
              if (consult) { const pc = cellOf('payYears'), y = yrsTo != null ? yrsTo : yrs; if (pc && y != null && y >= 25) boxQ.push(pc); }
            }
          }
          // 🚗 운전자보험 보장 금액 — 기준에 못 미치면 그 칸에 '경고' (보장 표)
          if (warnOn && pt.sec === 'cat') drvCovWarn(pt, keys, nameAt, root);
          // 🩺 실비(실손) 보험은 '매니저 의견' 칸(없으면 '매니저 코멘트')에 몇 세대 실비인지·재가입 시점 (계약일 기준, 화면·이미지에만)
          //   맨 앞은 유지·경고 뱃지를 붙일 자리로 비워 두고 그 뒤에 (뱃지를 붙이면 그 뒤로 이어짐)
          const cmRow = pt.rows.find(x => /매니저\s*의견/.test(x.p.label)) || pt.rows.find(x => /매니저\s*코멘트/.test(x.p.label));
          const coRow = pt.rows.find(x => /매니저\s*코멘트/.test(x.p.label)) || cmRow;   // 재계약 예정은 매니저 코멘트 칸
          // 🏷 1차 상담: 보험마다 판정 뱃지(유지·경고·확인·주의·해지) — 보험사명 칸 오른쪽 끝 + 매니저 의견 칸 왼쪽, 한쪽을 바꾸면 둘 다
          if (consult) {
            const coR = pt.rows.find(x => nsp(x.p.label) === '보험사명'), opR = pt.rows.find(x => /매니저\s*의견/.test(x.p.label));
            const put = (row, pos) => { if (row) row.p.prod.forEach((c, j) => { const key = keys[j]; if (!c || !key || (data.verdict || {})[key] === 'none') return; badgeQ.unshift([c, vdBadge(key, pos), 'vd']); }); };
            put(coR, 'r');
            if (!vdHideCm) put(opR, 'l');
          }
          // 매니저 코멘트 칸의 CRM 글자도 확장이 넣는 글자와 같은 크기·두께로 (화면에만, 되돌릴 때 원래대로)
          { const cr = pt.rows.find(x => /매니저\s*코멘트/.test(x.p.label));
            if (cr) cr.p.prod.forEach(c => { if (!c || editedNodes.has(c) || /^-?$/.test(ctext(c).trim())) return; textNodes(c).forEach(n => { const el = n.parentElement; if (!el) return; keepStyle(el); el.style.setProperty('font-size', CMT_FS(c) + 'px', 'important'); el.style.setProperty('font-weight', String(CMT_FW), 'important'); }); }); }
          // 1차 상담: 매니저 의견 칸의 '선택해주세요' 글자는 안 보이게 (칸 자리·크기는 그대로)
          if (consult) {
            const opRow = pt.rows.find(x => /매니저\s*의견/.test(x.p.label));
            if (opRow) opRow.p.prod.forEach(c => {
              if (!c) return;
              const PH = /^선택\s*해\s*주세요$/;
              const cb = Array.prototype.find.call(c.querySelectorAll('[role="combobox"],button'), el => PH.test(ctext(el).trim()));
              if (cb) { cb.setAttribute('data-tce-hideph', ''); return; }   // 고르기 상자 통째로 (화살표 포함)
              const w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
              for (let n = w.nextNode(); n; n = w.nextNode()) if (PH.test(n.nodeValue.trim()) && n.parentElement && !n.parentElement.closest(OURS_SEL)) n.parentElement.setAttribute('data-tce-hideph', '');
            });
          }
          if (cmRow) {
            const nmR = pt.rows.find(x => /^보험명$/.test(x.p.label.trim())) || pt.rows.find(x => x.tr === pt.t.querySelector('tr'));
            const dtR = pt.rows.find(x => nsp(x.p.label) === '계약일');
            if (nmR && dtR) nmR.p.prod.forEach((nc, j) => {
              const name = ctext(nc).trim();
              if (!/실손|실비/.test(name) && !/실손의료|실비/.test(covText.get(name) || '')) return;
              const g = silsonGen(ctext(dtR.p.prod[j])); if (!g) return;
              const cc = cmRow.p.prod[j]; if (!cc) return;
              const gkey = keys[j];
              if (consult) cc.__bdReserve = 52;   // 유지·경고 뱃지 자리는 1차 상담 때만 (TA 화면에선 세대 뱃지를 줄이지 않게)
              if (consult && root === document && gkey) {   // 1차 상담: 고치고 지울 수 있는 뱃지로 (지우면 다시 안 붙음)
                if (!(data.genOff || {})[gkey] && !data.badges.some(b => b.byGen && b.col === gkey && b.sec === pt.sec)) {
                  data.badges.push({ sec: pt.sec, row: cmRow.p.label, col: gkey, pos: 'a', c: 'rec', t: `🩺 ${g}`, byGen: 1, xl: true });
                  addedAuto = true;
                }
              } else if (!consult) badgeQ.push([cc, { c: 'rec', t: `🩺 ${g}`, pos: 'a', xl: true, aid: gkey ? gkey + '|' + cmRow.p.label + '|gen' : '' }, 'auto']);   // 1차 상담 중엔 (미리보기 창에서도) 저장된 뱃지만
              const rc = silsonRenew(g, ctext(dtR.p.prod[j])), co = coRow.p.prod[j];
              if (rc && rc.y && co) {
                const rt = `${String(rc.y).slice(2)}년 재계약`, key = keys[j];
                // 1차 상담 중에는 고치고 지울 수 있는 진한 글자로 (한 번 지우면 다시 안 붙음), TA 화면에선 자동 표시
                if (consult && root === document && key) {
                  if (!(data.renewOff || {})[key] && !data.badges.some(b => b.byRenew && b.col === key && b.sec === pt.sec)) {
                    data.badges.push({ sec: pt.sec, row: coRow.p.label, col: key, pos: 'a', c: rc.soon ? 't-red' : 't-black', t: rt, byRenew: 1 });
                    addedAuto = true;
                  }
                } else if (!consult) badgeQ.push([co, { c: rc.soon ? 't-red' : 't-black', t: rt, pos: 'a', aid: key ? key + '|' + coRow.p.label + '|renew' : '' }, 'auto']);   // 상자 없이 글자만 (예: 35년 재계약)
              }
            });
          }
          pt.rows.forEach(({ p }) => {
            const rowRule = rules.find(r => r.sec === pt.sec && r.row === p.label);
            const rowHl = data.hl.find(h => h.sec === pt.sec && h.row === p.label && h.col === '*');
            const rowColor = rowHl ? rowHl.color : (rowRule ? rowRule.color : null);
            if (rowColor) { p.labelCells.forEach(c => paint(c, rowColor)); p.prod.forEach(c => paint(c, rowColor)); }
            p.prod.forEach((c, j) => {
              const key = keys[j]; if (!key) return;
              const h = data.hl.find(x => x.sec === pt.sec && x.row === p.label && x.col === key);
              if (h) paint(c, h.color);
              const ed = data.edits.find(x => x.sec === pt.sec && x.row === p.label && x.col === key);
              if (ed) setCellText(c, ed.text, ed.color);
              // 1차 상담에서 넣은 것(뱃지·사선·원·사선 옆 금액·추가납)은 1차 상담 중에만 — TA 화면에는 TA 정보만
              if (consult) {
                data.badges.forEach((b, bi) => { if (b.sec === pt.sec && b.row === p.label && b.col === key) badgeQ.push([c, b, bi]); });
                if ((data.strikes || []).some(x => x.sec === pt.sec && x.row === p.label && x.col === key)) strikeQ.push(c);
                (data.circles || []).forEach(x => { if (x.sec === pt.sec && x.row === p.label && x.col === key) circleQ.push([c, x.w]); });
              }
            });
          });
        });
      });
      // 1차 상담: 갱신형 보험 납입기간 '20년' → '56년' (화면·이미지에만, 다음 그리기 때 restoreEdits 가 되돌림)
      yrsQ.forEach(([c, n]) => {
        const list = textNodes(c), hit = list.find(x => /\d+\s*년/.test(x.nodeValue)); if (!hit) return;
        if (!editedNodes.has(c)) editedNodes.set(c, list.map(x => ({ node: x, orig: x.nodeValue })));
        hit.nodeValue = hit.nodeValue.replace(/\d+(\s*년)/, n + '$1');
      });
      // Σ 보장 표 합계 칸 = 지금 보이는(남아 있는) 보험 금액의 합 (숨긴 보험 빼고, 고친 금액 반영)
      roots().forEach(root => { try { fixCovSums(scanRoot(root), root); } catch (e) {} });
      drawAll();
      // 자동으로 넣은 실비 세대 뱃지는 같은 칸의 유지·경고 뱃지 뒤에
      badgeQ.map((x, i) => [x, i]).sort((p, q) => ((p[0][1].byGen ? 1 : 0) - (q[0][1].byGen ? 1 : 0)) || p[1] - q[1]).forEach(([[c, b, bi]]) => drawBadge(c, b, bi));
      autoCells.forEach(layoutAuto); autoCells.clear();
      strikeQ.forEach(drawStrike);
      circleQ.forEach(([c, w]) => drawCircle(c, w));
      boxQ.forEach(c => {
        const m = textNodes(c).map(x => x.nodeValue).join('').match(/\d+\s*년/); if (!m) return;
        if (Array.prototype.some.call(c.querySelectorAll('[data-tce-circle]'), e => e.getAttribute('data-tce-circle') === m[0])) return;   // 직접 그린 원이 있으면 그것만
        drawCircle(c, m[0], true);
      });
      selRepaint();
      if (addedAuto) setTimeout(() => saveCustomer(), 0);
    } finally { setTimeout(() => { applying = false; }, 0); }
    setTimeout(syncWarnCount, 0);
    if (painted.size && document.querySelector('[role="dialog"]')) { setTimeout(scheduleRedraw, 400); setTimeout(scheduleRedraw, 1200); }
  }

  // 🚗 운전자보험 담보 기준 (만원) — ok(v) 가 거짓이면 경고
  const DRV_COV = [
    { re: /^교통사고처리지원금/, ok: v => v >= 20000, why: '2억·2억5천 (2억 이상)' },
    { re: /^벌금\(?대물/, ok: v => v >= 500, why: '500만원 이상' },
    { re: /^벌금\(?대인/, ok: v => v >= 3000, why: '3,000만원 이상' },
    { re: /^변호사선임비/, ok: v => v >= 5000, why: '5,000만원 이상' },
    { re: /^자동차부상치료비/, ok: v => v >= 30, why: '14급 30만원 이상' }
  ];
  function toMan(t) {   // '20,000 만원' · '2억' · '1억 5,000만원' · '300,000원' → 만원
    t = String(t || '').replace(/\s+/g, '').replace(/,/g, '');
    if (!/\d/.test(t)) return null;
    let v = 0, hit = false;
    const e = t.match(/(\d+(?:\.\d+)?)억/); if (e) { v += +e[1] * 10000; hit = true; }
    const m = t.replace(/\d+(?:\.\d+)?억/, '').match(/(\d+(?:\.\d+)?)(만원|만|원)?/);
    if (m) { v += m[2] === '원' ? +m[1] / 10000 : +m[1]; hit = true; }
    return hit ? v : null;
  }
  function drvCovWarn(pt, keys, nameAt, root) {
    const excl = wWords(wExcl), wo = data.warnOff || {};
    pt.rows.forEach(({ p }) => {
      const rule = DRV_COV.find(r => r.re.test(nsp(p.label))); if (!rule) return;
      p.prod.forEach((c, j) => {
        const name = nameAt[j] || '', key = keys[j];
        if (!c || !/운전자/.test(nsp(name)) || excl.some(w => wHas(name, w))) return;
        if (key && (wo[key + '|*'] || wo[key + '|' + p.label])) return;
        const v = toMan(ctext(c));
        if (v != null && rule.ok(v)) return;
        // 기준 미달 — 숫자에 밑줄, 담보가 없으면(-) 그 '-' 에 밑줄 (운전자보험에 있어야 할 담보)
        const info = warnCells.get(c) || { res: [] };
        info.res.push(v == null ? '-|—' : '\\d[\\d,.]*'); warnCells.set(c, info);
        if (root === document && key) warnKeys.add(key);
      });
    });
  }

  // 클릭한 칸 → 위치 정보
  function locate(cell) {
    const tr = cell.closest('tr'); const table = cell.closest('table');
    if (!tr || !table) return null;
    const root = cell.closest('[role="dialog"]') || document;
    const { parsed, keys } = scanRoot(root);
    const pt = parsed.find(x => x.t === table); if (!pt) return null;
    const row = pt.rows.find(x => x.tr === tr); if (!row) return null;
    const j = row.p.prod.indexOf(cell);
    return { sec: pt.sec, row: row.p.label, col: j >= 0 ? keys[j] : '*', isLabel: j < 0 };
  }

  // ── 클릭 처리 (형광펜·글자 수정 모드일 때만 CRM 동작을 막고 가로챔) ──
  // 표시 모드가 켜져 있어도 CRM 자체 기능은 그대로 쓰게 — 보험 머리칸(끌어 옮기기), 버튼·입력·선택 상자,
  // 매니저 의견·코멘트 줄, (글자 수정 모드의) 줄 이름 칸은 가로채지 않는다
  const PASS_SEL = 'button,a,input,select,textarea,label,[role="button"],[role="combobox"],[role="listbox"],[role="option"],[aria-haspopup],[contenteditable="true"]';
  function passThrough(e, cell) {
    if (!cell) return true;
    if (cell.closest('[aria-roledescription="sortable"]')) return true;
    // 뱃지·사선·형광펜은 칸 안의 링크·안내 버튼(보험사명 툴팁 등) 위를 눌러도 붙어야 함 — 진짜 입력칸만 CRM 에 넘김
    const passSel = /^(badge|strike|circle|erase|hl)$/.test(mode) ? 'input,select,textarea,[contenteditable="true"],[role="combobox"]' : PASS_SEL;
    if (e.target.closest && e.target.closest(passSel) && cell.contains(e.target.closest(passSel))) return true;
    const tr = cell.closest('tr'), first = tr && tr.firstElementChild;
    const rowName = first ? (first.textContent || '').trim() : '';
    if (/^매니저\s*(의견|코멘트)/.test(rowName) && !CONSULT_TOOLS.test(mode) && !(mode === 'edit' && inConsult())) return true;   // 1차 상담 중엔 매니저 의견·코멘트 칸에도 뱃지·글자   // 1차 상담 도구는 매니저 의견 칸에도 붙임
    if (mode === 'edit') { const loc = locate(cell); if (!loc || !loc.row || loc.isLabel) return true; }
    return false;
  }
  // 확장프로그램을 새로고침하면 이 페이지에 예전 코드가 '고아'로 남아 클릭을 가로챈다 → 연결이 끊긴 코드는 아무것도 안 함
  const alive = () => { try { return !!(chrome.runtime && chrome.runtime.id); } catch (e) { return false; } };
  function onClick(e) {
    if (!alive()) return;
    if (!enabled || !mode || !cid) return;
    if (e.composedPath && (e.composedPath().includes(barHost) || (popHost && e.composedPath().includes(popHost)))) return;
    if (Date.now() - dragDoneAt < 500) { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); return; }   // 드래그 끝의 click 은 무시
    const cell = e.target.closest && e.target.closest('td,th');
    if (!cell || !cell.closest('table')) return;
    if (passThrough(e, cell)) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    const loc = locate(cell); if (!loc || !loc.row) return;
    if (mode !== 'erase' && mode !== 'edit' && !loc.isLabel) {
      const hit = eraseHit(cell, e.clientX, e.clientY, { pad: 0, noHl: mode === 'hl' });
      if (hit) { selectObj(hit, cell, loc); return; }
    }
    clearSel();
    if (mode === 'hl') toggleHighlight(loc);
    else if (mode === 'edit' && !loc.isLabel) openEditor(cell, loc);
    else if (mode === 'badge' && !loc.isLabel) addBadge(cell, loc, e.clientX);
    else if (mode === 'strike' && !loc.isLabel) toggleStrike(loc, cell);
    else if (mode === 'circle' && !loc.isLabel) toggleCircle(loc, wordAt(cell, e.clientX, e.clientY));
    else if (mode === 'erase') { if (loc.isLabel) eraseCell(loc); else eraseAt(cell, loc, e.clientX, e.clientY); }
  }
  function swallow(e) {
    if (!alive() || !enabled || !mode) return;
    if (e.composedPath && e.composedPath().includes(barHost)) return;
    const cell = e.target.closest && e.target.closest('td,th');
    if (cell && cell.closest('table') && !passThrough(e, cell)) { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); }
  }

  async function toggleHighlight(loc) {
    snapshot();
    const color = curColor;
    if (scope === 'all') {
      // 공통 규칙은 줄 단위 — 같은 줄 이름이면 모든 고객에 칠해짐
      const i = rules.findIndex(r => r.sec === loc.sec && r.row === loc.row);
      if (i >= 0 && (color === 'x' || rules[i].color === color)) rules.splice(i, 1);
      else if (color !== 'x') { if (i >= 0) rules[i].color = color; else rules.push({ sec: loc.sec, row: loc.row, color }); }
      saveRules();
      toast(i >= 0 && (color === 'x' || !rules.find(r => r.sec === loc.sec && r.row === loc.row)) ? `모든 고객: '${loc.row}' 줄 형광펜 해제` : `모든 고객: '${loc.row}' 줄 형광펜`);
    } else {
      const col = loc.isLabel ? '*' : loc.col;
      const i = data.hl.findIndex(h => h.sec === loc.sec && h.row === loc.row && h.col === col);
      if (i >= 0 && (color === 'x' || data.hl[i].color === color)) data.hl.splice(i, 1);
      else if (color !== 'x') { if (i >= 0) data.hl[i].color = color; else data.hl.push({ sec: loc.sec, row: loc.row, col, color }); }
      await saveCustomer();
    }
    applyAll();
  }

  // ── 글자 수정 입력창 ───────────────────────────────
  let edBox = null;
  // ✏️ 글자 수정 — 칸 위에 그 칸과 똑같은 모양(글꼴·크기·정렬·여백)의 입력 자리를 겹쳐 '표에 바로 쓰는' 방식.
  //   CRM 칸 자체를 고치지 않으므로 CRM 화면이 다시 그려져도 입력이 깨지지 않는다. Enter 저장 · Esc 취소 · 비우면 원래 글자.
  let edCell = null;
  const ED_COLORS = [
    { k: '', name: '기본(CRM 색)', c: '#1B242D' }, { k: '#E11D48', name: '빨강', c: '#E11D48' }, { k: '#2563EB', name: '파랑', c: '#2563EB' },
    { k: '#059669', name: '초록', c: '#059669' }, { k: '#EA580C', name: '주황', c: '#EA580C' }, { k: '#7C3AED', name: '보라', c: '#7C3AED' }
  ];
  let edColor = '';
  function openEditor(cell, loc) {
    closeEditor();
    const prevEd = data.edits.find(x => x.sec === loc.sec && x.row === loc.row && x.col === loc.col);
    const cur = prevEd ? prevEd.text : ctext(cell).trim();
    edColor = prevEd && prevEd.color ? prevEd.color : '';
    const orig = originalText(cell);
    const cs = getComputedStyle(cell);
    edBox = document.createElement('div');
    edBox.setAttribute('data-tce-ui', '');
    const sr = edBox.attachShadow({ mode: 'closed' });
    sr.innerHTML = `<style>
      .e{position:fixed;z-index:2147483646;box-sizing:border-box;background:#fff;outline:none;box-shadow:0 0 0 2px #6366F1,0 6px 18px rgba(15,23,42,.18);
        border-radius:3px;overflow:hidden;white-space:pre-wrap;word-break:break-all;cursor:text;display:flex;align-items:center}
      .e > div{width:100%;outline:none;min-height:1em}
      .e > div:empty::before{content:"(빈 칸)";color:#C0C4CF;font-weight:500}
      .e ::selection{background:rgba(99,102,241,.22);color:var(--c,#1B242D);-webkit-text-fill-color:var(--c,#1B242D)}
      .bar{position:fixed;z-index:2147483646;display:flex;align-items:center;gap:6px;background:rgba(31,35,48,.96);backdrop-filter:blur(8px);border-radius:12px;padding:6px 8px;
        box-shadow:0 10px 28px rgba(17,24,39,.3);font:12px -apple-system,"Malgun Gothic",sans-serif;color:#E5E7EB;white-space:nowrap}
      .sw{width:18px;height:18px;border-radius:50%;border:0;cursor:pointer;padding:0;box-shadow:inset 0 0 0 1.5px rgba(255,255,255,.35)}
      .sw.sel{box-shadow:0 0 0 2px rgba(31,35,48,.96),0 0 0 4px #A5B4FC}
      .sep{width:1px;height:16px;background:rgba(255,255,255,.18)}
      .bt{border:0;border-radius:8px;padding:4px 9px;font:inherit;font-weight:700;cursor:pointer;background:rgba(255,255,255,.1);color:#fff}
      .bt:hover{background:rgba(255,255,255,.2)}
      .k{color:#9CA3AF}</style>
      <div class="e"><div contenteditable="true" spellcheck="false"></div></div>
      <div class="bar"><span class="k">글자색</span>${ED_COLORS.map(c => `<button class="sw" data-c="${c.k}" title="${c.name}" style="background:${c.c}"></button>`).join('')}
        <span class="sep"></span><button class="bt" data-a="clear" title="칸을 비웁니다">비우기</button><button class="bt" data-a="orig" title="CRM 원래 글자로">↺ 원래 글자</button>
        <span class="sep"></span><span class="k">Enter 저장 · Esc 취소</span></div>`;
    const box = sr.querySelector('.e'), ed = sr.querySelector('.e > div'), bar = sr.querySelector('.bar');
    ['fontFamily', 'fontSize', 'lineHeight', 'textAlign', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'letterSpacing'].forEach(k => { box.style[k] = cs[k]; });
    box.style.fontWeight = '600'; box.style.caretColor = '#4F46E5';
    if (parseFloat(cs.paddingLeft) < 4) box.style.paddingLeft = '4px';
    ed.style.textAlign = cs.textAlign;
    ed.textContent = cur;
    const showColor = () => {
      box.style.color = edColor || '#1B242D'; box.style.setProperty('--c', edColor || '#1B242D');
      sr.querySelectorAll('.sw').forEach(b => b.classList.toggle('sel', b.dataset.c === edColor));
    };
    showColor();
    let closed = false;
    const save = async (text, revert) => {
      if (closed) return; closed = true;
      snapshot();
      const i = data.edits.findIndex(x => x.sec === loc.sec && x.row === loc.row && x.col === loc.col);
      const t = String(text == null ? '' : text).replace(/ /g, ' ').trim();
      if (revert || (t === orig && !edColor)) { if (i >= 0) data.edits.splice(i, 1); }
      else {
        const rec = { sec: loc.sec, row: loc.row, col: loc.col, text: t };
        if (edColor) rec.color = edColor;
        if (i >= 0) data.edits[i] = rec; else data.edits.push(rec);
      }
      await saveCustomer(); closeEditor(); applyAll();
    };
    // 도구 줄을 눌러도 입력칸 포커스를 잃지 않게(잃으면 저장돼 버림)
    bar.addEventListener('mousedown', ev => ev.preventDefault());
    bar.addEventListener('click', ev => {
      const b = ev.target.closest('button'); if (!b) return;
      if (b.dataset.c !== undefined) { edColor = b.dataset.c; showColor(); save(ed.textContent); return; }   // 색을 누르면 바로 표에 적용
      if (b.dataset.a === 'clear') { ed.textContent = ''; ed.focus(); return; }
      if (b.dataset.a === 'orig') save(null, true);
    });
    ed.addEventListener('keydown', ev => {
      ev.stopPropagation();
      if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); save(ed.textContent); }
      else if (ev.key === 'Escape') { closed = true; closeEditor(); }
    });
    ed.addEventListener('blur', () => { setTimeout(() => { if (!closed && edBox) save(ed.textContent); }, 0); });
    edCell = cell;
    document.documentElement.appendChild(edBox);
    edBox.__place = () => {
      if (!edCell || !edCell.isConnected) return;
      const r = edCell.getBoundingClientRect();
      box.style.left = r.left + 'px'; box.style.top = r.top + 'px'; box.style.width = r.width + 'px'; box.style.minHeight = r.height + 'px';
      const bw = bar.offsetWidth || 420;
      bar.style.left = Math.max(8, Math.min(window.innerWidth - bw - 8, r.left)) + 'px';
      bar.style.top = (r.bottom + 46 > window.innerHeight ? r.top - 40 : r.bottom + 6) + 'px';
    };
    edBox.__place();
    setTimeout(() => {
      ed.focus();
      try { const rg = document.createRange(); rg.selectNodeContents(ed); const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(rg); } catch (e) {}
    }, 0);
  }
  function closeEditor() { if (edBox) { edBox.remove(); edBox = null; } edCell = null; }

  // ── 보험 순서 기억 · 다시 맞추기 ─────────────────────
  function headerCells() {
    const { parsed } = mainScan();
    for (const pt of parsed) {
      const tr = pt.t.querySelector('tr'); if (!tr) continue;
      const hs = Array.prototype.filter.call(tr.children, c => c.getAttribute('aria-roledescription') === 'sortable');
      if (hs.length) return hs;
    }
    return [];
  }
  function currentOrder() {
    const s = mainScan(), n = headerCells().length;
    if (!n) return [];
    const ks = s.keys.slice(0, n);
    // 아직 내용이 덜 그려진 표(증권번호가 비었거나 같은 키가 겹침)는 순서로 치지 않음
    const empty = ['n' + hash(''), 'm' + hash('')];   // 아직 비어 있는 증권번호 칸
    if (ks.length !== n || new Set(ks).size !== ks.length || ks.some(k => k.length < 3 || empty.includes(k))) return [];
    return ks;
  }
  const sameSet = (a, b) => a.length === b.length && a.every(k => b.includes(k));
  // 표가 다 그려지고 1초 넘게 그대로일 때까지 기다림 (새 브라우저로 열면 CRM이 표를 여러 번에 나눠 그림)
  async function waitStable(maxMs) {
    let last = '', since = Date.now();
    const t0 = Date.now();
    while (Date.now() - t0 < maxMs) {
      const sig = currentOrder().join(',');
      if (sig !== last) { last = sig; since = Date.now(); }
      else if (sig && Date.now() - since >= 700) return true;
      await sleep(250);
    }
    return !!last;
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  function key(el, code) { el.dispatchEvent(new KeyboardEvent('keydown', { key: code === 'Space' ? ' ' : code, code, bubbles: true, cancelable: true })); }
  // CRM 머리칸 옮기기 — CRM 버전에 따라 키보드로만/끌기로만 되는 경우가 있어 여러 방법을 차례로 시도하고,
  // 한 번 된 방법은 기억해서 다음 칸부터 그 방법을 먼저 쓴다.
  let goodWay = '';
  try { chrome.storage.local.get(['anno_move_way'], v => { if (v && v.anno_move_way) goodWay = v.anno_move_way; }); } catch (e) {}
  const center = el => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width }; };
  function grips(h) {   // 실제로 잡히는 곳: 머리칸 자체 또는 안쪽 손잡이(버튼)
    const out = [];
    const c = center(h), hit = document.elementFromPoint(c.x, c.y);
    if (hit && h.contains(hit)) out.push(hit);
    h.querySelectorAll('button,[role="button"],[data-dnd-handle],[draggable="true"]').forEach(b => out.push(b));
    out.push(h);
    return out.filter((x, i, a) => a.indexOf(x) === i);
  }
  async function viaKeys(el, steps, dir) {
    el.focus(); key(el, 'Space'); await sleep(180);
    for (let i = 0; i < steps; i++) { key(document.activeElement && document.activeElement !== document.body ? document.activeElement : el, dir); await sleep(150); }
    key(document.activeElement && document.activeElement !== document.body ? document.activeElement : el, 'Space'); await sleep(400);
  }
  async function viaDrag(el, target, kind, toLeft) {
    const P = kind === 'pointer';
    const a = center(el), b = center(target);
    const tx = b.x + (toLeft ? -b.w * 0.25 : b.w * 0.25), ty = b.y;
    const fire = (node, type, x, y, buttons) => {
      const o = { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, screenX: x, screenY: y, button: 0, buttons };
      node.dispatchEvent(P ? new PointerEvent(type, Object.assign({ pointerId: 1, pointerType: 'mouse', isPrimary: true }, o)) : new MouseEvent(type, o));
    };
    fire(el, P ? 'pointerdown' : 'mousedown', a.x, a.y, 1);
    await sleep(40);
    fire(document, P ? 'pointermove' : 'mousemove', a.x + (toLeft ? -6 : 6), a.y + 1, 1);   // 끌기 시작 거리
    await sleep(goodWay === kind ? 60 : 280);                                              // 처음엔 길게 누르기 조건 대비, 된 방법이면 짧게
    const n = goodWay === kind ? 6 : 14;
    for (let i = 1; i <= n; i++) { fire(document, P ? 'pointermove' : 'mousemove', a.x + (tx - a.x) * i / n, a.y + (ty - a.y) * i / n, 1); await sleep(goodWay === kind ? 16 : 30); }
    await sleep(goodWay === kind ? 60 : 120);
    fire(document, P ? 'pointerup' : 'mouseup', tx, ty, 0);
    await sleep(goodWay === kind ? 280 : 450);
  }
  async function moveColumn(from, to) {
    const hs = headerCells(), h = hs[from], target = hs[to]; if (!h || !target) return false;
    const before = currentOrder().join(',');
    const changed = () => { const now = currentOrder().join(','); return now && now !== before; };
    const toLeft = to < from, steps = Math.abs(to - from), dir = toLeft ? 'ArrowLeft' : 'ArrowRight';
    const ways = ['keys', 'pointer', 'mouse'];
    if (goodWay) ways.sort((x, y) => (x === goodWay ? -1 : 0) - (y === goodWay ? -1 : 0));
    for (const w of ways) {
      for (const g of grips(h)) {
        if (w === 'keys') await viaKeys(g, steps, dir);
        else await viaDrag(g, headerCells()[to] || target, w, toLeft);
        if (changed()) { if (goodWay !== w) { goodWay = w; try { chrome.storage.local.set({ anno_move_way: w }); } catch (e) {} } return true; }
        try { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })); } catch (e) {}   // 반쯤 잡힌 상태 풀기
        await sleep(120);
      }
    }
    return false;
  }
  // ⚡ 한 번에 맞추기 — CRM 화면 프로그램 안의 '열 순서' 를 바로 바꾼다 (order-main.js, 페이지 쪽에서 실행)
  let _omReady = null;
  function _omInject() {
    if (_omReady) return _omReady;
    _omReady = new Promise(res => {
      try {
        const sc = document.createElement('script');
        sc.src = chrome.runtime.getURL('content/order-main.js');
        sc.onload = () => { sc.remove(); res(true); }; sc.onerror = () => res(false);
        (document.head || document.documentElement).appendChild(sc);
      } catch (e) { res(false); }
    });
    return _omReady;
  }
  async function fastOrder(target) {
    if (!(await _omInject())) return false;
    const cur = currentOrder();
    const perm = target.map(k => cur.indexOf(k));
    if (perm.some(i => i < 0)) return false;
    const reqId = 'o' + Date.now() + Math.random().toString(36).slice(2, 6);
    const res = await new Promise(r => {
      const on = ev => { if (ev.source === window && ev.data && ev.data.__sdhOrderRes === reqId) { window.removeEventListener('message', on); r(ev.data); } };
      window.addEventListener('message', on);
      window.postMessage({ __sdhOrder: 'apply', reqId, perm }, '*');
      setTimeout(() => { window.removeEventListener('message', on); r({ ok: false, why: 'timeout' }); }, 8000);
    });
    if (!res.ok) { console.info('[상담도우미] 한 번에 순서 맞추기 불가(' + res.why + ') — 하나씩 옮깁니다'); return false; }
    for (let i = 0; i < 15; i++) { await sleep(100); if (currentOrder().join(',') === target.join(',')) return true; }
    // 화면(보험 내용 줄)이 기대대로 바뀌지 않았으면 — 머리칸만 바뀌었을 수 있으니 원래대로 되돌리고 끌어 옮기기로
    window.postMessage({ __sdhOrder: 'revert', reqId }, '*');
    console.info('[상담도우미] 한 번에 맞추기 결과가 화면과 달라 되돌림 — 하나씩 옮깁니다');
    await sleep(300);
    return false;
  }

  // 한 보험(key)을 to 자리로 — 한 번 끌어 놓으면 한 칸 어긋나 떨어지거나, 표가 옆으로 넓어 목적지 칸이
  // 화면 밖이면 놓을 곳이 없어 실패한다. → 둘 다 보이게 옆으로 스크롤하고, 멀면 보이는 데까지 나눠 옮기고,
  // 옮긴 뒤 실제 자리를 다시 확인해 맞을 때까지 몇 번 더 한다.
  function _visibleIdx(hs) {
    const box = scrollBoxX(hs[0]); const br = box ? box.getBoundingClientRect() : { left: 0, right: innerWidth };
    return hs.map(h => { const r = h.getBoundingClientRect(); return r.left >= Math.max(0, br.left) - 2 && r.right <= Math.min(innerWidth, br.right) + 2; });
  }
  function scrollBoxX(el) {
    for (let p = el && el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (/(auto|scroll|overlay)/.test(cs.overflowX) && p.scrollWidth > p.clientWidth + 2) return p;
    }
    return null;
  }
  async function moveKeyTo(key, to) {
    for (let tries = 0; tries < 6; tries++) {
      const cur = currentOrder(), j = cur.indexOf(key);
      if (j < 0) return false;
      if (j === to) return true;
      let hs = headerCells();
      try { hs[to].scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) {}
      await sleep(80);
      hs = headerCells();
      let vis = _visibleIdx(hs);
      if (!vis[j]) { try { hs[j].scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) {} await sleep(80); hs = headerCells(); vis = _visibleIdx(hs); }
      // 출발 칸과 목적지 칸이 함께 안 보이면 보이는 범위 끝까지만 먼저 옮김
      let t = to;
      if (!vis[t]) { const dir = to < j ? -1 : 1; t = j; while (t + dir >= 0 && t + dir < hs.length && vis[t + dir] && t !== to) t += dir; if (t === j) t = j + dir; }
      if (!(await moveColumn(j, t))) return false;
    }
    return currentOrder().indexOf(key) === to;
  }

  // 👥 계약자와 피보험자가 다른 보험 — '계약자/피보험자' 줄이 "홍길동/본인" 이면 같음, "홍길동/자녀"·"홍길동/김영희" 면 다름
  let diffLeft = true;
  try { chrome.storage.local.get(['anno_diff_left'], v => { diffLeft = !(v && v.anno_diff_left === false); }); } catch (e) {}
  function diffKeys() { return diffKeysIn(mainScan()); }
  function diffKeysIn(scan) {
    const { parsed, keys } = scan;
    const out = new Set();
    for (const pt of parsed) {
      const both = pt.rows.find(x => /^계약자\s*\/\s*피보험자$/.test(x.p.label.replace(/\s+/g, ' ').trim()));
      const ca = pt.rows.find(x => x.p.label.trim() === '계약자'), ia = pt.rows.find(x => x.p.label.trim() === '피보험자');
      if (both) {
        both.p.prod.forEach((c, i) => {
          const t = cellText(c).replace(/\s+/g, '');
          const m = t.match(/^([^/]*)\/(.*)$/); if (!m || !keys[i]) return;
          // 🐛 FIX(2026-12-08): '본인,박*진'·'본인,주택1' 처럼 피보험자 목록에 본인(계약자)이 들어 있으면 본인 보험으로 봄
          //   (예전엔 '본인' 한 글자와 정확히 같을 때만 본인으로 봐서 가족·주택이 함께 든 보험이 '다른 피보험자'로 맨 왼쪽에 끌려갔다)
          const _ins = m[2] ? m[2].split(/[,，·]/).map(x => x.trim()).filter(Boolean) : [];
          if (_ins.length && !_ins.some(x => x === '본인' || x === m[1])) out.add(keys[i]);
        });
        break;
      }
      if (ca && ia) {
        ca.p.prod.forEach((c, i) => { const a = cellText(c).trim(), b = cellText(ia.p.prod[i] || c).trim(); if (keys[i] && b && b !== '본인' && a !== b) out.add(keys[i]); });
        break;
      }
    }
    // 손으로 정한 분류가 우선 — 'same' = 계약자·피보험자 같은 쪽(본인 포함), 'diff' = 다른 피보험자
    const ov = (data && data.diffOv) || {};
    keys.forEach(k => { if (ov[k] === 'same') out.delete(k); else if (ov[k] === 'diff') out.add(k); });
    return out;
  }
  // 맞출 순서 = 기억한 순서(없으면 CRM 순서) → 계약자·피보험자가 다른 보험을 맨 왼쪽으로 (각 무리 안의 순서는 그대로)
  function desiredOrder(cur) {
    const want = Array.isArray(data.order) && data.order.length ? data.order : cur;
    let target = want.filter(k => cur.includes(k)).concat(cur.filter(k => !want.includes(k)));
    // 🐛 FIX(2026-12-08): 기억한 순서(1차 상담·직접 옮김)가 있으면 그대로 따름 — '다른 피보험자 맨 왼쪽'을 그 위에 또 적용하면
    //   1차 상담이 경고 보험을 오른쪽으로 모은 순서를 새로고침·CRM 다시 그리기 때마다 되돌려, 보험이 왔다갔다 했다.
    const _saved = Array.isArray(data.order) && data.order.length;
    if (diffLeft && !_saved) { const d = diffKeys(); if (d.size) target = target.filter(k => d.has(k)).concat(target.filter(k => !d.has(k))); }
    return target;
  }

  // 🙈 피보험자가 다른 사람인 보험 숨기기 — 그 보험의 세로줄 전체(머리칸 포함)를 화면에서만 감춤.
  //   본문 표와 미리보기 창(페인트프로·이미지 복사) 모두에 적용. CRM 데이터·순서는 그대로.
  // hideDiff: '' = 전부 보기, 'hide' = 피보험자 다른 보험 숨기기, 'only' = 피보험자 다른 보험만 보기
  let hideDiff = '', hiddenN = 0;
  try { chrome.storage.local.get(['anno_hide_diff'], v => { const x = v && v.anno_hide_diff; hideDiff = x === true ? 'hide' : (x === 'hide' || x === 'only' ? x : ''); scheduleApply(); }); } catch (e) {}
  const HIDE = 'data-tce-hide';
  function hideCell(el) {
    if (!el || el.hasAttribute(HIDE)) return;
    el.setAttribute(HIDE, el.style.getPropertyValue('display') || '');
    el.style.setProperty('display', 'none', 'important');
  }
  // 📊 숨긴 보험이 있으면 왼쪽 요약(보험 개수·월납/기납/잔여/총 보험료 합계)을 남은 보험 기준으로 다시 계산.
  //   CRM이 합계에 넣는 보험만 센다 — 원래 합계를 그대로 맞추는 규칙(전부 / 납입종료 제외 / +정상만)을 골라 씀.
  const sumOrig = new Map();          // 글자 노드 → 원래 글자
  function restoreSummary() { sumOrig.forEach((v, n) => { if (n.isConnected) n.nodeValue = v; }); sumOrig.clear(); }
  function fixSummary(root) {
    const num = str => { const m = String(str).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/); return m ? +m[0] : 0; };
    root.querySelectorAll('table').forEach(t => {
      if (root === document && t.closest('[role="dialog"]')) return;
      const rows = Array.prototype.filter.call(t.querySelectorAll('tr'), r => r.closest('table') === t);
      const box = rows.length && Array.prototype.find.call(rows[0].children, c => /보험\s*개수/.test(c.textContent || ''));
      if (!box) return;
      const lab = r => { const h = Array.prototype.find.call(r.children, c => c.tagName === 'TH' && c !== box); return h ? h.textContent.replace(/\s+/g, '') : ''; };
      const tds = r => Array.prototype.filter.call(r.children, c => c.tagName === 'TD');
      const rowOf = name => rows.find(r => lab(r) === name);
      const prem = ['월납보험료', '기납보험료', '잔여보험료', '총보험료'].map(rowOf);
      if (prem.some(r => !r)) return;
      const n = tds(prem[0]).length; if (!n) return;
      const hid = tds(prem[0]).map(c => c.hasAttribute(HIDE));
      if (!hid.some(Boolean)) return;
      // 요약 칸의 값 글자 노드: 이름(보험 개수 등) 다음에 오는 숫자 글자
      const leaves = []; const w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      for (let x = w.nextNode(); x; x = w.nextNode()) if (x.nodeValue.trim()) leaves.push(x);
      const slots = {};
      [['cnt', /보험\s*개수/], ['m', /월납/], ['g', /기납/], ['j', /잔여/], ['t', /총\s*보험료/]].forEach(([k, re]) => {
        const i = leaves.findIndex(x => re.test(x.nodeValue));
        const v = i >= 0 && leaves.slice(i + 1).find(x => /\d/.test(x.nodeValue));
        if (v) slots[k] = v;
      });
      if (!slots.cnt) return;
      const orig = k => slots[k] ? num(sumOrig.has(slots[k]) ? sumOrig.get(slots[k]) : slots[k].nodeValue) : null;
      const M = prem.map(r => tds(r).map(c => num(ctext(c))));
      const payR = rowOf('납입여부'), stR = rowOf('계약상태');
      const pay = payR ? tds(payR).map(c => ctext(c).trim()) : [], st = stR ? tds(stR).map(c => ctext(c).trim()) : [];
      const rulesC = [
        () => true,
        j => !/납입\s*종료|완납/.test(pay[j] || ''),
        j => !/납입\s*종료|완납/.test(pay[j] || '') && (!st[j] || /정상/.test(st[j]))
      ];
      const keys = ['m', 'g', 'j', 't'];
      const fits = f => { const use = M[0].map((_, j) => f(j)); return use.filter(Boolean).length === orig('cnt') && keys.every((k, i) => orig(k) == null || M[i].reduce((a, v, j) => a + (use[j] ? v : 0), 0) === orig(k)); };
      const rule = rulesC.find(fits) || rulesC[1];
      const use = M[0].map((_, j) => rule(j) && !hid[j]);
      const set = (k, val) => {
        const node = slots[k]; if (!node) return;
        if (!sumOrig.has(node)) sumOrig.set(node, node.nodeValue);
        node.nodeValue = sumOrig.get(node).replace(/-?[\d,]+(?:\.\d+)?/, Math.round(val).toLocaleString('ko-KR'));
      };
      set('cnt', use.filter(Boolean).length);
      keys.forEach((k, i) => set(k, M[i].reduce((a, v, j) => a + (use[j] ? v : 0), 0)));
    });
  }
  function fixCovSums(scan, root) {
    // CRM 합계는 계약상태 '정상' 보험만 더한다 (해지·만기·실효 제외) — 같은 규칙 + 숨긴 보험 빼기
    let status = null;
    for (const pt of scan.parsed) { const r = pt.rows.find(x => nsp(x.p.label) === '계약상태'); if (r) { status = r.p.prod.map(c => nsp(ctext(c))); break; } }
    scan.parsed.forEach(pt => {
      if (pt.sec !== 'cat' || (root === document && pt.t.closest('[role="dialog"]'))) return;
      pt.rows.forEach(({ tr, p }) => {
        const cs = Array.prototype.filter.call(tr.children, c => c.tagName === 'TD' || c.tagName === 'TH');
        let k = -1; cs.forEach((c, j) => { if (c.tagName === 'TH') k = j; });
        const th = cs[k], prev = cs[k - 1];
        if (!th || !prev || prev.tagName !== 'TD') return;   // 합계 칸이 있는 보장 줄만
        const tw = document.createTreeWalker(th, NodeFilter.SHOW_TEXT); let numNode = null;
        for (let n = tw.nextNode(); n; n = tw.nextNode()) if (/\d/.test(n.nodeValue) && !(n.parentElement && n.parentElement.closest(OURS_SEL))) { numNode = n; break; }
        if (!numNode) return;
        const orig = sumOrig.has(numNode) ? sumOrig.get(numNode) : numNode.nodeValue;
        let sum = 0;
        p.prod.forEach((c, j) => { if (!c || c.hasAttribute(HIDE) || getComputedStyle(c).display === 'none') return; if (status && status[j] !== undefined && status[j] !== '정상') return; const v = toMan(ctext(c)); if (v != null) sum += v; });
        const txt = orig.replace(/-?[\d,]+(?:\.\d+)?/, (Math.round(sum * 100) / 100).toLocaleString('ko-KR'));
        if (txt === numNode.nodeValue) return;
        if (!sumOrig.has(numNode)) sumOrig.set(numNode, orig);
        numNode.nodeValue = txt;
      });
    });
  }
  function unhideAll() {
    restoreSummary();
    document.querySelectorAll('[' + HIDE + ']').forEach(el => {
      const v = el.getAttribute(HIDE);
      if (v) el.style.setProperty('display', v); else el.style.removeProperty('display');
      el.removeAttribute(HIDE);
    });
  }
  function hideDiffCols(scan) {
    const n = scan.keys.length; if (!n) return 0;
    const d = diffKeysIn(scan); if (!d.size) return 0;   // 'only' 인데 다른 보험이 없으면 전부 그대로 보임
    const idx = scan.keys.map((k, i) => (hideDiff === 'only' ? !d.has(k) : d.has(k)) ? i : -1).filter(i => i >= 0);
    scan.parsed.forEach(pt => {
      Array.prototype.forEach.call(pt.t.querySelectorAll('tr'), tr => {
        if (tr.closest('table') !== pt.t) return;
        const cells = Array.prototype.filter.call(tr.children, c => c.tagName === 'TD' || c.tagName === 'TH');
        let prod = null;
        const p = parseRow(tr);
        if (p && p.prod.length === n) prod = p.prod;
        else {
          const so = cells.filter(c => c.getAttribute('aria-roledescription') === 'sortable');
          if (so.length === n) prod = so;
          else if (cells.length > n && cells.slice(-n).every(c => c.colSpan === 1)) prod = cells.slice(-n);
        }
        if (prod) idx.forEach(i => hideCell(prod[i]));
      });
      const cols = Array.prototype.filter.call(pt.t.querySelectorAll('col'), c => c.closest('table') === pt.t);
      if (cols.length > n) idx.forEach(i => hideCell(cols[cols.length - n + i]));
    });
    return idx.length;
  }

  async function replayOrder() {
    if (!enabled) return;
    let cur = currentOrder();
    if (!cur.length) return;
    if (!(Array.isArray(data.order) && data.order.length) && !(diffLeft && diffKeys().size)) return;
    // 저장된 순서에 있는 보험만 그 순서로, 새로 생긴 보험은 CRM 순서대로 뒤에 + 계약자≠피보험자 보험은 맨 왼쪽
    const target = desiredOrder(cur);
    if (target.join(',') === cur.join(',')) { lastOrderSig = cur.join(','); return; }
    replaying = true;
    let failed = false;
    try {
      if (await fastOrder(target)) { lastOrderSig = target.join(','); toast('⚡ 기억한 보험 순서로 바로 맞췄습니다'); return; }
      for (let pass = 0; pass < 2 && !failed && currentOrder().join(',') !== target.join(','); pass++) {
        for (let i = 0; i < target.length; i++) {
          cur = currentOrder();
          const j = cur.indexOf(target[i]);
          if (j < 0 || j === i) continue;
          if (!(await moveKeyTo(target[i], i))) { failed = true; break; }
        }
      }
      if (failed) toast('⚠ 기억한 보험 순서를 맞추지 못했습니다 — CRM 순서 그대로 둡니다');
    } finally { lastOrderSig = currentOrder().join(','); replaying = false; }
    if (lastOrderSig === target.join(',')) toast('↔ 기억한 보험 순서로 맞췄습니다');
  }
  async function watchOrder() {
    if (replaying || !enabled || !cid || !orderReady) return;
    const cur = currentOrder(), sig = cur.join(',');
    if (!sig || sig === lastOrderSig) return;
    const prev = lastOrderSig ? lastOrderSig.split(',') : [];
    if (!lastOrderSig || !sameSet(cur, prev)) {   // 보험이 늘거나 줄면(표가 마저 그려짐) 기준을 새로 잡고, 기억한 순서와 다르면 다시 맞춤
      lastOrderSig = sig;
      if (autoFixes < 3) {
        const target = desiredOrder(cur);
        if (target.join(',') !== sig) { autoFixes++; replayOrder(); }
      }
      return;
    }
    if (Date.now() - userTouchAt > 6000) {
      // 사용자가 옮긴 게 아님 = CRM이 화면을 새로 그리며 원래 순서로 되돌림 → 기억한 순서로 다시 맞춤
      lastOrderSig = sig;
      if (autoFixes < 3 && desiredOrder(cur).join(',') !== sig) { autoFixes++; replayOrder(); }
      return;
    }
    lastOrderSig = sig;
    snapshot();
    data.order = sig.split(',');
    await saveCustomer();
    toast('↔ 바꾼 보험 순서를 기억했습니다 (다음에 열어도 이 순서)');
    renderBar();
  }

  // ── 도구 막대 ─────────────────────────────────────
  let barHost = null, barRoot = null, toastTimer = null;
  function ensureBar() {
    if (barHost && document.documentElement.contains(barHost)) return;
    barHost = document.createElement('div');
    barHost.setAttribute('data-tce-ui', '');
    barRoot = barHost.attachShadow({ mode: 'closed' });
    document.documentElement.appendChild(barHost);
  }
  function toast(msg) {
    if (!barRoot) return;
    const t = barRoot.querySelector('.t'); if (!t) return;
    t.textContent = msg; t.style.opacity = '1'; t.style.transform = 'none';
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.style.opacity = '0'; t.style.transform = 'translateY(-4px)'; }, 3500);
  }
  let barOpen = false;
  // ═══════════════════════════════════════════════════════════════
  // 🔢 보험 번호표 — 상품명 위에 1·2·3… 번호를 띄우고, 번호를 눌러 바꾸면 그 자리로 옮긴다
  //   번호표는 표 바깥의 확장 전용 층에 그려서 CRM 화면·이미지에는 들어가지 않는다.
  //   미리보기 창이 떠 있거나(이미지 복사·페인트프로) 페인트프로가 찍는 중이면 숨긴다.
  // ═══════════════════════════════════════════════════════════════
  let numsOn = true, numHost = null, numRoot = null, numEdit = -1, numBusy = false;
  try { chrome.storage.local.get(['anno_nums'], v => { numsOn = !(v && v.anno_nums === false); drawNums(); }); } catch (e) {}
  function ensureNumHost() {
    if (numHost && document.documentElement.contains(numHost)) return;
    numHost = document.createElement('div');
    numHost.setAttribute('data-tce-ui', '');
    numHost.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;z-index:2147483644;pointer-events:none;';
    numRoot = numHost.attachShadow({ mode: 'closed' });
    document.documentElement.appendChild(numHost);
  }
  function numsHidden() {
    return !enabled || !numsOn || !cid || !orderReady || false ||
      document.documentElement.hasAttribute('data-sdh-capturing') || !!document.querySelector('[role="dialog"]');
  }
  // 번호표 자리 — 칸 위(자리가 없으면 칸 왼쪽 위 구석)
  // 표를 품고 스크롤되는 상자(없으면 페이지 자체) — 번호표는 그 상자의 보이는 맨 위에 붙어 따라온다
  function scrollBox(el) {
    for (let p = el && el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (/(auto|scroll|overlay)/.test(cs.overflowY) && p.scrollHeight > p.clientHeight + 2) return p;
    }
    return null;
  }
  function numPos(r, visTop) {
    // ① 칸 위에 자리가 있으면 칸 바로 위 가운데
    if (r.top - 42 >= visTop + 30) return { top: r.top - 42, left: r.left + r.width / 2 };   // ('경고' 꼬리표는 번호표 위로 살짝 나옴)
    // ② 머리칸이 아직 보이는데 위에 자리가 없으면 칸 왼쪽 위 구석 — 가운데를 가리면 CRM 에서 끌어 옮기기가 막힌다
    if (r.bottom > visTop + 42) return { top: Math.max(visTop + 2, r.top + 2), left: r.left + 52 };
    // ③ 머리칸이 위로 지나갔으면 보이는 영역 맨 위에 떠서 따라온다
    return { top: visTop + 6, left: r.left + r.width / 2 };
  }
  // 화면을 그리는 매 순간(스크롤·창 크기·CRM 화면 움직임) 머리칸을 따라 번호표 자리를 옮긴다
  function placeNums() {
    if (!numRoot || !numRoot.__cells) return;
    const hs = numRoot.__cells;
    const sb = numRoot.__box && numRoot.__box.isConnected ? numRoot.__box : null;
    const visTop = sb ? Math.max(0, sb.getBoundingClientRect().top) : 0;
    // 보장분석 표들(보장·특약 등 여러 개일 수 있음) 중 가장 아래 끝 — 이게 보이는 동안 번호표를 띄워 둔다
    let bottom = -1;
    (numRoot.__tables || []).forEach(t => { if (t.isConnected) bottom = Math.max(bottom, t.getBoundingClientRect().bottom); });
    if (bottom < 0 && hs[0] && hs[0].isConnected) bottom = (hs[0].closest('table') || hs[0]).getBoundingClientRect().bottom;
    numRoot.querySelectorAll('[data-i]').forEach(el => {
      const h = hs[Number(el.dataset.i)];
      if (!h || !h.isConnected) { el.style.display = 'none'; return; }
      const r = h.getBoundingClientRect();
      if (r.width < 4 || bottom < visTop + 44 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) { el.style.display = 'none'; return; }
      const p = numPos(r, visTop);
      el.style.display = '';
      el.style.left = p.left + 'px';
      el.style.top = p.top + 'px';
    });
  }
  (function follow() { try { placeNums(); if (edBox && edBox.__place) edBox.__place(); } catch (e) {} requestAnimationFrame(follow); })();
  function drawNums() {
    const hs = onCover() ? headerCells() : [];
    if (numsHidden() || hs.length < 2) { if (numRoot) { numRoot.innerHTML = ''; numRoot.__sig = ''; numRoot.__cells = null; } return; }
    ensureNumHost();
    numRoot.__cells = hs;
    numRoot.__box = scrollBox(hs[0].closest('table') || hs[0]);
    try { numRoot.__tables = mainScan().parsed.map(pt => pt.t); } catch (e) { numRoot.__tables = []; }
    // 번호표를 새로 만드는 건 칸 수·고치는 중·옮기는 중이 바뀔 때만 (스크롤 중 다시 만들면 입력칸이 사라짐)
    let ord = []; try { ord = currentOrder(); } catch (e) {}
    const wk = hs.map((h, i) => warnKeys.has(ord[i]) ? ('⚠ 경고' + (tagKeys.has(ord[i]) ? ' · ' + [...tagKeys.get(ord[i])].join(' · ') : '')) : chkKeys.has(ord[i]) ? '✔ 확인' : '');
    const ab = hs.map((h, i) => aboveKeys.get(ord[i]) || '');
    // 숨긴 보험(빼기·만 보기)은 번호에서 빼고, 보이는 보험만 1,2,3… 차례로 번호를 매긴다
    const visIdx = []; const ordOf = hs.map((h, i) => { if (!shownCell(h)) return -1; visIdx.push(i); return visIdx.length - 1; });
    const consult = inConsult();
    const sig = hs.length + '#' + numEdit + '#' + (numBusy ? 1 : 0) + '#' + wk.join('|') + '#' + ab.join('|') + '#' + ordOf.join(',') + '#' + consult;
    if (numRoot.__sig === sig) { placeNums(); return; }
    numRoot.__sig = sig;
    numRoot.innerHTML = `<style>
      .g{position:fixed;pointer-events:auto;display:flex;align-items:stretch;height:38px;transform:translateX(-50%);border-radius:12px;
        background:#6B7280;box-shadow:0 3px 10px rgba(55,65,81,.35),0 0 0 2px #fff;user-select:none;font:800 20px/38px -apple-system,"Pretendard","Malgun Gothic",sans-serif}
      .g.busy{background:#94A3B8;box-shadow:0 0 0 2px #fff}
      .g button,.g span{border:0;background:transparent;color:#fff;font:inherit;padding:0;margin:0;cursor:pointer}
      .n{min-width:40px;padding:0 8px!important;text-align:center}
      .n:hover{background:rgba(255,255,255,.16)}
      .ar{width:26px;font-size:15px!important;opacity:.85;background:rgba(0,0,0,.12)!important}
      .ar:first-child{border-radius:12px 0 0 12px!important}.ar:last-child{border-radius:0 12px 12px 0!important}
      .g .wt{position:absolute;font-style:normal;left:50%;top:-27px;transform:translateX(-50%);pointer-events:none;font:900 20px/1 -apple-system,"Pretendard","Malgun Gothic",sans-serif;color:#E11D2E;white-space:nowrap;letter-spacing:-.2px;text-shadow:0 0 2px #fff,0 0 3px #fff,0 0 4px #fff}
      .g .wt b{font-weight:900;margin-left:5px}
      .g .ab{position:absolute;font-style:normal;left:50%;top:-52px;transform:translateX(-50%);pointer-events:none;font:900 15px/1 -apple-system,"Pretendard","Malgun Gothic",sans-serif;color:#fff;background:#E11D2E;border-radius:7px;padding:4px 8px;white-space:nowrap;box-shadow:0 2px 6px rgba(225,29,46,.35),0 0 0 2px #fff}
      .ar:hover{opacity:1;background:rgba(0,0,0,.25)!important}
      .ar:disabled{opacity:.25;cursor:default;background:rgba(0,0,0,.12)!important}
      .g.busy button{cursor:wait}
      .ed{min-width:48px;padding:0 8px!important;text-align:center;background:#fff!important;color:#374151!important;cursor:text!important;outline:none;caret-color:#374151}
      .g.on{box-shadow:0 0 0 3px #6B7280,0 6px 16px rgba(15,23,42,.25);background:#fff}
      .g.on .ar{color:#4B5563;background:#F3F4F6!important}
      .ed::selection{background:#E5E7EB;color:#111827}
    </style>` + hs.map((h, i) => {
      const o = ordOf[i]; if (o < 0) return '';
      const first = o === 0, last = o === visIdx.length - 1, dis = numBusy ? 'disabled' : '';
      return `<div class="g${numBusy ? ' busy' : ''}${i === numEdit ? ' on' : ''}" data-i="${i}">`
        + `<button class="ar" data-mv="${i}:-1" ${first || numBusy ? 'disabled' : ''} title="왼쪽으로 한 칸">◀</button>`
        + (i === numEdit
          ? `<span class="ed" data-k="${i}" contenteditable="true" spellcheck="false" title="옮길 번호를 쓰고 Enter (Esc 취소)">${o + 1}</span>`
          : `<button class="n" data-k="${i}" ${dis} title="눌러서 번호를 바꾸면 그 자리로 옮깁니다">${o + 1}</button>`)
        + `<button class="ar" data-mv="${i}:1" ${last || numBusy ? 'disabled' : ''} title="오른쪽으로 한 칸">▶</button>`
        + (ab[i] ? `<i class="ab"${consult ? ' style="opacity:.28"' : ''}>${ab[i].replace(/</g, '&lt;')}</i>` : '')
        + (wk[i] ? `<i class="wt"${consult || wk[i][0] === '✔' ? ` style="${consult ? 'opacity:.28;' : ''}${wk[i][0] === '✔' ? 'color:#2563EB' : ''}"` : ''}>${wk[i].replace(/</g, '&lt;')}</i>` : '') + '</div>';
    }).join('');
    placeNums();
    numRoot.querySelectorAll('[data-mv]').forEach(b => b.addEventListener('click', ev => {
      ev.preventDefault(); ev.stopPropagation();
      if (numBusy) return;
      const [i, d] = b.dataset.mv.split(':').map(Number);
      const to = visIdx[ordOf[i] + d]; if (to == null) return;   // 바로 옆 '보이는' 보험 자리로
      moveByNumber(i, to);
    }));
    numRoot.querySelectorAll('button.n').forEach(b => b.addEventListener('click', ev => {
      ev.preventDefault(); ev.stopPropagation();
      if (numBusy) return;
      numEdit = Number(b.dataset.k); numRoot.__sig = ''; drawNums();
      const ed = numRoot.querySelector('.ed');
      if (ed) { ed.focus(); try { const rg = document.createRange(); rg.selectNodeContents(ed); const sel = numRoot.getSelection ? numRoot.getSelection() : window.getSelection(); sel.removeAllRanges(); sel.addRange(rg); } catch (e) {} }
    }));
    const inp = numRoot.querySelector('.ed');
    if (inp) {
      const n = visIdx.length;
      inp.addEventListener('input', () => { const v = inp.textContent.replace(/\D/g, '').slice(0, 2); if (v !== inp.textContent) { inp.textContent = v; } });
      const done = go => {
        const from = Number(inp.dataset.k);
        const to = visIdx[Math.max(1, Math.min(n, parseInt(inp.textContent, 10) || ordOf[from] + 1)) - 1];   // 보이는 번호 → 실제 자리
        numEdit = -1; numRoot.__sig = ''; drawNums();
        if (go && to !== from) moveByNumber(from, to);
      };
      inp.addEventListener('keydown', ev => {
        ev.stopPropagation();
        if (ev.key === 'Enter') { ev.preventDefault(); done(true); }
        else if (ev.key === 'Escape') done(false);
        else if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {   // ↑↓ 로 숫자 올리고 내리기
          ev.preventDefault();
          const v = Math.max(1, Math.min(n, (parseInt(inp.textContent, 10) || 1) + (ev.key === 'ArrowUp' ? 1 : -1)));
          inp.textContent = String(v);
          try { const rg = document.createRange(); rg.selectNodeContents(inp); const sel = numRoot.getSelection ? numRoot.getSelection() : window.getSelection(); sel.removeAllRanges(); sel.addRange(rg); } catch (e) {}
        }
      });
      inp.addEventListener('blur', () => { if (numEdit >= 0) done(true); });
    }
  }
  // ⚠ 경고가 있는 보험만 왼쪽으로 모으기 (신입용 한 번 누르기) — 경고 보험끼리·나머지끼리 원래 순서는 그대로
  // 지금 화면에 실제로 보이는 보험인가 — 우리가 숨긴 것(빼기·만 보기)과 CRM 필터·페이지가 접어 둔 것(폭 0) 제외
  function shownCell(h) { return !!h && h.isConnected && !h.hasAttribute(HIDE) && h.getBoundingClientRect().width >= 4; }
  function visibleWarnKeys() {
    let ord = []; try { ord = currentOrder(); } catch (e) {}
    const hs = headerCells(); const out = new Set();
    hs.forEach((h, i) => { if (ord[i] && warnKeys.has(ord[i]) && shownCell(h)) out.add(ord[i]); });
    return out;
  }
  // 경고 보험을 모을 쪽 — 'L' 왼쪽(기본) / 'R' 오른쪽
  let warnSide = 'L';
  // ↹ 기본 정렬 — 다른 피보험자 보험(피보험자 이름순) → 본인 보험: 완납 → 실비 → 나머지 (각 묶음 안은 지금 순서)
  function prodFacts() {
    const scan = mainScan(), { parsed, keys } = scan, diff = diffKeysIn(scan), f = {};
    keys.forEach(k => { f[k] = { other: diff.has(k), who: '', paid: false, sil: false }; });
    for (const pt of parsed) pt.rows.forEach(({ p }) => {
      const lab = nsp(p.label);
      p.prod.forEach((c, i) => {
        const k = keys[i], o = k && f[k]; if (!o) return;
        const t = nsp(ctext(c)), t1 = nsp(String(ctext(c)).trim().split(/\n/)[0]);   // 첫 줄만 (차량번호 등 아래 줄 제외)
        if (lab === '계약자/피보험자') { const m = t1.match(/^([^/]*)\/(.*)$/); if (m) { const ins = m[2].split(/[,，·]/).map(x => x.trim()); o.who = ins.some(x => x === '본인' || x === m[1]) ? m[1] : m[2]; } }
        else if (lab === '피보험자') o.who = t;
        else if (/^(납입여부|계약상태|납입상태)$/.test(lab) && /완납|납입완료|납입종료/.test(t)) o.paid = true;
        else if (lab === '보험명') { if (/실손|실비/.test(t) || /실손의료|실비/.test(covText.get(ctext(c).trim()) || '')) o.sil = true; }
      });
    });
    return f;
  }
  function baseOrder(list, facts) {
    const f = facts || prodFacts(), at = k => list.indexOf(k);
    const oth = list.filter(k => f[k] && f[k].other).sort((a, b) => (f[a].who || '').localeCompare(f[b].who || '', 'ko') || at(a) - at(b));
    const self = list.filter(k => !(f[k] && f[k].other));
    const g = k => f[k] && f[k].paid ? 0 : f[k] && f[k].sil ? 1 : 2;
    return oth.concat(self.map(k => [k, g(k), at(k)]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(x => x[0]));
  }
  async function runOrder(target, okMsg) {
    const cur = currentOrder();
    if (target.join(',') === cur.join(',')) return 'same';
    numBusy = true; replaying = true; numRoot && (numRoot.__sig = ''); drawNums();
    let ok = false;
    try {
      ok = await fastOrder(target);
      if (!ok) { for (let i = 0; i < target.length; i++) await moveKeyTo(target[i], i); ok = currentOrder().join(',') === target.join(','); }
    } finally { replaying = false; numBusy = false; }
    const now = currentOrder(); lastOrderSig = now.join(',');
    if (ok) { snapshot(); data.order = now; await saveCustomer(); if (okMsg) toast(okMsg); }
    else toast('⚠ 순서를 다 맞추지 못했습니다 — 다시 한 번 눌러 주세요');
    numRoot && (numRoot.__sig = ''); drawNums(); renderBar();
    return ok;
  }
  async function baseSort(why) {
    const cur = currentOrder();
    if (!cur.length) { toast('⚠ 표가 아직 다 그려지지 않았습니다 — 잠시 뒤 다시 눌러 주세요'); return; }
    const r = await runOrder(baseOrder(cur), `↹ ${why || '정렬'} — 다른 피보험자(이름순) → 완납 → 실비 → 나머지 (Ctrl+Z 로 되돌리기)`);
    if (r === 'same') toast(`↹ 이미 ${why || '정렬'} 순서입니다`);
  }
  async function warnLeft(sideOverride) {
    const side = sideOverride || warnSide;
    const cur = currentOrder();
    if (!cur.length) { toast('⚠ 표가 아직 다 그려지지 않았습니다 — 잠시 뒤 다시 눌러 주세요'); return; }
    const vw = visibleWarnKeys();
    const hsV = headerCells(); cur.forEach((k, i) => { if (orderKeys.has(k) && shownCell(hsV[i])) vw.add(k); });   // 년납·년납 특약 보험도 함께 모음
    // 과납입(25년↑) → 년납 → 년납 특약 → 그 밖의 경고 — 같은 묶음 안에서는 지금 순서 유지
    const w = cur.filter(k => vw.has(k)).map((k, i) => [k, orderKeys.get(k) || 9, i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(x => x[0]);
    if (!w.length) { const r = await runOrder(baseOrder(cur), '⚠ 경고 보험은 없습니다 — 다른 피보험자 → 완납 → 실비 순으로 정렬했습니다'); if (r === 'same') toast('이 고객은 경고가 붙은 보험이 없습니다'); return; }
    // 1차 상담(오른쪽): 맨 오른쪽 경고 묶음, 그 바로 왼쪽에 '확인'(치아보험) 묶음
    const ck = side === 'R' ? cur.filter((k, i) => !vw.has(k) && chkKeys.has(k) && shownCell(hsV[i])) : [];
    const rest = cur.filter(k => !vw.has(k) && !ck.includes(k));
    const target = side === 'R' ? baseOrder(rest).concat(ck, w) : w.concat(baseOrder(rest));   // 1차 상담: 왼쪽부터 기본 순서 → 확인 → 경고(맨 오른쪽)   // TA: 경고 다음은 다른 피보험자 → 완납 → 실비 → 나머지
    const sideT = side === 'R' ? '오른쪽' : '왼쪽';
    if (target.join(',') === cur.join(',')) { toast(`⚠ 경고 보험 ${w.length}개가 이미 ${sideT}에 모여 있습니다`); return; }
    numBusy = true; replaying = true; numRoot && (numRoot.__sig = ''); drawNums();
    let ok = false;
    try {
      ok = await fastOrder(target);
      if (!ok) { for (let i = 0; i < target.length; i++) await moveKeyTo(target[i], i); ok = currentOrder().join(',') === target.join(','); }
    } finally { replaying = false; numBusy = false; }
    const now = currentOrder(); lastOrderSig = now.join(',');
    if (ok) { snapshot(); data.order = now; await saveCustomer(); toast(`⚠ 경고 보험 ${w.length}개를 ${sideT}으로 모았습니다 (Ctrl+Z 로 되돌리기)`); }
    else toast('⚠ 순서를 다 맞추지 못했습니다 — 다시 한 번 눌러 주세요');
    numRoot && (numRoot.__sig = ''); drawNums(); renderBar();
  }
  async function moveByNumber(from, to) {
    const cur = currentOrder();
    if (!cur.length) { toast('⚠ 표가 아직 다 그려지지 않았거나 보험을 구분할 수 없어 옮기지 못했습니다 — 잠시 뒤 다시 해 주세요'); return; }
    const target = cur.slice(); const [k] = target.splice(from, 1); target.splice(to, 0, k);
    numBusy = true; replaying = true; numRoot && (numRoot.__sig = ''); drawNums();
    let ok = false;
    try {
      ok = await fastOrder(target);
      if (!ok) { await moveKeyTo(k, to); ok = currentOrder().indexOf(k) === to; }
    } finally { replaying = false; numBusy = false; }
    const now = currentOrder();
    lastOrderSig = now.join(',');
    if (ok) {
      snapshot();
      data.order = now;
      await saveCustomer();
      const vo = i => headerCells().slice(0, i + 1).filter(shownCell).length;   // 보이는 번호
      toast(`🔢 ${vo(from)}번 보험을 ${vo(to)}번 자리로 옮기고 기억했습니다`);
      renderBar();
    } else toast('⚠ 이 자리로 옮기지 못했습니다 — CRM에서 직접 끌어 옮겨 주세요');
    numRoot && (numRoot.__sig = ''); drawNums();
  }
  // 경고 버튼 숫자 = 지금 보이는 경고 상품 수 (CRM 필터·페이지를 바꿔도 따라감)
  function syncWarnCount() { let n = 0; try { n = visibleWarnKeys().size; } catch (e) {} if (n !== warnShownN || lastWarnN < 0) { warnShownN = n; lastWarnN = n; renderBar(); } }
  // ⚡ 가볍게: 예전엔 0.3초·0.5초마다 표 전체를 다시 읽어(탭을 안 볼 때도) CPU 를 계속 씀
  //   → 화면이 바뀌었을 때(DOM 변화·스크롤·크기)만, 최소 0.4초 간격으로. 탭이 안 보이면 쉼. 놓친 것 대비 2초마다 한 번.
  let _dnLast = 0, _dnTimer = null;
  function schedNums() {
    if (document.hidden || _dnTimer) return;
    const wait = Math.max(0, 400 - (Date.now() - _dnLast));
    _dnTimer = setTimeout(() => { _dnTimer = null; _dnLast = Date.now(); try { drawNums(); } catch (e) {} try { syncWarnCount(); } catch (e) {} }, wait);
  }
  try { new MutationObserver(schedNums).observe(document.documentElement, { childList: true, subtree: true, characterData: true }); } catch (e) {}
  setInterval(() => { if (!document.hidden) schedNums(); }, 2000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) schedNums(); });
  let _dnRaf = 0;   // 스크롤 중엔 번호가 표를 따라가도록 화면 그릴 때마다 한 번
  window.addEventListener('scroll', () => { if (_dnRaf) return; _dnRaf = requestAnimationFrame(() => { _dnRaf = 0; try { drawNums(); } catch (e) {} }); }, true);
  window.addEventListener('resize', schedNums);

  let moreOpen = false, lastWarnN = -1, warnShownN = 0, taOpen = false;   // taOpen: 'TA' 를 눌러 경고 상품 버튼을 펼쳤는가
  // 🧭 CRM 맨 위 메뉴(홈·고객·네비·문의·노하우) 오른쪽에 버튼 줄을 붙임 — 메뉴를 못 찾으면 예전처럼 오른쪽 위에 떠 있음
  function navDock() {
    try {
      const nav = document.querySelector('nav');
      if (!nav || getComputedStyle(nav).position !== 'fixed') return null;
      const sp = Array.prototype.find.call(nav.querySelectorAll('span,a'), e => !e.childElementCount && e.textContent.trim() === '노하우');
      const li = sp && (sp.closest('li') || sp);
      if (!li) return null;
      const n = nav.getBoundingClientRect(), r = li.getBoundingClientRect();
      if (!r.width || n.height < 30 || n.top < -5 || n.top > 80) return null;
      return { left: Math.round(r.right + 14), top: Math.round(n.top + (n.height - 30) / 2) };
    } catch (e) { return null; }
  }
  let dockSig = '';
  // 🧭 메뉴에 붙었을 때 번호 순서·다른 피보험자 줄은 CRM 맨 위 '홈' 메뉴 바로 왼쪽에
  function placeQk(docked) {
    const q = barRoot && barRoot.querySelector('.qk'); if (!q) return;
    let home = null;
    if (docked) home = Array.prototype.find.call(document.querySelectorAll('nav a, header a'), a => a.textContent.trim() === '홈' && a.getBoundingClientRect().width > 0);
    if (!home) { q.classList.remove('nav'); q.style.left = q.style.top = ''; return; }
    q.classList.add('nav');
    const r = home.getBoundingClientRect();
    q.style.left = Math.max(8, Math.round(r.left - q.offsetWidth - 14)) + 'px';
    q.style.top = Math.round(r.top + r.height / 2 - q.offsetHeight / 2) + 'px';
  }
  function placeBar() {
    if (!barRoot) return;
    const w = barRoot.querySelector('.w'); if (!w) return;
    const d = navDock(), sig = d ? d.left + ',' + d.top : '';
    placeQk(!!d);
    if (sig === dockSig && w.classList.contains('dock') === !!d) return;
    dockSig = sig;
    w.classList.toggle('dock', !!d);
    w.style.left = d ? d.left + 'px' : ''; w.style.top = d ? d.top + 'px' : '';
  }
  setInterval(() => { if (!document.hidden && barRoot && alive()) placeBar(); }, 1000);
  window.addEventListener('resize', () => { dockSig = '#'; placeBar(); });
  function renderBar() {
    if (!onCover()) { if (barHost) barHost.remove(); barHost = null; return; }
    ensureBar();
    const ordered = Array.isArray(data.order) && data.order.length;
    const fabLabel = !enabled ? '표시 꺼짐' : mode === 'hl' ? '형광펜 사용 중' : mode === 'edit' ? '글자 수정 중' : mode === 'badge' ? '뱃지 붙이는 중' : mode === 'strike' ? '사선 긋는 중' : mode === 'circle' ? '원 그리는 중' : mode === 'erase' ? '지우는 중' : '표시 도구';
    const fabIcon = !enabled ? '⏻' : mode === 'edit' ? '✏️' : mode === 'badge' ? '🏷' : mode === 'strike' ? '⟋' : mode === 'circle' ? '◯' : mode === 'erase' ? '🧽' : '🖍';
    barRoot.innerHTML = `<style>
      :host{all:initial}
      *{box-sizing:border-box}
      .w{position:fixed;right:18px;top:118px;z-index:2147483645;font:13px/1.45 "Pretendard",-apple-system,BlinkMacSystemFont,"Segoe UI","Malgun Gothic",sans-serif;color:#1F2330;display:flex;flex-direction:column;align-items:flex-end;gap:8px;-webkit-font-smoothing:antialiased}
      button{font:inherit;cursor:pointer}
      .fab{display:flex;align-items:center;gap:8px;border:0;border-radius:99px;padding:8px 16px 8px 10px;font-weight:700;font-size:13.5px;
        background:rgba(255,255,255,.92);backdrop-filter:blur(10px);color:#3730A3;box-shadow:0 1px 2px rgba(17,24,39,.06),0 8px 24px rgba(17,24,39,.14),inset 0 0 0 1px rgba(79,70,229,.18);transition:transform .15s,box-shadow .15s}
      .fab:hover{transform:translateY(-1px);box-shadow:0 2px 4px rgba(17,24,39,.08),0 12px 28px rgba(17,24,39,.18),inset 0 0 0 1px rgba(79,70,229,.3)}
      .fab i{font-style:normal;display:grid;place-items:center;width:26px;height:26px;border-radius:50%;background:linear-gradient(135deg,#6366F1,#8B5CF6);color:#fff;font-size:13px;box-shadow:0 3px 8px rgba(99,102,241,.4)}
      .fab.on{background:linear-gradient(135deg,#6366F1,#7C3AED);color:#fff;box-shadow:0 8px 22px rgba(99,102,241,.45)}
      .fab.on i{background:rgba(255,255,255,.22);box-shadow:none}
      .fab.off{color:#9CA3AF}.fab.off i{background:#E5E7EB;color:#6B7280;box-shadow:none}
      .p{width:290px;max-height:calc(100vh - 186px);overflow:auto;background:rgba(255,255,255,.96);backdrop-filter:blur(14px);border-radius:18px;
        box-shadow:0 1px 2px rgba(17,24,39,.05),0 18px 48px rgba(17,24,39,.2),inset 0 0 0 1px rgba(17,24,39,.06);padding:14px;display:flex;flex-direction:column;gap:12px;animation:pin .16s ease}
      @keyframes pin{from{opacity:0;transform:translateY(-6px) scale(.98)}to{opacity:1;transform:none}}
      .p::-webkit-scrollbar{width:8px}.p::-webkit-scrollbar-thumb{background:#E2E4EC;border-radius:8px}
      .sec{display:flex;flex-direction:column;gap:7px}
      .lab{font-size:11.5px;font-weight:700;color:#8A90A2;letter-spacing:.2px;display:flex;align-items:center;gap:6px}
      .lab b{color:#059669;font-weight:700;background:#ECFDF5;border-radius:99px;padding:0 7px}
      .seg{display:flex;background:#F1F2F7;border-radius:12px;padding:3px;gap:2px}
      .seg button{flex:1;border:0;background:transparent;border-radius:9px;padding:7px 6px;font-weight:600;color:#4B5163;font-size:12.5px;transition:background .12s,color .12s}
      .seg button:hover{color:#1F2330}
      .seg button.sel{background:#fff;color:#4F46E5;font-weight:800;box-shadow:0 1px 2px rgba(17,24,39,.08),0 2px 8px rgba(17,24,39,.06)}
      .r{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
      .chip{border:0;border-radius:10px;padding:7px 11px;font-size:12.5px;font-weight:600;color:#374151;background:#F4F5F9;box-shadow:inset 0 0 0 1px #E6E8EF;transition:background .12s,color .12s,box-shadow .12s}
      .chip:hover{background:#EEF0FF;color:#4F46E5;box-shadow:inset 0 0 0 1px #D9DCFF}
      .chip.sel{background:#EEF0FF;color:#4338CA;font-weight:800;box-shadow:inset 0 0 0 1.5px #818CF8}
      .chip:disabled{opacity:.45;cursor:default;background:#F4F5F9;color:#9CA3AF;box-shadow:inset 0 0 0 1px #E6E8EF}
      .tg{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;border:0;background:#F7F8FB;border-radius:12px;padding:9px 12px;font-size:13px;font-weight:600;color:#1F2330;box-shadow:inset 0 0 0 1px #ECEEF3;text-align:left}
      .tg:hover{background:#F1F2F7}
      .tg s{text-decoration:none;flex:none;width:36px;height:21px;border-radius:99px;background:#D1D5DB;position:relative;transition:background .15s}
      .tg s::after{content:"";position:absolute;top:2.5px;left:2.5px;width:16px;height:16px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.2);transition:left .15s}
      .tg.sel s{background:linear-gradient(135deg,#6366F1,#8B5CF6)}.tg.sel s::after{left:17.5px}
      .tg small{display:block;font-size:11px;color:#8A90A2;font-weight:500;margin-top:1px}
      .sw{width:28px;height:28px;border-radius:50%;padding:0;border:0;box-shadow:inset 0 0 0 1px rgba(0,0,0,.08);transition:transform .12s,box-shadow .12s}
      .sw:hover{transform:scale(1.08)}
      .sw.sel{box-shadow:0 0 0 2px #fff,0 0 0 4px #6366F1}
      .hint{font-size:12px;color:#4B5163;line-height:1.6;background:linear-gradient(180deg,#F7F7FF,#F3F4FB);border-radius:12px;padding:9px 11px;box-shadow:inset 0 0 0 1px #E8E9F7}
      .hr{height:1px;background:#EEF0F4;margin:0 -2px}
      .bdl{position:absolute;right:calc(100% + 12px);top:0;width:262px;background:rgba(255,255,255,.97);backdrop-filter:blur(14px);border-radius:16px;padding:11px 12px 12px;display:flex;flex-direction:column;gap:9px;
        box-shadow:0 1px 2px rgba(17,24,39,.05),0 16px 40px rgba(17,24,39,.2),inset 0 0 0 1px rgba(17,24,39,.06);animation:pin .16s ease}
      .gl{font-size:11.5px;font-weight:700;color:#6B7280;margin:2px 0 -3px}
      .bdh{display:flex;align-items:center;justify-content:space-between;font-size:13px;color:#1F2330}
      .bdh .x{border:0;background:transparent;color:#9CA3AF;font-size:13px;width:24px;height:24px;border-radius:8px}
      .bdh .x:hover{background:#F1F2F7;color:#4B5163}
      /* 🧭 CRM 맨 위 메뉴(문의·노하우)와 같은 모양 — 글자 메뉴, 14px·500, 회색 글자, 마우스 올리면 옅은 회색 바탕 */
      .w.dock{right:auto;align-items:flex-start;gap:6px;font-family:"Toss Product Sans",Tossface,-apple-system,BlinkMacSystemFont,"Pretendard","Malgun Gothic",sans-serif}
      .dock .top{gap:2px;height:30px;padding-left:12px;position:relative}
      .dock .top::before{content:"";position:absolute;left:0;top:7px;width:1px;height:16px;background:rgba(25,33,61,.12)}
      .dock .top>button,.dock .offl{all:unset;box-sizing:border-box;display:flex;align-items:center;gap:5px;height:30px;padding:6px 10px;border-radius:8px;
        font:500 14px/20px "Toss Product Sans",Tossface,-apple-system,BlinkMacSystemFont,"Pretendard","Malgun Gothic",sans-serif;color:rgba(28,31,39,.77);cursor:pointer;white-space:nowrap;transition:background .12s,color .12s}
      .dock .top>button:hover{background:rgba(2,32,71,.05);color:rgb(30,31,33)}
      .dock .top>button.sel,.dock .top>button.on{color:rgb(30,31,33);background:rgba(2,32,71,.05);font-weight:600}
      .dock .top>button:disabled{opacity:.45;cursor:default}
      .dock .ta{font-weight:700;letter-spacing:.3px}
      .dock .wb b{color:#F04452;font-weight:700}
      .dock .ws{font-size:15px}
      .dock .fab i{all:unset;font-size:14px;line-height:1}
      .dock .offl{cursor:default;color:rgba(28,31,39,.5)}
      .dock .pwr{gap:7px!important;flex-direction:row!important;padding:6px 8px!important}
      .dock .pwr .kn{position:relative;width:30px;height:18px;border-radius:99px;background:#D1D6DB;box-shadow:none;transition:background .15s}
      .dock .pwr .kn::after{content:"";position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.2);transition:transform .15s}
      .dock .pwr.on .kn{background:#3182F6}
      .dock .pwr.on .kn::after{transform:translateX(12px)}
      .dock .pwr b{font-weight:500;font-size:13px}
      .dock .top>button.pwr.on{background:transparent;font-weight:500}
      .dock .top>button.pwr:hover{background:rgba(2,32,71,.05)}
      /* 메뉴에 붙었을 때: 버튼 줄 → 도구 줄 → [뱃지 창 | 설정 창] 가로로 */
      .w.dock{display:grid;grid-template-columns:auto auto;justify-items:start;align-items:start;column-gap:10px;row-gap:8px}
      .dock .top{grid-row:1;grid-column:1/-1}
      .dock .strip{grid-row:2;grid-column:1/-1}
      .dock .strip,.dock .bdl{position:static;animation:none}
      .dock .bdl{grid-row:3;grid-column:1;width:290px}
      .dock .p{grid-row:3;grid-column:1;max-height:calc(100vh - 150px)}
      .dock .bdl ~ .p{grid-column:2}
      /* 🏷 뱃지 창 — 가로 한 줄 (2026-12-09): 제목 · 판정 뱃지 · 실비 세대 · 직접 쓰기 */
      .bdl{flex-direction:row;align-items:center;flex-wrap:nowrap;width:auto;max-width:calc(100vw - 40px);overflow-x:auto;padding:7px 10px;gap:8px;border-radius:14px}
      .bdl .bdh{flex:0 0 auto;gap:2px;white-space:nowrap}
      .bdl .bds{flex-wrap:nowrap;flex:0 0 auto}
      .bdl .bdg{white-space:nowrap}
      .bdl .gl{margin:0 0 0 4px;padding-left:10px;border-left:1px solid #E6E8EF;white-space:nowrap;flex:0 0 auto}
      .bdl .bt{width:170px;flex:0 0 170px;padding:6px 10px}
      .bdl .tip{display:none}
      .dock .bdl{grid-column:1/-1;width:auto}
      .dock .bdl ~ .p{grid-row:4;grid-column:1}
      .pwr{display:flex;align-items:center;gap:6px;border:0;height:34px;padding:0 11px 0 5px;border-radius:999px;background:#E5E7EB;color:#6B7280;font-size:12px;letter-spacing:.3px;box-shadow:0 2px 8px rgba(17,24,39,.12);cursor:pointer;transition:background .15s}
      .pwr .kn{width:24px;height:24px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(17,24,39,.3);transition:transform .15s}
      .pwr.on{background:#10B981;color:#fff;flex-direction:row-reverse;padding:0 5px 0 11px}
      .offl{align-self:center;font-size:12.5px;font-weight:700;color:#6B7280;background:rgba(255,255,255,.92);padding:7px 11px;border-radius:999px;box-shadow:0 2px 8px rgba(17,24,39,.1)}
      .strip{position:absolute;right:0;bottom:calc(100% + 8px);animation:pin .16s ease;display:flex;flex-direction:column;align-items:flex-end;gap:6px}
      .dock .strip{align-items:flex-start}
      .tools{display:flex;gap:4px;padding:5px;background:rgba(255,255,255,.96);backdrop-filter:blur(14px);border-radius:16px;box-shadow:0 1px 2px rgba(17,24,39,.05),0 12px 32px rgba(17,24,39,.18),inset 0 0 0 1px rgba(17,24,39,.06)}
      .top{display:flex;gap:8px;align-items:center}
      /* ↔ 뱃지 붙이는 중 오른쪽 — 번호 순서·다른 피보험자·정렬·되돌리기를 가로로 */
      .qk{display:flex;align-items:center;gap:6px;height:38px;padding:0 8px;border-radius:99px;background:rgba(255,255,255,.96);box-shadow:0 1px 2px rgba(17,24,39,.06),0 8px 22px rgba(17,24,39,.14),inset 0 0 0 1px rgba(17,24,39,.06);white-space:nowrap;font-size:12.5px;color:#374151}
      .qk .qs{width:1px;height:18px;background:rgba(25,33,61,.12);margin:0 2px}
      .qk .ql{font-weight:600;color:#4B5563}
      .qk .qc,.qk .qt{all:unset;box-sizing:border-box;display:flex;align-items:center;gap:6px;height:28px;padding:0 9px;border-radius:8px;cursor:pointer;font-weight:600;color:#374151}
      .qk .qc:hover,.qk .qt:hover{background:rgba(2,32,71,.06)}
      .qk .qc.sel{background:rgba(2,32,71,.07)}
      .qk .qc:disabled{opacity:.35;cursor:default}
      .qk .qt s{position:relative;width:28px;height:16px;border-radius:99px;background:#D1D6DB;text-decoration:none;transition:background .15s}
      .qk .qt s::after{content:"";position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.2);transition:transform .15s}
      .qk .qt.sel s{background:#3182F6}
      .qk .qt.sel s::after{transform:translateX(12px)}
      .dock .qk{height:34px;padding:0 8px;font:500 13.5px/20px "Toss Product Sans",Tossface,-apple-system,BlinkMacSystemFont,"Pretendard","Malgun Gothic",sans-serif;color:rgba(28,31,39,.77)}
      .dock .qk.nav,.qk.nav{position:fixed;z-index:2147483645;height:30px;padding:0 4px;background:transparent;box-shadow:none}
      .ta{border:0;height:38px;min-width:52px;padding:0 16px;border-radius:99px;font-weight:900;font-size:14px;letter-spacing:.5px;color:#fff;background:linear-gradient(135deg,#F43F5E,#E11D2E);cursor:pointer;box-shadow:0 8px 22px rgba(225,29,46,.4)}
      .ta:hover{filter:brightness(1.06)}
      .an{border:0;height:38px;padding:0 14px;border-radius:99px;font-weight:800;font-size:13px;color:#1F2937;background:#fff;cursor:pointer;white-space:nowrap;box-shadow:0 1px 2px rgba(17,24,39,.06),0 8px 22px rgba(17,24,39,.14),inset 0 0 0 1.5px #D1D5DB;margin-left:-4px}
      .an:hover,.an.sel{background:#1F2937;color:#fff;box-shadow:0 8px 22px rgba(17,24,39,.3)}
      .wside{border:0;height:38px;padding:0 12px;border-radius:99px;font-weight:800;font-size:12.5px;color:#E11D2E;background:#fff;cursor:pointer;white-space:nowrap;box-shadow:0 1px 2px rgba(17,24,39,.06),0 8px 22px rgba(225,29,46,.18),inset 0 0 0 1.5px #FCA5A5;margin-left:-4px}
      .wside:hover{background:#FEF2F2}
      .ws{border:0;width:38px;height:38px;border-radius:50%;font-size:17px;background:rgba(255,255,255,.95);color:#4B5163;cursor:pointer;box-shadow:0 1px 2px rgba(17,24,39,.06),0 8px 24px rgba(17,24,39,.14),inset 0 0 0 1px rgba(17,24,39,.08);margin-left:-4px}
      .ws:hover{color:#4F46E5}
      .wb{border:0;border-radius:99px;padding:9px 16px;font-weight:800;font-size:13.5px;color:#fff;background:linear-gradient(135deg,#F43F5E,#E11D2E);box-shadow:0 8px 22px rgba(225,29,46,.4);transition:transform .15s}
      .wb:hover{transform:translateY(-1px)}
      .wb b{display:inline-block;min-width:34px;text-align:center;background:#fff;color:#E11D2E;border-radius:99px;padding:1px 8px;margin-left:4px;font-size:14px;font-weight:900}
      .wb:disabled b{background:#F1F2F5;color:#9CA3AF}
      .wb:disabled{background:rgba(255,255,255,.92);color:#9CA3AF;box-shadow:0 1px 2px rgba(17,24,39,.06),0 8px 24px rgba(17,24,39,.12),inset 0 0 0 1px #E6E8EF;cursor:default;transform:none}
      .wl{width:100%;border:0;border-radius:12px;padding:10px 12px;font-weight:800;font-size:13px;color:#fff;background:linear-gradient(135deg,#F43F5E,#E11D2E);box-shadow:0 6px 16px rgba(225,29,46,.3);text-align:left}
      .wl b{float:right;background:rgba(255,255,255,.25);border-radius:99px;padding:0 8px;font-size:12px}
      .wl:hover{filter:brightness(1.05)}
      .wl:disabled{background:#F4F5F9;color:#9CA3AF;box-shadow:inset 0 0 0 1px #E6E8EF;cursor:default}
      .bds{gap:6px}
      .bdg{border:0;border-radius:9px;padding:6px 11px;font-weight:800;font-size:12.5px;transition:transform .1s}
      .bdg:hover{transform:translateY(-1px)}
      .bdg.sel{outline:2px solid #6366F1;outline-offset:2px}
      .bt{width:100%;border:0;border-radius:10px;padding:8px 11px;font:inherit;font-size:12.5px;background:#F4F5F9;box-shadow:inset 0 0 0 1px #E6E8EF;outline:none}
      .bt:focus{box-shadow:inset 0 0 0 1.5px #818CF8;background:#fff}
      .tools button em{position:absolute;top:3px;left:5px;font:800 9.5px/1 -apple-system,"Pretendard",sans-serif;font-style:normal;color:#9CA3AF}
      .tools button.sel em{color:rgba(255,255,255,.8)}
      .hk{display:grid;grid-template-columns:repeat(2,1fr);gap:5px}
      .hk label{display:flex;align-items:center;justify-content:space-between;gap:6px;white-space:nowrap;font-size:12px;color:#4B5163;background:#F7F8FB;border-radius:9px;padding:4px 6px}
      .hk select{border:1px solid #E5E7EB;border-radius:6px;font-size:11.5px;padding:1px 2px;background:#fff}
      .tools button{position:relative;border:0;border-radius:12px;padding:7px 6px 6px;min-width:52px;white-space:nowrap;background:#F4F5F9;color:#4B5163;font-weight:700;font-size:12.5px;display:flex;flex-direction:column;align-items:center;gap:4px;box-shadow:inset 0 0 0 1px #E6E8EF;transition:background .12s,color .12s,box-shadow .12s}
      .tools button i{font-style:normal;font-size:18px;line-height:1}
      .tools button:hover{background:#EEF0FF;color:#4F46E5}
      .tools button.sel{background:linear-gradient(135deg,#6366F1,#8B5CF6);color:#fff;box-shadow:0 6px 16px rgba(99,102,241,.35)}
      .tip{font-size:12px;color:#6B7280;text-align:center;line-height:1.5}
      .tip b{color:#4F46E5}
      .row2{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:13px;font-weight:600;padding:2px 2px}
      .seg.sm button{padding:5px 8px;font-size:12px;flex:none}
      .sw.er{background:#fff;font-size:14px;display:grid;place-items:center;box-shadow:inset 0 0 0 1px #E6E8EF}
      .ur{justify-content:flex-start}.ur .more{margin-left:auto}
      .more{border:0;background:transparent;color:#8A90A2;font-size:12px;font-weight:700;padding:6px 4px}
      .more:hover,.more.sel{color:#4F46E5}
      .mo{display:flex;flex-direction:column;gap:9px;background:#FAFAFC;border-radius:12px;padding:10px;box-shadow:inset 0 0 0 1px #EEF0F4}
      .mo .tg{background:#fff}
      .dz .chip{color:#B42318;background:#FEF3F2;box-shadow:inset 0 0 0 1px #FDE1DE}.dz .chip:hover{background:#FEE4E2;color:#912018}
      .pw{border:0;width:100%;border-radius:12px;padding:9px;font-weight:700;font-size:12.5px;color:#6B7280;background:transparent;box-shadow:inset 0 0 0 1px #ECEEF3}
      .pw:hover{color:#B42318;background:#FEF3F2;box-shadow:inset 0 0 0 1px #FDE1DE}
      .pw.on{color:#fff;background:linear-gradient(135deg,#6366F1,#8B5CF6);box-shadow:0 6px 16px rgba(99,102,241,.35)}
      .t{font-size:12.5px;font-weight:600;background:rgba(31,35,48,.94);backdrop-filter:blur(8px);color:#fff;border-radius:12px;padding:8px 13px;opacity:0;transform:translateY(-4px);transition:opacity .25s,transform .25s;max-width:320px;box-shadow:0 10px 28px rgba(17,24,39,.3);pointer-events:none}
    </style>
      <div class="w">
        ${barOpen && enabled ? `<div class="strip">
          <div class="tools">
            <button data-a="mode-off" class="${!mode ? 'sel' : ''}">${hkOf('mode-off') ? `<em>${hkOf('mode-off')}</em>` : ''}<i>👀</i>보기</button>
            <button data-a="mode-hl" class="${mode === 'hl' ? 'sel' : ''}">${hkOf('mode-hl') ? `<em>${hkOf('mode-hl')}</em>` : ''}<i>🖍</i>형광펜</button>
            <button data-a="mode-edit" class="${mode === 'edit' ? 'sel' : ''}">${hkOf('mode-edit') ? `<em>${hkOf('mode-edit')}</em>` : ''}<i>✏️</i>글자</button>
            <button data-a="mode-badge" class="${mode === 'badge' ? 'sel' : ''}">${hkOf('mode-badge') ? `<em>${hkOf('mode-badge')}</em>` : ''}<i>🏷</i>뱃지</button>
            <button data-a="mode-strike" class="${mode === 'strike' ? 'sel' : ''}">${hkOf('mode-strike') ? `<em>${hkOf('mode-strike')}</em>` : ''}<i style="color:#EF4444;font-weight:900">⟋</i>사선</button>
            <button data-a="mode-circle" class="${mode === 'circle' ? 'sel' : ''}">${hkOf('mode-circle') ? `<em>${hkOf('mode-circle')}</em>` : ''}<i style="color:#EF4444;font-weight:900">◯</i>원</button>
            <button data-a="mode-erase" class="${mode === 'erase' ? 'sel' : ''}">${hkOf('mode-erase') ? `<em>${hkOf('mode-erase')}</em>` : ''}<i>🧽</i>지우기</button>
          </div>

        </div>` : ''}
        ${enabled ? `<span class="qk">
          <button class="qt ${numsOn ? 'sel' : ''}" data-a="nums" title="번호로 순서 바꾸기"><span>🔢 번호 순서</span><s></s></button>
          <span class="qs"></span>
          <span class="ql" title="계약자와 피보험자가 다른 보험 — 칸 오른쪽 클릭으로 분류 바꾸기">👥 다른 피보험자</span>
          <span class="seg sm"><button data-a="dv-all" class="${!hideDiff ? 'sel' : ''}">전부</button><button data-a="dv-hide" class="${hideDiff === 'hide' ? 'sel' : ''}">빼기</button><button data-a="dv-only" class="${hideDiff === 'only' ? 'sel' : ''}">만 보기</button></span>
          <span class="qs"></span>
          ${inConsult() ? `<button class="qt ${vdHideCm ? '' : 'sel'}" data-a="vdcm" title="매니저 의견 칸의 판정 뱃지 모두 보이기/숨기기"><span>🏷 의견 뱃지</span><s></s></button><span class="qs"></span>` : ''}
          <button class="qc" data-a="undo" ${undo.length ? '' : 'disabled'} title="되돌리기 (Ctrl+Z)">↶</button><button class="qc" data-a="redo" ${redo.length ? '' : 'disabled'} title="다시 (Ctrl+Shift+Z)">↷</button>
          <button class="qc ${moreOpen ? 'sel' : ''}" data-a="more">${moreOpen ? '접기 ▴' : '더보기 ▾'}</button></span>` : ''}
        ${enabled && mode === 'badge' && !bdlHide ? `<div class="bdl">
          <div class="bdh"><b>🏷 뱃지</b><button class="x" data-a="bdl-x" title="닫기">✕</button></div>
          <div class="r bds">${['s-keep', 's-warn', 's-check', 's-care', 'rec', 'note', 'end'].map(k => Object.assign({}, handLook(k), { k, t: badgeStyle(k).t })).map(b => `<button class="bdg ${curBadge === b.k && !GEN_LIST.includes(customBadge) ? 'sel' : ''}" data-a="bd-${b.k}" style="background:${b.bg};color:${b.fg};box-shadow:inset 0 0 0 1px ${b.bd}">${b.t}</button>`).join('')}</div>
          <div class="gl">🩺 실비 세대</div>
          <div class="r bds">${GEN_LIST.map((g, i) => { const b = badgeStyle('rec'); return `<button class="bdg ${customBadge === g ? 'sel' : ''}" data-a="bg-${i}" style="background:${b.bg};color:${b.fg};box-shadow:inset 0 0 0 1px ${b.bd}">${g.replace('🩺 ', '')}</button>`; }).join('')}</div>
          <input class="bt" maxlength="12" title="칸 누르면 붙이기 · 끌면 옮기기 / 뱃지 누르면 선택 → Del 삭제 · 두 번 누르면 수정" placeholder="직접 쓰기 (비우면 '${badgeStyle(curBadge).t}')" value="${customBadge.replace(/"/g, '&quot;')}">
          <div class="tip">칸 누르면 붙이기 · 끌면 옮기기<br>뱃지 누르면 선택 → <b>Del</b> 삭제 · 두 번 누르면 수정</div>
        </div>` : ''}
        <div class="top"><button class="pwr ${enabled ? 'on' : ''}" data-a="power" title="${enabled ? '표시 도구 끄기 — 경고·뱃지·형광펜 등을 모두 숨기고 원래 CRM 화면으로' : '표시 도구 켜기'}"><span class="kn"></span><b>${enabled ? 'ON' : 'OFF'}</b></button>${enabled && !taOpen ? '<button class="ta" data-a="ta" title="눌러서 경고 상품 보기">TA</button>' : ''}${enabled && taOpen ? `<button class="wb" data-a="warnleft" ${warnShownN ? '' : 'disabled'} title="화면에 보이는 경고 상품 ${warnShownN}개 — 누르면 표 ${warnSide === 'R' ? '오른쪽' : '왼쪽'}으로 모읍니다 (Ctrl+Z 로 되돌리기)">⚠ 경고 상품 <b>${warnShownN}개</b></button>` : ''}
        ${enabled ? `<button class="an ${inConsult() ? 'sel' : ''}" data-a="analysis" title="1차 상담 도구 — 유지·경고·확인·주의 뱃지, 보험료 사선">📊 1차 상담</button>` : ''}${enabled && /\/cover\//.test(location.pathname) ? `<button class="an" data-a="paintpro" title="확장 팝업의 🎨 페인트 프로 버튼과 같음 — 이 보장분석 화면을 이미지로 만들어 페인트프로로 보냄">🎨 페인트프로</button>` : ''}${enabled ? '<button class="ws" data-a="wsettings" title="경고 조건 설정 (추가·수정·삭제)">⚙</button>' : ''}${enabled ? `<button class="fab ${mode ? 'on' : ''}" data-a="toggle"><i>${fabIcon}</i>${fabLabel}</button>` : '<span class="offl">표시 도구 꺼짐</span>'}</div>
        ${barOpen && (!enabled || mode === 'hl' || moreOpen) ? `<div class="p">
          ${enabled ? `
          ${mode === 'hl' ? `
          <div class="r">${COLORS.map(c => `<button class="sw ${curColor === c.k ? 'sel' : ''}" data-a="c-${c.k}" title="${c.name}" style="background:${c.bg}"></button>`).join('')}
            <button data-a="c-x" class="sw er ${curColor === 'x' ? 'sel' : ''}" title="지우개 — 누른 칸의 색 지우기">🧽</button></div>
          <div class="tip">칸을 누르거나 <b>끌어서</b> 칠해요 · 줄 이름은 줄 전체<br>칠한 곳 <b>오른쪽 클릭</b> → 삭제${scope === 'all' ? ' · <b>모든 고객</b>' : ''}</div>` : ''}
          ${moreOpen ? `<div class="mo">
            ${mode === 'hl' ? `<div class="row2"><span>형광펜 적용</span><div class="seg sm"><button data-a="s-one" class="${scope === 'one' ? 'sel' : ''}">이 고객</button><button data-a="s-all" class="${scope === 'all' ? 'sel' : ''}">모든 고객</button></div></div>` : ''}
            <button class="tg ${diffLeft ? 'sel' : ''}" data-a="diffleft"><span>다른 피보험자 보험 맨 왼쪽</span><s></s></button>
            <button class="chip" data-a="wsettings" style="align-self:flex-start">⚙ 경고 조건 바꾸기</button>
            <div class="row2"><span>⌨ 도구 단축키 (숫자 키)</span><button class="chip" data-a="hk-reset" style="padding:4px 8px;font-size:11.5px">기본값</button></div>
            <div class="hk">${TOOLS.map(([a, t]) => `<label>${t}<select data-hk="${a}"><option value="">없음</option>${'1234567890'.split('').map(d => `<option ${hkOf(a) === d ? 'selected' : ''}>${d}</option>`).join('')}</select></label>`).join('')}</div>
            <div class="row2"><span>🎨 페인트프로로 보낼 때</span><div class="seg sm">${[['ask', '물어보기'], ['with', '표시 포함'], ['plain', '순서만']].map(([k, t]) => `<button data-a="pp-${k}" class="${ppMode === k ? 'sel' : ''}">${t}</button>`).join('')}</div></div>
            <button class="tg ${warnOn ? 'sel' : ''}" data-a="warn"><span>⚠ 경고 표시 (갱신·납입 20년↑·CI·보험료)</span><s></s></button>
            <div class="r dz">${ordered ? '<button class="chip" data-a="order-reset">CRM 원래 순서</button>' : ''}<button class="chip" data-a="clr-hl">형광펜 지우기</button><button class="chip" data-a="clr-ed">글자 원래대로</button><button class="chip" data-a="clr-bd">뱃지 지우기</button>${Object.values(data.verdict || {}).filter(v => v === 'none').length ? `<button class="chip" data-a="vd-reset">숨긴 판정 뱃지 ${Object.values(data.verdict || {}).filter(v => v === 'none').length}개 되살리기</button>` : ''}${Object.keys(data.warnOff || {}).length ? `<button class="chip" data-a="wo-reset">해제한 경고 ${Object.keys(data.warnOff).length}개 되살리기</button>` : ''}<button class="chip" data-a="clr-all">전부 지우기</button>${rules.length ? `<button class="chip" data-a="clr-rules">모든 고객 형광펜 ${rules.length}개 지우기</button>` : ''}</div>
            <button class="pw" data-a="disable">⏻ 표시 기능 끄기</button>
          </div>` : ''}
          ` : `<div class="tip">꺼져 있어요. 켜면 저장한 표시가 다시 나와요.</div>
          <button class="pw on" data-a="enable">⏻ 켜기</button>`}
        </div>` : ''}
        <div class="t"></div>
      </div>`;
    barRoot.querySelectorAll('[data-a]').forEach(b => b.addEventListener('click', onBar));
    const bt = barRoot.querySelector('.bt');
    if (bt) { bt.addEventListener('input', () => { customBadge = bt.value; }); bt.addEventListener('keydown', ev => ev.stopPropagation()); }
    barRoot.querySelectorAll('select[data-hk]').forEach(sel => sel.addEventListener('change', () => {
      const a = sel.getAttribute('data-hk'), d = sel.value;
      if (d) Object.keys(hotkeys).forEach(k => { if (k !== a && hotkeys[k] === d) hotkeys[k] = ''; });   // 같은 숫자는 한 도구만
      hotkeys[a] = d; try { chrome.storage.local.set({ anno_hotkeys: hotkeys }); } catch (x) {}
      renderBar();
    }));
    cursorGhost(ghostXY && ghostXY[0], ghostXY && ghostXY[1]);
    dockSig = "#"; placeBar();
  }
  async function onBar(e) {
    const a = e.currentTarget.dataset.a;
    if (a === 'toggle') { barOpen = !barOpen; renderBar(); return; }
    if (a === 'power') { const on = !enabled; if (!on) { mode = ''; consultOn = false; barOpen = false; taOpen = false; clearSel(); closeEditor(); } await setEnabled(on); return; }
    if (a === 'more') { moreOpen = !moreOpen; renderBar(); return; }
    if (a === 'bdl-x') { bdlHide = true; renderBar(); return; }
    if (a === 'hk-reset') { hotkeys = Object.assign({}, HK0); try { chrome.storage.local.set({ anno_hotkeys: hotkeys }); } catch (x) {} renderBar(); toast('⌨ 단축키를 기본값(왼쪽부터 1·2·3…)으로 돌렸습니다'); return; }
    if (a.startsWith('pp-')) { ppMode = a.slice(3); try { chrome.storage.local.set({ anno_pp_mode: ppMode }); } catch (x) {} renderBar(); toast('🎨 페인트프로로 보낼 때: ' + ({ ask: '매번 물어보기', with: '표시 포함', plain: '순서만 (표시 빼기)' })[ppMode]); return; }
    // TA(경고 상품) 화면으로 — 1차 상담 중이었으면 빠져나와 1차 상담 표시는 숨기고 TA 정보만
    const leaveConsult = () => { if (!inConsult()) return false; consultOn = false; if (CONSULT_TOOLS.test(mode)) mode = ''; clearSel(); closeEditor(); applyAll(); return true; };
    if (a === 'ta') {
      taOpen = true; if (leaveConsult()) toast('⚠ TA 화면 — 1차 상담 표시는 숨겼습니다 (📊 1차 상담을 누르면 다시 보임)'); renderBar();
      // ⚡ TA 를 누르면 바로 경고 상품 모으기 — 경고 표시가 다 그려지고 표가 준비될 때까지 잠깐 기다림
      (async () => { for (let i = 0; i < 20; i++) { await new Promise(r => setTimeout(r, 250)); if (!applying && currentOrder().length && (warnKeys.size || orderKeys.size || i >= 6)) break; } if (taOpen && !inConsult()) warnLeft(); })();
      return;
    }
    if (a === 'vdcm') { vdHideCm = !vdHideCm; try { chrome.storage.local.set({ anno_vd_hidecm: vdHideCm }); } catch (x) {} applyAll(); renderBar(); toast(vdHideCm ? '🏷 매니저 의견 뱃지를 모두 숨겼습니다' : '🏷 매니저 의견 뱃지를 다시 보입니다'); return; }
    if (a === 'warnleft') { if (leaveConsult()) renderBar(); warnLeft(); return; }
    if (a === 'warnside') { warnSide = warnSide === 'R' ? 'L' : 'R'; try { chrome.storage.local.set({ anno_warn_side: warnSide }); } catch (x) {} renderBar(); toast(`⚠ 경고 보험을 ${warnSide === 'R' ? '오른쪽' : '왼쪽'}으로 모읍니다 — '⚠ 경고 상품'을 누르세요`); return; }
    if (a === 'wsettings') { openWarnSettings(); return; }
    if (a === 'paintpro') {   // 🎨 팝업의 '페인트 프로' 와 같은 동작 — paint-pro.js 가 만든 숨은 앵커를 누름
      const anc = document.getElementById('__paintpro_send');
      if (!anc) { toast('🎨 보장분석 화면이 다 열린 뒤 다시 눌러 주세요 (계속 안 되면 CRM 탭 새로고침)'); return; }
      closeEditor(); vdClose();
      toast('🎨 CRM 화면을 이미지로 만들어 페인트프로로 보냅니다');
      setTimeout(() => { try { anc.click(); } catch (e) {} }, 60);
      return;
    }
    if (a === 'analysis') { consultOn = true; mode = 'badge'; bdlHide = false; closeEditor(); barOpen = true; applyAll(); renderBar(); toast('📊 1차 상담 — 뱃지(유지·경고·확인·주의)를 고르고 칸을 누르세요'); (async () => { for (let i = 0; i < 20; i++) { await new Promise(r => setTimeout(r, 250)); if (!applying && currentOrder().length && (warnKeys.size || orderKeys.size || i >= 6)) break; } if (inConsult()) warnLeft('R'); })(); return; }
    if (a === 'warn') { warnOn = !warnOn; try { chrome.storage.local.set({ anno_warn: warnOn }); } catch (x) {} applyAll(); renderBar(); return; }
    if (a === 'diffleft') { diffLeft = !diffLeft; try { chrome.storage.local.set({ anno_diff_left: diffLeft }); } catch (x) {} renderBar(); if (diffLeft) { autoFixes = 0; replayOrder(); } return; }
    if (a === 'dv-all' || a === 'dv-hide' || a === 'dv-only') {
      hideDiff = a === 'dv-hide' ? 'hide' : a === 'dv-only' ? 'only' : '';
      try { chrome.storage.local.set({ anno_hide_diff: hideDiff }); } catch (x) {}
      applyAll(); renderBar();
      const none = hideDiff && !hiddenN;
      toast(!hideDiff ? '👁 모든 보험을 보입니다' : none ? '이 고객은 피보험자가 다른 보험이 없어 전부 보입니다'
        : hideDiff === 'hide' ? `🙈 피보험자가 다른 보험 ${hiddenN}개를 숨겼습니다` : `👥 피보험자가 다른 보험만 남겼습니다 (${hiddenN}개 감춤)`);
      return;
    }
    if (a === 'nums') { numsOn = !numsOn; try { chrome.storage.local.set({ anno_nums: numsOn }); } catch (x) {} numRoot && (numRoot.__sig = ''); drawNums(); renderBar(); return; }
    if (a === 'mode-hl') { mode = 'hl'; applyAll(); }
    else if (a === 'mode-edit') { mode = 'edit'; applyAll(); }
    else if (a === 'mode-badge') { mode = 'badge'; bdlHide = false; closeEditor(); applyAll(); }
    else if (a === 'mode-strike') { mode = 'strike'; closeEditor(); applyAll(); }
    else if (a === 'mode-circle') { mode = 'circle'; closeEditor(); applyAll(); }
    else if (a === 'mode-erase') { mode = 'erase'; closeEditor(); applyAll(); }
    else if (a.startsWith('bd-')) { curBadge = a.slice(3); if (GEN_LIST.includes(customBadge)) customBadge = ''; }
    else if (a.startsWith('bg-')) { curBadge = 'rec'; customBadge = GEN_LIST[+a.slice(3)] || ''; }   // 🩺 N세대 실비 (TA 때와 같은 파란 뱃지)
    else if (a === 'mode-off') { mode = ''; closeEditor(); applyAll(); }
    else if (a.startsWith('c-')) curColor = a.slice(2);
    else if (a === 's-one') scope = 'one';
    else if (a === 's-all') scope = 'all';
    else if (a === 'undo') return doUndo();
    else if (a === 'redo') return doRedo();
    else if (a === 'order-reset') {
      if (!confirmBox('기억한 보험 순서를 지우고 원래 순서로 돌아갈까요? (페이지를 새로 불러옵니다)')) return;
      snapshot(); data.order = null; await saveCustomer(); location.reload(); return;
    }
    else if (a === 'vd-reset') { snapshot(); Object.keys(data.verdict || {}).forEach(k => { if (data.verdict[k] === 'none') delete data.verdict[k]; }); await saveCustomer(); applyAll(); toast('🏷 숨긴 판정 뱃지를 다시 보이게 했습니다'); }
    else if (a === 'wo-reset') { snapshot(); data.warnOff = {}; await saveCustomer(); applyAll(); toast('⚠ 해제한 경고를 모두 다시 표시합니다'); }
    else if (a === 'clr-bd') {
      if (!data.badges.length) { toast('붙인 뱃지가 없습니다'); return; }
      snapshot(); data.badges = []; await saveCustomer(); applyAll(); toast('🏷 이 고객의 뱃지를 모두 지웠습니다 (↶ 로 되돌릴 수 있음)');
    }
    else if (a === 'clr-hl' || a === 'clr-ed' || a === 'clr-all') {
      const what = a === 'clr-hl' ? '이 고객의 형광펜을 모두' : a === 'clr-ed' ? '이 고객의 고친 글자를 모두 원래대로' : '이 고객의 형광펜·고친 글자·뱃지·기억한 순서를 모두';
      if (!confirmBox(what + ' 지울까요? (↶ 되돌리기로 다시 살릴 수 있습니다)')) return;
      snapshot();
      if (a !== 'clr-ed') data.hl = [];
      if (a !== 'clr-hl') data.edits = [];
      if (a === 'clr-all') { data.order = null; data.badges = []; data.strikes = []; data.circles = []; }
      await saveCustomer(); applyAll(); toast('원래대로 했습니다 (↶ 로 되돌릴 수 있음)');
    }
    else if (a === 'clr-rules') {
      if (!confirmBox('모든 고객에 적용되는 형광펜 규칙 ' + rules.length + '개를 지울까요? (↶ 되돌리기 가능)')) return;
      snapshot(); rules = []; saveRules(); applyAll();
    }
    else if (a === 'disable') { mode = ''; closeEditor(); await setEnabled(false); return; }
    else if (a === 'enable') { await setEnabled(true); return; }
    renderBar();
  }
  // 페이지 안 확인 창 — CRM 페이지의 confirm 대신 우리 막대 안에서 (확장 규칙: confirm/alert 금지)
  let pendingConfirm = null;
  function confirmBox(msg) {
    // 같은 버튼을 3초 안에 한 번 더 누르면 실행 (실수 방지)
    if (pendingConfirm && pendingConfirm.msg === msg && Date.now() - pendingConfirm.at < 3000) { pendingConfirm = null; return true; }
    pendingConfirm = { msg, at: Date.now() };
    toast('⚠ ' + msg + ' — 실행하려면 같은 버튼을 한 번 더 누르세요');
    return false;
  }
  async function setEnabled(on) {
    enabled = on;
    try { chrome.storage.local.set({ anno_enabled: on }); } catch (e) {}
    applyAll(); renderBar();
    if (on) replayOrder();
    toast(on ? '표시 기능을 켰습니다' : '표시 기능을 껐습니다 — 원래 화면');
  }

  // ── 페이지 감시 (CRM은 화면을 자주 다시 그린다 / 고객을 옮겨 다녀도 주소만 바뀜) ──
  const onCover = () => /\/crm-v2\/cover\/\d+/.test(location.pathname);
  const cidOf = () => { const m = location.pathname.match(/\/crm-v2\/cover\/(\d+)/); return m ? m[1] : ''; };
  let applyTimer = null;
  function scheduleApply() {
    if (applying) return;
    clearTimeout(applyTimer);
    applyTimer = setTimeout(() => { applyAll(); watchOrder(); }, 180);
  }
  async function onRoute() {
    const now = onCover() ? cidOf() : '';
    if (now === cid) return;
    cid = now; mode = mode === 'hl' ? 'hl' : 'edit'; undo.length = 0; redo.length = 0; lastOrderSig = ''; orderReady = false; autoFixes = 0; closeEditor();
    unpaintAll(); restoreEdits();
    if (!cid) { renderBar(); return; }
    await loadAll();
    renderBar();
    // 표가 다 그려질 때까지(최대 45초) 기다렸다가 기억한 순서로 맞추고 표시
    const myCid = cid;
    await waitStable(45000);
    if (cid !== myCid) return;
    await replayOrder();
    lastOrderSig = currentOrder().join(',');
    orderReady = true;
    applyAll();
  }

  async function toggleCircle(loc, word) {
    snapshot();
    const i = data.circles.findIndex(x => x.sec === loc.sec && x.row === loc.row && x.col === loc.col && x.w === word);
    if (i >= 0) data.circles.splice(i, 1); else data.circles.push({ sec: loc.sec, row: loc.row, col: loc.col, w: word });
    await saveCustomer(); applyAll();
    toast(i >= 0 ? '◯ 원을 지웠습니다' : `◯ '${word || '칸 글자'}'에 원을 그렸습니다 (Ctrl+Z 로 되돌리기)`);
  }
  // 🧽 지우기·선택 — 누른 자리의 표시 하나 (뱃지·사선·원 → 없으면 그 칸의 형광펜)
  function eraseHit(cell, x, y, opt) {
    if (!cell) return null;
    opt = opt || {};
    const pad = opt.pad == null ? 5 : opt.pad; let best = null, bestA = Infinity;
    cell.querySelectorAll('[data-tce-bd]:not([data-tce-bd="auto"]),[data-tce-strike]:not([data-tce-auto])').forEach(el => {
      const r = el.getBoundingClientRect();
      if (x < r.left - pad || x > r.right + pad || y < r.top - pad || y > r.bottom + pad) return;
      // 사선은 선 가까이(왼쪽 아래 → 오른쪽 위), 원은 타원 안만 — 겹쳐 있어도 누른 것을 고르게
      if (el.hasAttribute('data-tce-circle')) {
        const nx = (x - (r.left + r.width / 2)) / (r.width / 2 + pad), ny = (y - (r.top + r.height / 2)) / (r.height / 2 + pad);
        if (nx * nx + ny * ny > 1) return;
      } else if (el.hasAttribute('data-tce-strike')) {
        const L = Math.hypot(r.width, r.height) || 1;
        const d = Math.abs(r.height * (x - r.left) + r.width * (y - r.bottom)) / L;
        if (d > 6 + pad) return;
      }
      const a = r.width * r.height; if (a < bestA) { bestA = a; best = el; }
    });
    if (best || opt.noHl) return best;
    const ov = Array.prototype.find.call(cell.children, c => c.hasAttribute(HL));
    if (ov) for (const d of ov.children) { const r = d.getBoundingClientRect(); if (x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad) return ov; }
    return null;
  }
  // 표시 요소 → 종류·열쇠 (다시 그려져도 같은 표시를 찾을 수 있게)
  function objKey(el) {
    if (el.hasAttribute(BD)) return 'b:' + el.getAttribute(BD);
    if (el.hasAttribute('data-tce-circle')) return 'c:' + el.getAttribute('data-tce-circle');
    if (el.hasAttribute('data-tce-strike')) return 's';
    return 'h';
  }
  function objFind(cell, key) {
    if (key[0] === 'b') return document.querySelector('[' + BD + '="' + key.slice(2) + '"]');
    if (key[0] === 'c') return Array.prototype.find.call(cell.querySelectorAll('[data-tce-circle]'), e => e.getAttribute('data-tce-circle') === key.slice(2)) || null;
    if (key === 's') return cell.querySelector('[data-tce-strike]:not([data-tce-circle])');
    return Array.prototype.find.call(cell.children, c => c.hasAttribute(HL)) || null;
  }
  // 자동으로 붙인 '추가납' 금액을 지우면 그 보험엔 다시 붙이지 않음
  function addOff(b) {
    if (b && b.byAdd) { data.addOff = data.addOff || {}; data.addOff[b.col] = 1; }
    if (b && b.byRenew) { data.renewOff = data.renewOff || {}; data.renewOff[b.col] = 1; }
    if (b && b.byGen) { data.genOff = data.genOff || {}; data.genOff[b.col] = 1; }
  }
  async function deleteObj(key, loc) {
    const same = v => v.sec === loc.sec && v.row === loc.row && v.col === loc.col;
    let msg = '';
    snapshot();
    if (key[0] === 'b') { const i = Number(key.slice(2)); const b = data.badges[i]; if (!b) return; data.badges.splice(i, 1); addOff(b); msg = `🏷 '${b.t}' 뱃지`; }
    else if (key[0] === 'c') { const w = key.slice(2); const i = data.circles.findIndex(v => same(v) && (v.w || '') === w); if (i < 0) return; data.circles.splice(i, 1); msg = '◯ 원'; }
    else if (key === 's') { data.strikes = data.strikes.filter(v => !same(v)); data.badges = data.badges.filter(b => !(b.byStrike && same(b))); msg = '⟋ 사선'; }
    else { data.hl = data.hl.filter(v => !(v.sec === loc.sec && v.row === loc.row && (v.col === loc.col || v.col === '*'))); msg = '🖍 형광펜'; }
    clearSel(); eraseHover(null);
    await saveCustomer(); applyAll(); renderBar();
    toast(`🗑 ${msg}을 지웠습니다 (Ctrl+Z 로 되돌리기)`);
  }
  async function eraseAt(cell, loc, x, y) {
    const el = eraseHit(cell, x, y);
    if (!el) { toast('🧽 지울 뱃지·사선·원·형광펜을 직접 눌러 주세요'); return; }
    await deleteObj(objKey(el), loc);
  }
  // ▣ 선택 — 표시를 누르면 파란 테두리, Delete·Backspace 또는 오른쪽 클릭으로 삭제, Esc 로 선택 해제
  let sel = null;   // { cell, loc, key }
  function selOutline(el, on) {
    if (!el) return;
    const list = el.hasAttribute(HL) ? Array.from(el.children) : [el];
    list.forEach(n => { n.style.outline = on ? '2.5px solid #6366F1' : ''; n.style.outlineOffset = on ? '2px' : ''; n.style.borderRadius = on && n.tagName.toLowerCase() === 'svg' ? '6px' : n.style.borderRadius; });
  }
  function selRepaint() { if (sel) { const el = objFind(sel.cell, sel.key); selOutline(el, true); bdSwapShow(el); } }
  function clearSel() { bdSwapShow(null); if (!sel) return; selOutline(objFind(sel.cell, sel.key), false); sel = null; }
  function selectObj(el, cell, loc) {
    clearSel();
    sel = { cell, loc, key: objKey(el) };
    selRepaint();
    toast(bdSwapEl ? '▣ 선택됨 — 위 버튼으로 뱃지 바꾸기 · Delete·오른쪽 클릭 삭제 · Esc 해제' : '▣ 선택됨 — Delete·Backspace 또는 오른쪽 클릭으로 삭제 · Esc 로 해제');
  }
  // 🏷 판정 뱃지 (보험사명·매니저 의견) — data.verdict[보험] = 뱃지 종류, 없으면 TA 결과로 (경고·확인·유지)
  const VD_KEYS = ['s-keep', 's-warn', 's-check', 's-care', 'end'];
  let vdHideCm = false;
  try { chrome.storage.local.get(['anno_vd_hidecm'], v => { vdHideCm = !!(v && v.anno_vd_hidecm); }); } catch (e) {}
  function vdOf(key) { const v = (data.verdict || {})[key]; return v || (warnKeys.has(key) ? 's-warn' : chkKeys.has(key) ? 's-check' : 's-keep'); }
  function vdBadge(key, pos) {
    const b = { pos, vdKey: key };
    Object.defineProperty(b, 'c', { get: () => vdOf(key), enumerable: true });
    Object.defineProperty(b, 't', { get: () => vdTextOf(key), enumerable: true });
    return b;
  }
  // ✏️ 판정 뱃지 글자 직접 고치기 (2026-12-09) — data.verdictText[보험] (비우면 기본 글자)
  function vdTextOf(key) { const t = String(((data.verdictText || {})[key]) || '').trim(); return t || badgeStyle(vdOf(key)).t; }
  let vdBar = null;
  function vdClose() { if (vdBar) { vdBar.remove(); vdBar = null; } }
  function vdOpen(el, key) {
    vdClose();
    vdBar = document.createElement('div'); vdBar.setAttribute('data-tce-ui', '1');
    vdBar.style.cssText = 'position:fixed;z-index:2147483646;display:flex;gap:4px;align-items:center;padding:5px 6px;background:rgba(255,255,255,.98);border-radius:11px;box-shadow:0 6px 22px rgba(17,24,39,.22),0 0 0 1px rgba(17,24,39,.08);font:700 12px/1 "Pretendard","Toss Product Sans",-apple-system,"Malgun Gothic",sans-serif;';
    const cur = vdOf(key);
    vdBar.innerHTML = VD_KEYS.map(k => { const st = handLook(k), on = cur === k; return `<button data-k="${k}" style="all:unset;cursor:pointer;height:24px;padding:0 9px;border-radius:7px;display:flex;align-items:center;background:${st.bg};color:${st.fg};box-shadow:inset 0 0 0 1px ${st.bd}${on ? ',0 0 0 2px #fff,0 0 0 4px #6366F1' : ''};white-space:nowrap">${badgeStyle(k).t}</button>`; }).join('')
      + '<span style="width:1px;height:18px;background:#E5E7EB;margin:0 2px"></span>'
      + `<input data-vdt maxlength="14" placeholder="글자 고치기" title="뱃지 글자를 직접 고칩니다 — Enter 로 저장, 비우면 기본 글자" value="${String((data.verdictText || {})[key] || '').replace(/[&"<>]/g, m => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' })[m])}" style="all:unset;box-sizing:border-box;width:96px;height:24px;padding:0 7px;border-radius:7px;background:#F4F5F9;box-shadow:inset 0 0 0 1px #E2E5EC;font:600 12px/24px inherit;color:#1F2937;cursor:text">`
      + '<button data-k="save-t" title="글자 저장" style="all:unset;cursor:pointer;height:24px;padding:0 8px;border-radius:7px;display:flex;align-items:center;color:#fff;background:#4F46E5">저장</button>'
      + '<button data-k="none" title="이 보험의 판정 뱃지 숨기기 (보험사명·매니저 의견 둘 다)" style="all:unset;cursor:pointer;height:24px;padding:0 8px;border-radius:7px;display:flex;align-items:center;color:#B91C1C;background:#FEF2F2">숨기기</button>'
      + ((data.verdict || {})[key] || (data.verdictText || {})[key] ? '<span style="width:1px;height:18px;background:#E5E7EB;margin:0 2px"></span><button data-k="auto" title="TA 결과대로 (경고·확인·유지)" style="all:unset;cursor:pointer;height:24px;padding:0 8px;border-radius:7px;display:flex;align-items:center;color:#4B5563;background:#F3F4F6">자동</button>' : '');
    vdBar.addEventListener('pointerdown', ev => { if (!(ev.target && ev.target.matches && ev.target.matches('[data-vdt]'))) ev.preventDefault(); ev.stopPropagation(); });
    const tin = vdBar.querySelector('[data-vdt]');
    const saveText = async () => {
      snapshot();
      data.verdictText = data.verdictText || {};
      const v = tin.value.trim(); if (v) data.verdictText[key] = v; else delete data.verdictText[key];
      if ((data.verdict || {})[key] === 'none') delete data.verdict[key];
      vdClose(); await saveCustomer(); applyAll(); renderBar();
      toast(v ? `🏷 뱃지 글자를 '${v}'(으)로 바꿨습니다 (Ctrl+Z 로 되돌리기)` : '🏷 뱃지 글자를 기본으로 되돌렸습니다');
    };
    ['keydown', 'keyup', 'keypress'].forEach(t => tin.addEventListener(t, ev => { ev.stopPropagation(); if (t === 'keydown' && ev.key === 'Enter') { ev.preventDefault(); saveText(); } if (t === 'keydown' && ev.key === 'Escape') vdClose(); }));
    vdBar.addEventListener('click', async ev => {
      if (ev.target === tin) { ev.stopPropagation(); return; }
      ev.preventDefault(); ev.stopPropagation();
      const b = ev.target.closest('[data-k]'); if (!b) return;
      if (b.dataset.k === 'save-t') { await saveText(); return; }
      snapshot();
      data.verdict = data.verdict || {};
      if (b.dataset.k === 'auto') { delete data.verdict[key]; if (data.verdictText) delete data.verdictText[key]; } else data.verdict[key] = b.dataset.k;
      vdClose(); await saveCustomer(); applyAll(); renderBar();
      toast(data.verdict[key] === 'none' ? '🏷 이 보험의 판정 뱃지를 숨겼습니다 — 되살리기: Ctrl+Z 또는 더보기 ▾ → 숨긴 판정 뱃지 되살리기' : `🏷 '${vdTextOf(key)}' — 보험사명·매니저 의견 뱃지를 함께 바꿨습니다 (Ctrl+Z 로 되돌리기)`);
    });
    document.documentElement.appendChild(vdBar);
    const r = el.getBoundingClientRect(), w = vdBar.offsetWidth, h = vdBar.offsetHeight;
    let y = r.top - h - 8; if (y < 6) y = r.bottom + 8;
    vdBar.style.left = Math.round(Math.min(Math.max(6, r.left + r.width / 2 - w / 2), innerWidth - w - 6)) + 'px'; vdBar.style.top = Math.round(y) + 'px';
  }
  // 판정 뱃지를 누르면(어떤 도구든) 고르기 줄 — 칸을 누르는 다른 동작보다 먼저 잡음
  const vdHit = ev => { if (!enabled || !cid || !alive() || !inConsult()) return null; return Array.prototype.find.call(document.querySelectorAll('[' + BD + '="vd"]'), e => { const q = e.getBoundingClientRect(); return ev.clientX >= q.left && ev.clientX <= q.right && ev.clientY >= q.top && ev.clientY <= q.bottom; }) || null; };
  window.addEventListener('pointerdown', ev => {
    if (ev.composedPath && ev.composedPath().some(n => n && n.hasAttribute && n.hasAttribute('data-tce-ui'))) return;
    const el = vdHit(ev);
    if (!el) { if (vdBar) vdClose(); return; }
    ev.preventDefault(); ev.stopPropagation(); ev.stopImmediatePropagation();
    if (ev.button === 0) vdOpen(el, el.getAttribute('data-tce-vdk'));
  }, true);
  ['click', 'dblclick', 'contextmenu', 'mousedown', 'mouseup', 'pointerup'].forEach(t => window.addEventListener(t, ev => { if (vdHit(ev)) { ev.preventDefault(); ev.stopPropagation(); ev.stopImmediatePropagation(); } }, true));
  window.addEventListener('scroll', () => vdClose(), true);

  // 🔁 붙여 둔 뱃지를 누르면 바로 위에 작은 바꾸기 줄 — 유지·경고·확인·주의… 를 누르면 그 자리에서 종류만 바뀜
  const SWAP_KEYS = ['s-keep', 's-warn', 's-check', 's-care', 'rec', 'note', 'end'];
  const STD_T = new Set(BADGES.filter(b => !b.txt).map(b => b.t));
  let bdSwapEl = null;
  function bdSwapTarget(el) {   // 바꿀 수 있는 뱃지 — 손으로 붙인 상자 뱃지 (글자 금액·세대·재계약은 제외)
    if (!el || !el.hasAttribute || !el.hasAttribute(BD) || el.getAttribute(BD) === 'auto') return null;
    const i = Number(el.getAttribute(BD)), b = data.badges[i];
    if (!b || badgeStyle(b.c).txt || b.byStrike || b.byAdd || b.byRenew || b.byGen || isGenText(b.t)) return null;
    return { i, b };
  }
  function bdSwapShow(el) {
    const tg = bdSwapTarget(el);
    if (!tg) { if (bdSwapEl) { bdSwapEl.remove(); bdSwapEl = null; } return; }
    if (!bdSwapEl || !bdSwapEl.isConnected) {
      bdSwapEl = document.createElement('div');
      bdSwapEl.setAttribute('data-tce-ui', '1');
      bdSwapEl.style.cssText = 'position:fixed;z-index:2147483646;display:flex;gap:4px;align-items:center;padding:5px 6px;background:rgba(255,255,255,.98);border-radius:11px;box-shadow:0 6px 22px rgba(17,24,39,.22),0 0 0 1px rgba(17,24,39,.08);font:700 12px/1 "Pretendard","Toss Product Sans",-apple-system,"Malgun Gothic",sans-serif;';
      bdSwapEl.addEventListener('pointerdown', ev => { ev.preventDefault(); ev.stopPropagation(); });
      bdSwapEl.addEventListener('click', ev => {
        ev.preventDefault(); ev.stopPropagation();
        const btn = ev.target.closest('[data-k]'); if (!btn || !sel) return;
        const t2 = bdSwapTarget(objFind(sel.cell, sel.key)); if (!t2) return;
        if (btn.dataset.k === 'del') { const s0 = sel; deleteObj(s0.key, s0.loc); return; }
        bdSwap(t2, btn.dataset.k);
      });
      document.documentElement.appendChild(bdSwapEl);
    }
    bdSwapEl.innerHTML = SWAP_KEYS.map(k => { const st = handLook(k), on = tg.b.c === k; return `<button data-k="${k}" style="all:unset;cursor:pointer;height:24px;padding:0 9px;border-radius:7px;display:flex;align-items:center;background:${st.bg};color:${st.fg};box-shadow:inset 0 0 0 1px ${st.bd}${on ? ',0 0 0 2px #fff,0 0 0 4px #6366F1' : ''};white-space:nowrap">${badgeStyle(k).t}</button>`; }).join('')
      + '<span style="width:1px;height:18px;background:#E5E7EB;margin:0 2px"></span><button data-k="del" title="삭제 (Delete)" style="all:unset;cursor:pointer;height:24px;padding:0 7px;border-radius:7px;display:flex;align-items:center;color:#B91C1C;background:#FEF2F2">🗑</button>';
    const r = el.getBoundingClientRect(), w = bdSwapEl.offsetWidth || 360, h = bdSwapEl.offsetHeight || 34;
    let x = Math.min(Math.max(6, r.left + r.width / 2 - w / 2), innerWidth - w - 6), y = r.top - h - 8;
    if (y < 6) y = r.bottom + 8;
    bdSwapEl.style.left = Math.round(x) + 'px'; bdSwapEl.style.top = Math.round(y) + 'px';
  }
  async function bdSwap(tg, k) {
    const b = tg.b; if (b.c === k) return;
    snapshot();
    const old = badgeStyle(b.c).t;
    b.c = k;
    if (!b.t || b.t === old || STD_T.has(b.t)) b.t = badgeStyle(k).t;   // 직접 쓴 글자면 글자는 그대로, 색만
    await saveCustomer(); applyAll(); renderBar();
    selRepaint();
    toast(`🔁 '${b.t}' 뱃지로 바꿨습니다 (Ctrl+Z 로 되돌리기)`);
  }
  window.addEventListener('scroll', () => { if (sel && bdSwapEl) selRepaint(); }, true);
  window.addEventListener('resize', () => { if (sel && bdSwapEl) selRepaint(); });
  document.addEventListener('keydown', ev => {   // ⌨ 숫자 키 → 도구
    if (!enabled || !cid || !alive() || ev.ctrlKey || ev.metaKey || ev.altKey || ev.repeat || !/^[0-9]$/.test(ev.key)) return;
    const t = ev.composedPath ? ev.composedPath()[0] : ev.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''))) return;
    if (edBox) return;
    const path = ev.composedPath ? ev.composedPath() : [];
    if (path.some(n => n && n.hasAttribute && n.hasAttribute('data-tce-ui'))) return;   // 확장 창(설정·번호 입력 등) 안에서 누른 숫자는 그대로
    const a = Object.keys(hotkeys).find(k => hotkeys[k] === ev.key); if (!a) return;
    ev.preventDefault(); ev.stopPropagation();
    onBar({ currentTarget: { dataset: { a } } });
    const nm = (TOOLS.find(x => x[0] === a) || [])[1]; if (nm) toast(`⌨ ${ev.key} — ${nm}`);
  }, true);
  document.addEventListener('keydown', ev => {
    if (!sel || !alive()) return;
    const t = ev.composedPath ? ev.composedPath()[0] : ev.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''))) return;
    if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.preventDefault(); ev.stopPropagation(); const s0 = sel; deleteObj(s0.key, s0.loc); }
    else if (ev.key === 'Escape') { clearSel(); }
  }, true);
  // 🏷 뱃지 도구일 때 마우스 커서에 고른 뱃지를 반투명하게 따라다니게
  function cursorGhost(x, y) {
    const show = enabled && mode === 'badge' && cid && alive() && !bdDrag && x != null;
    if (!show) { if (curGhost) { curGhost.remove(); curGhost = null; } return; }
    const st = GEN_LIST.includes(customBadge.trim()) ? badgeStyle(curBadge) : handLook(curBadge), t = customBadge.trim() || badgeStyle(curBadge).t;
    if (!curGhost || !curGhost.isConnected) {
      curGhost = document.createElement('div');
      curGhost.setAttribute('data-tce-ui', '1'); curGhost.setAttribute('data-tce-ghost', ''); curGhost.setAttribute('aria-hidden', 'true');
      document.documentElement.appendChild(curGhost);
    }
    const sig = curBadge + '|' + t;
    if (curGhost.__sig !== sig) {
      curGhost.__sig = sig; curGhost.textContent = t;
      curGhost.style.cssText = `position:fixed;left:0;top:0;z-index:2147483646;pointer-events:none;opacity:.55;height:24px;box-sizing:border-box;display:flex;align-items:center;padding:0 9px;border-radius:8px;`
        + `background:${st.bg};color:${st.fg};box-shadow:inset 0 0 0 1px ${st.bd},0 4px 12px rgba(17,24,39,.18);font:700 12.5px/1 "Pretendard","Toss Product Sans",-apple-system,"Malgun Gothic",sans-serif;white-space:nowrap;letter-spacing:-.2px;user-select:none;`;
    }
    curGhost.style.transform = `translate(${Math.round(x + 14)}px,${Math.round(y + 12)}px)`;
  }
  document.addEventListener('pointermove', ev => {
    if (!(enabled && mode === 'badge') && !curGhost) return;
    const overUI = ev.composedPath && ev.composedPath().some(n => n === barHost || n === popHost || (n && n.hasAttribute && n.hasAttribute('data-tce-ui') && !n.hasAttribute('data-tce-ghost')));
    ghostXY = overUI ? null : [ev.clientX, ev.clientY];
    cursorGhost(ghostXY && ghostXY[0], ghostXY && ghostXY[1]);
  }, true);
  document.documentElement.addEventListener('mouseleave', () => { ghostXY = null; cursorGhost(null); });
  window.addEventListener('blur', () => cursorGhost(null));
  // 뱃지를 두 번 누르면 글자·색 고치기 창
  document.addEventListener('dblclick', ev => {
    if (!enabled || !cid || !alive()) return;
    let el = ev.target && ev.target.closest && ev.target.closest('[' + BD + ']:not([' + BD + '="auto"])');
    if (!el) {   // 뱃지 도구가 아닐 때는 뱃지가 마우스를 통과시키므로 자리로 찾음
      const cell = ev.target && ev.target.closest && ev.target.closest('td,th');
      const hit = cell && cell.closest('table') ? eraseHit(cell, ev.clientX, ev.clientY, { pad: 0, noHl: true }) : null;
      if (hit && hit.hasAttribute(BD)) el = hit;
    }
    if (!el) return;
    ev.preventDefault(); ev.stopPropagation();
    openPop(ev.clientX, ev.clientY, { kind: 'badge', idx: Number(el.getAttribute(BD)) });
  }, true);
  // 지우기 모드에서 마우스를 올린 표시를 빨간 점선으로 미리 보여 줌
  let erHov = null;
  function eraseHover(el) {
    if (erHov === el) return;
    const set = (t, on) => { const list = t.hasAttribute(HL) ? Array.from(t.children) : [t]; list.forEach(n => { n.style.outline = on ? '2px dashed #EF4444' : ''; n.style.outlineOffset = on ? '2px' : ''; }); };
    if (erHov && erHov.isConnected) set(erHov, false);
    erHov = el; if (el) set(el, true);
  }
  document.addEventListener('pointermove', ev => {
    if (!enabled || mode !== 'erase' || !alive()) { if (erHov) eraseHover(null); return; }
    const cell = ev.target && ev.target.closest && ev.target.closest('td,th');
    eraseHover(cell && cell.closest('table') ? eraseHit(cell, ev.clientX, ev.clientY) : null);
  }, true);
  // 🧽 줄 이름 칸을 누르면 그 줄 전체에 넣은 뱃지·사선·원·형광펜
  async function eraseCell(loc) {
    const hit = x => x.sec === loc.sec && x.row === loc.row && (loc.isLabel || x.col === loc.col);
    const n = data.badges.filter(hit).length + data.strikes.filter(hit).length + data.circles.filter(hit).length + data.hl.filter(x => x.sec === loc.sec && x.row === loc.row && (loc.isLabel || x.col === loc.col || x.col === '*')).length;
    if (!n) { toast('이 칸에는 지울 표시가 없습니다'); return; }
    snapshot();
    data.badges.filter(hit).forEach(addOff); data.badges = data.badges.filter(x => !hit(x)); data.strikes = data.strikes.filter(x => !hit(x)); data.circles = data.circles.filter(x => !hit(x));
    data.hl = data.hl.filter(x => !(x.sec === loc.sec && x.row === loc.row && (loc.isLabel || x.col === loc.col || x.col === '*')));
    await saveCustomer(); applyAll(); renderBar();
    toast(`🧽 ${n}개를 지웠습니다 (Ctrl+Z 로 되돌리기)`);
  }
  // ⟋ 사선 옆 자동 금액 — 월납보험료: 3배 · 잔여보험료(갱신형): 100세까지 갱신 때마다 올라 최대 3배가 될 때의 예상액
  const numOf = s0 => { const m = String(s0 || '').replace(/,/g, '').match(/\d+(?:\.\d+)?/); return m ? +m[0] : null; };
  const won = n => Math.round(n).toLocaleString('ko-KR') + '원';
  // 📈 갱신 보험료 계산 — 확장의 '갱신분석'(갱신형 보험료 분석기 analyzer.html)의 computeOne 과 같은 계산
  //   연령대별 인상률(기본값, 현재 보험료 대비 %): 20대 15 · 30대 20 · 40대 35 · 50대 55 · 60대 75 · 70대 95 · 80대 이상 120
  //   첫 갱신 = 계약일부터 갱신 주기마다 돌아오는 다음 날짜, 그 뒤 주기마다. 100세까지.
  const RENEW_PCT = { 20: 15, 30: 20, 40: 35, 50: 55, 60: 75, 70: 95, 80: 120 };
  function renewCalc(p) {
    const age = Math.max(1, Math.round(p.age || 45)), base = p.base || 0, cycle = p.cycle || 20;
    let firstYr;
    const cd = p.contract ? new Date(String(p.contract) + 'T00:00:00') : null;
    if (cd && !isNaN(cd)) { const now = new Date(); const nr = new Date(cd); let g = 0; while (nr <= now && g < 200) { nr.setFullYear(nr.getFullYear() + cycle); g++; } firstYr = Math.max(1, Math.ceil((nr - now) / (365.25 * 86400000))); }
    else firstYr = cycle;
    const firstRenewalAge = age + Math.min(firstYr, cycle);
    const hist = []; let total = 0, monthly = base;
    for (let a = age; a <= 100; a++) {
      const isR = a === firstRenewalAge || (a > firstRenewalAge && (a - firstRenewalAge) % cycle === 0);
      if (isR) { const dec = Math.min(80, Math.max(20, Math.floor(a / 10) * 10)); monthly = Math.round(base * (1 + (RENEW_PCT[dec] || 0) / 100)); }
      total += monthly * 12;
      hist.push({ age: a, premium: monthly, total, isRenewal: a === age || isR });
    }
    return { age, base, total, hist, firstRenewalAge, cycle, firstYr };
  }
  function strikeValue(cell) {
    const table = cell.closest('table'), tr = cell.closest('tr'); if (!table || !tr) return null;
    const { parsed, keys } = scanRoot(cell.closest('[role="dialog"]') || document);
    const pt = parsed.find(x => x.t === table); if (!pt) return null;
    const row = pt.rows.find(x => x.tr === tr); if (!row) return null;
    const j = row.p.prod.indexOf(cell); if (j < 0) return null;
    const lab = nsp(row.p.label);
    const get = (re, orig) => { const r = pt.rows.find(x => re.test(nsp(x.p.label))); const c = r && r.p.prod[j]; return c ? (orig ? originalText(c) : ctext(c).trim()) : ''; };
    // 갱신형 보험인지 + 계산에 쓸 값 (갱신 주기 = 납입기간, 보험 나이, 계약일) — 아니면 이유
    const renewInfo = () => {
      const P = numOf(get(/^월납보험료$/)), renew = get(/^갱신유무$/), nm = get(/^보험명$/);
      if (!P || !/갱신/.test(renew) || /비갱신/.test(renew)) return { none: '갱신형 보험만 갱신 예상액을 계산합니다' };
      if (/운전자/.test(nsp(nm))) return { none: '운전자보험은 갱신 예상액을 붙이지 않습니다' };
      { const rr = covRen.get(nm); if (rr && rr.silRen && !rr.otherRen && !/실손|실비/.test(nsp(nm))) return { none: '실비 특약만 갱신이라 갱신형으로 보지 않습니다' }; }
      const ys = (get(/납입기간/, true).match(/(\d+)\s*년/g) || []).map(x => parseInt(x, 10)); const C = ys.length ? Math.max(...ys) : 0;
      const ageM = (document.body.textContent || '').match(/보험\s*나이\s*(\d{1,3})\s*세/); const A = ageM ? +ageM[1] : null;
      const d = get(/^계약일$/).match(/(\d{4})[-.\/](\d{1,2})[-.\/](\d{1,2})/);
      if (!C || C >= 60 || A == null) return { none: '갱신 주기(납입기간)나 보험 나이를 읽지 못했습니다' };
      return { P, C, A, contract: d ? `${d[1]}-${String(d[2]).padStart(2, '0')}-${String(d[3]).padStart(2, '0')}` : '' };
    };
    if (/^월납보험료$|^보험료$/.test(lab)) {
      const p = numOf(ctext(cell)); if (!p) return null;
      const ri = renewInfo();
      if (ri.none) {   // 비갱신: 지금 보험료보다 20,000~21,000원 낮은 값 (10원 단위)
        const cut = 20000 + Math.floor(Math.random() * 101) * 10;
        return { t: won(Math.max(0, p - cut)), why: `비갱신 · ${cut.toLocaleString('ko-KR')}원 낮춘 값` };
      }
      // 📈 갱신형: 갱신 보험료 분석기와 같은 계산 — 100세까지 갱신 때 가장 높은 월 보험료
      const r = renewCalc({ age: ri.A, base: p, cycle: ri.C, contract: ri.contract });
      const mx = Math.max(p, ...r.hist.filter(h => h.isRenewal).map(h => h.premium));
      return { t: won(mx), why: `갱신 시 최대 월 보험료 (현재 ${Math.round(mx / p * 10) / 10}배 · ${ri.C}년 갱신)` };
    }
    if (/^잔여보험료$/.test(lab)) {
      const rest = numOf(ctext(cell)) || 0;
      const ri = renewInfo();
      if (ri.none) {   // 비갱신: 월 보험료(사선 옆에 넣은 값이 있으면 그 값)로 20년납 했을 때 총액 + 지금 잔여보험료와의 차액
        const P = numOf(get(/^월납보험료$/)); if (!P) return ri;
        const key = keys[j], prRow = pt.rows.find(x => /^월납보험료$/.test(nsp(x.p.label)));
        const sb = prRow && data.badges.find(b => b.byStrike && !b.sub && b.col === key && b.sec === pt.sec && b.row === prRow.p.label);
        const pv = (sb && numOf(sb.t)) || P, v20 = pv * 12 * 20, save = rest - v20;
        return { t: won(v20), why: `월 ${won(pv)} × 20년납`, sub: save > 0 ? `[${won(save)} 절약]` : save < 0 ? `[${won(-save)} 더 냄]` : '' };
      }
      // 📈 잔여보험료 + 앞으로 갱신하며 100세까지 낼 보험료 (갱신 보험료 분석기 '갱신예상안' 기간 합계와 같은 방식)
      const r = renewCalc({ age: ri.A, base: ri.P, cycle: ri.C, contract: ri.contract });
      const pts = r.hist.filter(h => h.isRenewal);
      let fut = 0;
      for (let k = 1; k < pts.length; k++) { const end = k + 1 < pts.length ? pts[k + 1].age : 100; fut += pts[k].premium * 12 * Math.max(0, end - pts[k].age); }
      return { t: won(rest + fut), why: `잔여보험료 + 100세까지 갱신 보험료 (${ri.C}년 갱신)` };
    }
    return null;
  }
  async function toggleStrike(loc, cell) {
    snapshot();
    const same = x => x.sec === loc.sec && x.row === loc.row && x.col === loc.col;
    const i = data.strikes.findIndex(same);
    let msg = '';
    if (i >= 0) { data.strikes.splice(i, 1); data.badges = data.badges.filter(b => !(b.byStrike && same(b))); }
    else {
      data.strikes.push({ sec: loc.sec, row: loc.row, col: loc.col });
      const v = cell ? strikeValue(cell) : null;
      if (v && v.t) {
        data.badges.push({ sec: loc.sec, row: loc.row, col: loc.col, pos: 'a', c: 't-red', t: v.t, byStrike: 1 }); msg = ` · 옆에 ${v.t} (${v.why}) — 두 번 누르면 고치기·색 바꾸기`;
        if (v.sub) { data.badges.push({ sec: loc.sec, row: loc.row, col: loc.col, pos: 'b', c: 't-red', t: v.sub, byStrike: 1, sub: 1 }); msg += ' · 아래 ' + v.sub; }
      }
      else if (cell) {   // 자동 계산할 값이 없으면(갱신형 아님 등) 칸의 금액을 넣어 두고 바로 고치기 창 — 원하는 값으로 바꿔 쓰기
        const n = numOf(ctext(cell));
        data.badges.push({ sec: loc.sec, row: loc.row, col: loc.col, pos: 'a', c: 't-red', t: n ? won(n) : '금액', byStrike: 1 });
        var editIdx = data.badges.length - 1;
        msg = ' · 옆에 들어갈 값을 입력하세요' + (v && v.none ? ` (${v.none})` : '');
      }
    }
    await saveCustomer(); applyAll();
    toast(i >= 0 ? '⟋ 사선을 지웠습니다' : '⟋ 사선을 그었습니다' + msg);
    if (typeof editIdx === 'number') setTimeout(() => {
      const el = document.querySelector('[' + BD + '="' + editIdx + '"]'); if (!el) return;
      const r = el.getBoundingClientRect(); openPop(r.left + r.width / 2, r.bottom, { kind: 'badge', idx: editIdx });
    }, 120);
  }
  async function addBadge(cell, loc, clientX) {
    snapshot();
    const t = customBadge.trim();
    data.badges.push({ sec: loc.sec, row: loc.row, col: loc.col, pos: cellThird(cell, clientX), c: curBadge, t: t || badgeStyle(curBadge).t });
    await saveCustomer(); applyAll(); renderBar();
  }
  // 뱃지 끌어 옮기기 — 놓은 칸에 🧲 붙음(줄 높이에 맞춤). 표 밖에 놓거나 그냥 한 번 누르면 지움.
  let bdDrag = null;
  // 넣은 표시(뱃지·사선·원)는 어떤 도구를 골랐든 누르면 선택, 끌면 옮김 (뱃지는 칸에 자석처럼). 지우기 도구는 누르면 지움
  document.addEventListener('pointerdown', ev => {
    if (ev.button !== 0 || !enabled || !cid || mode === 'erase' || !alive()) return;
    if (ev.composedPath && ev.composedPath().some(n => n && n.hasAttribute && n.hasAttribute('data-tce-ui'))) return;
    let el = ev.target && ev.target.closest && ev.target.closest('[' + BD + ']:not([' + BD + '="auto"])');
    if (!el) {
      const cell = ev.target && ev.target.closest && ev.target.closest('td,th');
      if (!cell || !cell.closest('table')) return;
      el = eraseHit(cell, ev.clientX, ev.clientY, { pad: 0, noHl: true });
      if (!el) {   // TA 자동 뱃지 — 제 칸 안에서 3등분 자리로만 옮김
        const a = Array.prototype.find.call(cell.querySelectorAll('[' + BD + '="auto"][data-tce-aid]'), e => { const q = e.getBoundingClientRect(); return ev.clientX >= q.left && ev.clientX <= q.right && ev.clientY >= q.top && ev.clientY <= q.bottom; });
        if (!a) return;
        ev.preventDefault(); ev.stopPropagation(); ev.stopImmediatePropagation();
        const r = a.getBoundingClientRect();
        bdDrag = { kind: 'a', aid: a.getAttribute('data-tce-aid'), el: a, cell0: cell, sx: ev.clientX, sy: ev.clientY, ox: ev.clientX - r.left, oy: ev.clientY - r.top, moved: false, ghost: null };
        return;
      }
    }
    ev.preventDefault(); ev.stopPropagation(); ev.stopImmediatePropagation();
    const r = el.getBoundingClientRect(), cell0 = el.closest('td,th');
    bdDrag = { kind: el.hasAttribute(BD) ? 'b' : objKey(el)[0], key: objKey(el), idx: el.hasAttribute(BD) ? Number(el.getAttribute(BD)) : -1, el, cell0, loc0: cell0 && locate(cell0),
      sx: ev.clientX, sy: ev.clientY, ox: ev.clientX - r.left, oy: ev.clientY - r.top, moved: false, ghost: null };
  }, true);
  document.addEventListener('pointermove', ev => {
    const d = bdDrag; if (!d) return;
    if (!d.moved && Math.hypot(ev.clientX - d.sx, ev.clientY - d.sy) < 4) return;
    ev.preventDefault();
    if (!d.moved) {
      d.moved = true;
      const r = d.el.getBoundingClientRect();
      d.ghost = d.el.cloneNode(true); d.ghost.removeAttribute(BD); d.ghost.removeAttribute('data-tce-strike'); d.ghost.removeAttribute('data-tce-circle');
      d.ghost.setAttribute('data-tce-ui', '1'); d.ghost.setAttribute('data-tce-ghost', '');
      d.ghost.style.cssText = d.el.style.cssText + `;position:fixed;transform:none;top:0;left:0;width:${r.width}px;height:${r.height}px;pointer-events:none;z-index:2147483646;opacity:.85;` + (d.kind === 'b' || d.kind === 'a' ? 'box-shadow:0 8px 20px rgba(17,24,39,.25);' : '');
      document.documentElement.appendChild(d.ghost);
      d.el.classList.add('tce-drag');
    }
    // 🧲 붙을 자리 미리 보기 — 가로는 손 따라, 세로는 놓일 줄 가운데에 딱
    const x = ev.clientX - d.ox; let y = ev.clientY - d.oy;
    const under = document.elementFromPoint(ev.clientX, ev.clientY);
    const cell = under && under.closest && under.closest('td,th');
    let gx = x;
    if (d.kind === 's' || d.kind === 'c') {   // 사선·원은 손 따라, 놓을 칸 안에서는 세로 가운데
      if (cell && cell.closest('table')) { const cr = cell.getBoundingClientRect(); y = cr.top + cr.height / 2 - d.ghost.offsetHeight / 2; d.ghost.style.opacity = '.9'; } else d.ghost.style.opacity = '.4';
      d.ghost.style.left = x + 'px'; d.ghost.style.top = y + 'px'; return;
    }
    const tc = d.kind === 'a' ? d.cell0 : (cell && cell.closest('table') ? cell : null);   // 자동 뱃지는 제 칸 안에서만
    if (tc) {
      const cr = tc.getBoundingClientRect(), k = cr.width ? tc.offsetWidth / cr.width : 1;
      const cx = Math.max(cr.left + 1, Math.min(cr.right - 1, ev.clientX));
      y = cr.top + cr.height / 2 - d.ghost.offsetHeight / 2; d.ghost.style.opacity = '1';
      gx = cr.left + (thirdLeft(tc, cellThird(tc, cx), d.ghost.offsetWidth * k) + tc.clientLeft) / k;
    } else d.ghost.style.opacity = '.5';
    d.ghost.style.left = gx + 'px'; d.ghost.style.top = y + 'px';
  }, true);
  document.addEventListener('pointerup', async ev => {
    const d = bdDrag; if (!d) return; bdDrag = null;
    dragDoneAt = Date.now();
    ev.preventDefault(); ev.stopPropagation();
    if (d.ghost) d.ghost.remove();
    if (d.el) d.el.classList.remove('tce-drag');
    if (d.kind === 'a') {   // 자동 뱃지 자리 기억 (모든 고객의 같은 보험·같은 줄 — 이 고객 데이터에 저장)
      if (!d.moved) return;
      const cr = d.cell0.getBoundingClientRect();
      snapshot();
      data.autoPos = data.autoPos || {}; data.autoPos[d.aid] = cellThird(d.cell0, Math.max(cr.left + 1, Math.min(cr.right - 1, ev.clientX)));
      await saveCustomer(); applyAll(); toast('🧲 자동 뱃지 자리를 옮겼습니다 (Ctrl+Z 로 되돌리기)'); return;
    }
    if (!d.moved) {   // 한 번 누르면 선택 (뱃지는 두 번 누르면 수정 창)
      if (d.cell0 && d.loc0) selectObj(d.el, d.cell0, d.loc0);
      return;
    }
    if (d.kind === 's' || d.kind === 'c') {   // ⟋ 사선 · ◯ 원 옮기기
      const under = document.elementFromPoint(ev.clientX, ev.clientY);
      const cell = under && under.closest && under.closest('td,th');
      const loc = cell && cell.closest('table') ? locate(cell) : null;
      const o = d.loc0; if (!o) return;
      const same = v => v.sec === o.sec && v.row === o.row && v.col === o.col;
      snapshot();
      if (!loc || !loc.row || loc.isLabel) { await deleteObj(d.key, o); return; }   // 표 밖에 놓으면 지움
      if (d.kind === 's') {
        data.strikes = data.strikes.filter(v => !same(v));
        if (!data.strikes.some(v => v.sec === loc.sec && v.row === loc.row && v.col === loc.col)) data.strikes.push({ sec: loc.sec, row: loc.row, col: loc.col });
        data.badges.forEach(b => { if (b.byStrike && same(b)) Object.assign(b, { sec: loc.sec, row: loc.row, col: loc.col }); });   // 사선 옆 금액도 함께
      } else {
        const w0 = d.key.slice(2), i = data.circles.findIndex(v => same(v) && (v.w || '') === w0);
        if (i >= 0) data.circles[i] = { sec: loc.sec, row: loc.row, col: loc.col, w: wordAt(cell, ev.clientX, ev.clientY) || '' };
      }
      clearSel(); await saveCustomer(); applyAll(); renderBar(); toast(d.kind === 's' ? '⟋ 사선을 옮겼습니다' : '◯ 원을 옮겼습니다'); return;
    }
    const b = data.badges[d.idx];
    if (!b) return;
    const under = document.elementFromPoint(ev.clientX, ev.clientY);
    const cell = under && under.closest && under.closest('td,th');
    const loc = cell && cell.closest('table') ? locate(cell) : null;
    snapshot();
    if (!loc || !loc.row || loc.isLabel) {
      data.badges.splice(d.idx, 1);
      await saveCustomer(); applyAll(); renderBar(); toast(`🏷 표 밖에 놓아서 '${b.t}' 뱃지를 지웠습니다 (Ctrl+Z 로 되돌리기)`); return;
    }
    Object.assign(b, { sec: loc.sec, row: loc.row, col: loc.col, pos: cellThird(cell, ev.clientX) });
    await saveCustomer(); applyAll(); renderBar();
  }, true);

  // ⚙ 경고 조건 창 — 규칙 목록(켜기/끄기·수정·삭제), 새 조건 만들기, 제외 상품
  let wsHost = null, wsRoot = null, wsEdit = null, wsAsk = '';   // wsAsk: 한 번 더 눌러야 하는 버튼   // wsEdit: 고치는 중인 규칙(사본) 또는 null
  function openWarnSettings() { if (wsHost) return; wsHost = document.createElement('div'); wsHost.setAttribute('data-tce-ui', '1');
    wsHost.style.cssText = 'position:fixed;inset:0;z-index:2147483647;'; wsRoot = wsHost.attachShadow({ mode: 'closed' }); document.documentElement.appendChild(wsHost); wsEdit = null; renderWS(); }
  function closeWS() { if (wsHost) wsHost.remove(); wsHost = null; wsRoot = null; wsEdit = null; }
  const escH = x => String(x == null ? '' : x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  function renderWS() {
    if (!wsRoot) return;
    const fieldOpts = (sel, noCov) => WF.filter(F => !(noCov && (F.k === 'cov' || F.k === 'who'))).map(F => `<option value="${F.k}" ${F.k === sel ? 'selected' : ''}>${F.t}</option>`).join('');
    let body;
    if (!wsEdit) {
      body = `<div class="hd"><div><b>⚠ 경고 조건</b><small>모든 고객에 똑같이 적용돼요</small></div><button class="x" data-w="close">✕</button></div>
        <div class="list">${wRules.map((r, i) => `<div class="card ${r.on ? '' : 'off'}">
            <button class="tg ${r.on ? 'sel' : ''}" data-w="tog-${i}" title="켜기/끄기"><s></s></button>
            <div class="ct"><b>${escH(r.name || '이름 없음')}</b><span>${escH(wSummary(r))}</span></div>
            <button class="ib" data-w="edit-${i}" title="수정">✏️</button><button class="ib ${wsAsk === 'del-' + i ? 'ask' : ''}" data-w="del-${i}" title="삭제">${wsAsk === 'del-' + i ? '삭제?' : '🗑'}</button></div>`).join('') || '<div class="empty">조건이 없어요. 아래에서 새로 만들어 보세요.</div>'}</div>
        <button class="add" data-w="new">＋ 새 조건 만들기</button>
        <div class="ex"><label>경고에서 뺄 상품 <small>상품명에 이 낱말이 있으면 경고 안 함 · 쉼표로 구분</small></label><input class="exi" value="${escH(wExcl)}" placeholder="예: 자동차보험, 여행자"></div>
        <div class="ft"><button class="lnk ${wsAsk === 'reset' ? 'ask' : ''}" data-w="reset">${wsAsk === 'reset' ? '한 번 더 누르면 기본값으로' : '기본값으로 되돌리기'}</button><button class="ok" data-w="close">완료</button></div>`;
    } else {
      const r = wsEdit;
      body = `<div class="hd"><div><b>${r.__new ? '＋ 새 조건' : '✏️ 조건 수정'}</b><small>모든 조건이 맞을 때 표시돼요</small></div><button class="x" data-w="cancel">✕</button></div>
        <label>이름</label><input class="nm" value="${escH(r.name)}" placeholder="예: 고액 운전자보험">
        <label>이럴 때</label>
        <div class="conds">${(r.conds || []).map((c, i) => { const F = WF.find(x => x.k === c.f) || WF[0];
          const ops = WOPS[F.kind].map(o => `<option value="${o[0]}" ${o[0] === c.op ? 'selected' : ''}>${o[1]}</option>`).join('');
          const val = F.kind === 'who' ? `<select class="cv" data-i="${i}"><option ${c.v !== '다른 사람' ? 'selected' : ''}>본인</option><option ${c.v === '다른 사람' ? 'selected' : ''}>다른 사람</option></select>`
            : `<input class="cv" data-i="${i}" value="${escH(c.v)}" placeholder="${F.kind === 'num' ? '숫자' : '낱말 (쉼표로 여러 개)'}" ${F.kind === 'num' ? 'inputmode="decimal"' : ''}>`;
          return `<div class="cond"><select class="cf" data-i="${i}">${fieldOpts(c.f)}</select>${val}<select class="co" data-i="${i}" ${F.kind === 'who' ? 'style="display:none"' : ''}>${ops}</select><button class="ib" data-w="cdel-${i}" title="조건 빼기">✕</button></div>`; }).join('')}</div>
        <button class="add sm" data-w="cadd">＋ 조건 더하기</button>
        <label>이렇게 표시</label>
        <div class="seg"><button data-w="show-line" class="${r.show !== 'badge' ? 'sel' : ''}">밑줄 + 경고</button><button data-w="show-badge" class="${r.show === 'badge' ? 'sel' : ''}">뱃지</button></div>
        ${r.show === 'badge' ? `<div class="bd"><input class="bt" value="${escH(r.text)}" placeholder="뱃지 글자 (예: 최대 3배 인상 예정)">
          <div class="r">${BADGES.map(b => `<button class="bc ${r.color === b.k ? 'sel' : ''}" data-w="col-${b.k}" style="background:${b.bg};color:${b.fg};box-shadow:inset 0 0 0 1px ${b.bd}">${b.t}색</button>`).join('')}</div>
          <button class="tgl ${r.count ? 'sel' : ''}" data-w="count"><s></s>경고 상품 개수에 넣기</button>
          <button class="tgl ${r.big ? 'sel' : ''}" data-w="big"><s></s>크게 보이기</button>
          <small class="hint">글자에 <b>{100-나이}</b> → 100−보험나이, <b>{납입년}</b> → 납입기간, <b>{100세총액}</b> → 기납+월납×12×(100−나이)</small></div>` : ''}
        <label>표시할 곳</label>
        <div class="r">${WF.filter(F => F.k !== 'cov' && F.k !== 'who').map(F => `<button class="chip ${(r.at || []).includes(F.k) ? 'sel' : ''}" data-w="at-${F.k}">${F.t.replace(/\(.*\)/, '')}</button>`).join('')}</div>
        ${r.__err ? `<div class="err">⚠ ${escH(r.__err)}</div>` : ''}
        <div class="ft"><button class="lnk" data-w="cancel">취소</button><button class="ok" data-w="save">저장</button></div>`;
    }
    wsRoot.innerHTML = `<style>
      *{box-sizing:border-box} button,input,select{font:inherit}
      .bg{position:fixed;inset:0;background:rgba(15,23,42,.35);backdrop-filter:blur(2px);display:grid;place-items:center;font:14px/1.45 "Pretendard",-apple-system,"Malgun Gothic",sans-serif;color:#1F2330}
      .m{width:min(560px,94vw);max-height:88vh;overflow:auto;background:#fff;border-radius:20px;padding:20px;display:flex;flex-direction:column;gap:10px;box-shadow:0 30px 80px rgba(15,23,42,.35);animation:pin .16s ease}
      @keyframes pin{from{opacity:0;transform:translateY(8px) scale(.98)}to{opacity:1;transform:none}}
      .hd{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:4px}.hd b{font-size:18px;font-weight:800;display:block}.hd small{color:#8A90A2;font-size:12.5px}
      .x{border:0;background:#F4F5F9;border-radius:10px;width:34px;height:34px;cursor:pointer;color:#4B5163}
      .list{display:flex;flex-direction:column;gap:8px}
      .card{display:flex;align-items:center;gap:10px;padding:11px 12px;border-radius:14px;background:#F8F9FC;box-shadow:inset 0 0 0 1px #ECEEF3}
      .card.off{opacity:.55}
      .ct{flex:1;min-width:0}.ct b{display:block;font-weight:800;font-size:14px}.ct span{display:block;font-size:12.5px;color:#6B7280;line-height:1.5}
      .ib{border:0;background:#fff;border-radius:10px;width:34px;height:34px;cursor:pointer;box-shadow:inset 0 0 0 1px #E6E8EF;flex:none}
      .ib:hover{background:#EEF0FF}
      .ib.ask{width:auto;padding:0 10px;color:#fff;background:#E11D2E;font-weight:800;font-size:12px}
      .lnk.ask{color:#E11D2E}
      .tg{border:0;background:transparent;padding:0;cursor:pointer;flex:none}
      .tg s,.tgl s{display:inline-block;text-decoration:none;width:38px;height:22px;border-radius:99px;background:#D1D5DB;position:relative;transition:background .15s;vertical-align:middle}
      .tg s::after,.tgl s::after{content:"";position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.2);transition:left .15s}
      .tg.sel s,.tgl.sel s{background:linear-gradient(135deg,#6366F1,#8B5CF6)}.tg.sel s::after,.tgl.sel s::after{left:19px}
      .tgl{border:0;background:transparent;cursor:pointer;display:flex;align-items:center;gap:8px;font-weight:600;color:#374151;padding:2px 0}
      .add{border:0;border-radius:12px;padding:11px;font-weight:800;color:#4F46E5;background:#EEF0FF;cursor:pointer}
      .add.sm{padding:8px;font-size:13px;align-self:flex-start}
      .empty{color:#8A90A2;text-align:center;padding:16px}
      label{font-weight:800;font-size:13px;color:#374151;margin-top:6px}label small{display:block;font-weight:500;color:#8A90A2;font-size:12px}
      input,select{border:0;border-radius:10px;padding:9px 11px;background:#F4F5F9;box-shadow:inset 0 0 0 1px #E6E8EF;outline:none;min-width:0}
      input:focus,select:focus{box-shadow:inset 0 0 0 1.5px #818CF8;background:#fff}
      .conds{display:flex;flex-direction:column;gap:6px}
      .cond{display:grid;grid-template-columns:150px 1fr 86px 34px;gap:6px;align-items:center}
      .seg{display:flex;background:#F1F2F7;border-radius:12px;padding:3px;gap:2px}
      .seg button{flex:1;border:0;background:transparent;border-radius:9px;padding:8px;font-weight:700;color:#4B5163;cursor:pointer}
      .seg button.sel{background:#fff;color:#4F46E5;box-shadow:0 1px 2px rgba(17,24,39,.08),0 2px 8px rgba(17,24,39,.06)}
      .bd{display:flex;flex-direction:column;gap:8px;background:#FAFAFC;border-radius:12px;padding:10px;box-shadow:inset 0 0 0 1px #EEF0F4}
      .r{display:flex;gap:6px;flex-wrap:wrap}
      .bc{border:0;border-radius:9px;padding:6px 10px;font-weight:800;font-size:12px;cursor:pointer}
      .bc.sel,.chip.sel{outline:2px solid #6366F1;outline-offset:2px}
      .chip{border:0;border-radius:99px;padding:7px 12px;font-weight:700;font-size:12.5px;background:#F4F5F9;color:#374151;cursor:pointer;box-shadow:inset 0 0 0 1px #E6E8EF}
      .chip.sel{background:#EEF0FF;color:#4338CA;outline:none;box-shadow:inset 0 0 0 1.5px #818CF8}
      .hint{color:#8A90A2;font-size:12px}.hint b{color:#4F46E5}
      .err{color:#B42318;background:#FEF3F2;border-radius:10px;padding:8px 11px;font-weight:700;font-size:13px}
      .ex{display:flex;flex-direction:column;gap:6px}
      .ft{display:flex;justify-content:space-between;align-items:center;margin-top:8px}
      .lnk{border:0;background:transparent;color:#8A90A2;font-weight:700;cursor:pointer;padding:8px}
      .ok{border:0;border-radius:12px;padding:10px 22px;font-weight:800;color:#fff;background:linear-gradient(135deg,#6366F1,#8B5CF6);cursor:pointer;box-shadow:0 8px 20px rgba(99,102,241,.35)}
    </style><div class="bg"><div class="m">${body}</div></div>`;
    const bg = wsRoot.querySelector('.bg');
    bg.addEventListener('pointerdown', ev => { if (ev.target === bg) { wsEdit ? (wsEdit = null, renderWS()) : closeWS(); } });
    bg.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Escape') { wsEdit ? (wsEdit = null, renderWS()) : closeWS(); } });
    wsRoot.querySelectorAll('[data-w]').forEach(b => b.addEventListener('click', ev => { ev.stopPropagation(); onWS(b.dataset.w); }));
    const exi = wsRoot.querySelector('.exi'); if (exi) exi.addEventListener('change', () => { wExcl = exi.value; saveWRules(); applyAll(); });
    if (wsEdit) {
      const r = wsEdit;
      const nm = wsRoot.querySelector('.nm'); nm.addEventListener('input', () => { r.name = nm.value; });
      const bt = wsRoot.querySelector('.bt'); if (bt) bt.addEventListener('input', () => { r.text = bt.value; });
      wsRoot.querySelectorAll('.cf').forEach(sel => sel.addEventListener('change', () => { const c = r.conds[+sel.dataset.i]; c.f = sel.value; const F = WF.find(x => x.k === c.f); c.op = WOPS[F.kind][0][0]; c.v = F.kind === 'who' ? '본인' : ''; renderWS(); }));
      wsRoot.querySelectorAll('.co').forEach(sel => sel.addEventListener('change', () => { r.conds[+sel.dataset.i].op = sel.value; }));
      wsRoot.querySelectorAll('.cv').forEach(inp => inp.addEventListener(inp.tagName === 'SELECT' ? 'change' : 'input', () => { r.conds[+inp.dataset.i].v = inp.value; }));
    }
  }
  function onWS(a) {
    if (a === 'close') { closeWS(); return; }
    if (a !== wsAsk) wsAsk = '';
    if (!wsEdit) {
      if (a.startsWith('tog-')) { const r = wRules[+a.slice(4)]; r.on = !r.on; saveWRules(); applyAll(); }
      else if (a.startsWith('edit-')) { const i = +a.slice(5); wsEdit = JSON.parse(JSON.stringify(wRules[i])); wsEdit.__i = i; }
      else if (a.startsWith('del-')) { if (wsAsk !== a) { wsAsk = a; renderWS(); return; } wRules.splice(+a.slice(4), 1); saveWRules(); applyAll(); }
      else if (a === 'new') wsEdit = { __new: true, id: 'u' + Date.now().toString(36), on: true, name: '', conds: [{ f: 'name', op: 'has', v: '' }], show: 'line', at: ['name'], text: '', color: 'warn', count: true };
      else if (a === 'reset') { if (wsAsk !== a) { wsAsk = a; renderWS(); return; } wRules = JSON.parse(JSON.stringify(DEFAULT_WRULES)); wExcl = WEXCL0; saveWRules(); applyAll(); }
      renderWS(); return;
    }
    const r = wsEdit;
    if (a === 'cancel') wsEdit = null;
    else if (a === 'cadd') r.conds.push({ f: 'prem', op: 'ge', v: '' });
    else if (a.startsWith('cdel-')) r.conds.splice(+a.slice(5), 1);
    else if (a === 'show-line') r.show = 'line';
    else if (a === 'show-badge') { r.show = 'badge'; if (!r.text) r.text = r.name || '확인 필요'; if (!r.color) r.color = 'warn'; }
    else if (a.startsWith('col-')) r.color = a.slice(4);
    else if (a === 'count') r.count = !r.count;
    else if (a === 'big') r.big = !r.big;
    else if (a.startsWith('at-')) { const k = a.slice(3); r.at = (r.at || []).includes(k) ? r.at.filter(x => x !== k) : (r.at || []).concat(k); }
    else if (a === 'save') {
      const err = !r.conds.length ? '조건을 하나 이상 넣어 주세요'
        : r.conds.some(c => (WF.find(x => x.k === c.f) || {}).kind !== 'who' && !String(c.v).trim()) ? '비어 있는 조건 값을 채워 주세요'
        : !(r.at || []).length ? '표시할 곳을 하나 이상 골라 주세요'
        : r.show === 'badge' && !String(r.text || '').trim() ? '뱃지 글자를 써 주세요' : '';
      if (err) { r.__err = err; renderWS(); return; }
      delete r.__err;
      if (!String(r.name || '').trim()) r.name = wSummary(r).split(' → ')[0].slice(0, 24);
      const i = r.__i, isNew = r.__new; delete r.__i; delete r.__new;
      if (isNew) wRules.push(r); else wRules[i] = r;
      saveWRules(); applyAll(); wsEdit = null; toast(isNew ? '＋ 새 경고 조건을 만들었습니다' : '✏️ 경고 조건을 고쳤습니다');
    }
    renderWS();
  }

  // ✎ 뱃지·형광펜 수정/삭제 창 — 뱃지 모드에서 뱃지를 누르거나, 어느 모드든 뱃지·형광펜 위에서 오른쪽 클릭
  let popHost = null, popRoot = null, popRef = null;
  function closePop() { if (popHost) popHost.remove(); popHost = null; popRef = null; }
  function hlAt(cell) {
    const loc = locate(cell); if (!loc || !loc.row) return null;
    const col = loc.isLabel ? '*' : loc.col;
    let i = data.hl.findIndex(h => h.sec === loc.sec && h.row === loc.row && h.col === col);
    if (i >= 0) return { loc, src: 'cell', i, color: data.hl[i].color };
    i = data.hl.findIndex(h => h.sec === loc.sec && h.row === loc.row && h.col === '*');
    if (i >= 0) return { loc, src: 'cell', i, color: data.hl[i].color, whole: true };
    i = rules.findIndex(r => r.sec === loc.sec && r.row === loc.row);
    if (i >= 0) return { loc, src: 'rule', i, color: rules[i].color, whole: true };
    return null;
  }
  function openPop(x, y, ref) {
    closePop();
    popRef = ref;
    popHost = document.createElement('div'); popHost.setAttribute('data-tce-ui', '1');
    popHost.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;';
    popRoot = popHost.attachShadow({ mode: 'closed' });
    document.documentElement.appendChild(popHost);
    renderPop(x, y);
  }
  function renderPop(x, y) {
    const ref = popRef; if (!ref || !popRoot) return;
    let body = '';
    if (ref.kind === 'badge') {
      const b = data.badges[ref.idx]; if (!b) { closePop(); return; }
      body = badgeStyle(b.c).txt ? `<div class="h">✏️ 금액 글자 수정</div>
        <div class="r">${BADGES.filter(x => x.txt).map(x => `<button class="sw ${b.c === x.k ? 'sel' : ''}" data-p="c-${x.k}" title="${x.name}" style="width:26px;height:26px;border-radius:50%;border:0;background:${x.fg};box-shadow:${b.c === x.k ? '0 0 0 2px #fff,0 0 0 4px ' + x.fg : 'none'};cursor:pointer"></button>`).join('')}</div>
        <div class="r"><input class="in" maxlength="24" value="${String(b.t || '').replace(/"/g, '&quot;')}" placeholder="예: 450,000원"><button class="ok" data-p="txt">바꾸기</button></div>
        <div class="r"><button class="del" data-p="del">🗑 삭제</button><button class="x" data-p="close">닫기</button></div>`
      : `<div class="h">🏷 뱃지 수정</div>
        <div class="r">${BADGES.filter(x => !x.txt).map(x => `<button class="bdg ${b.c === x.k ? 'sel' : ''}" data-p="c-${x.k}" style="background:${x.bg};color:${x.fg};box-shadow:inset 0 0 0 1px ${x.bd}">${x.t}</button>`).join('')}</div>
        <div class="r"><input class="in" maxlength="12" value="${String(b.t || '').replace(/"/g, '&quot;')}" placeholder="글자"><button class="ok" data-p="txt">바꾸기</button></div>
        <div class="r"><button class="del" data-p="del">🗑 삭제</button><button class="x" data-p="close">닫기</button></div>`;
    } else if (ref.kind === 'warn') {
      body = `<div class="h">⚠ 경고 해제 <small>${String(ref.row).replace(/</g, '&lt;')}</small></div>
        <div class="col">
          <button class="opt" data-p="wo-cell">🔕 이 칸 경고만 해제</button>
          <button class="opt" data-p="wo-all">🔕 이 보험 경고 모두 해제</button>
        </div>
        <div class="r"><button class="x" data-p="close" style="flex:1">닫기</button></div>`;
    } else if (ref.kind === 'diff') {
      const ov = data.diffOv[ref.key];
      const saved = data.diffOv[ref.key]; delete data.diffOv[ref.key];
      const auto = diffKeys().has(ref.key); if (saved) data.diffOv[ref.key] = saved;
      body = `<div class="h">👥 이 보험 분류 <small>자동 판단: ${auto ? '다른 피보험자' : '계약자·피보험자 같음'}</small></div>
        <div class="col">
          <button class="opt ${ov === 'same' ? 'sel' : ''}" data-p="ov-same">🙋 본인 보험으로 (계약자·피보험자 같은 쪽)</button>
          <button class="opt ${ov === 'diff' ? 'sel' : ''}" data-p="ov-diff">👥 다른 피보험자로</button>
          <button class="opt ${!ov ? 'sel' : ''}" data-p="ov-auto">↺ 자동 판단대로</button>
        </div>
        ${data.warnOff[ref.key + '|*'] ? '<button class="opt" data-p="wo-on">⚠ 이 보험 경고 다시 표시</button>'
          : (warnKeys.has(ref.key) ? '<button class="opt" data-p="wo-all">🔕 이 보험 경고 모두 해제</button>' : '')}
        <div class="r"><button class="x" data-p="close" style="flex:1">닫기</button></div>`;
    } else {
      const h = ref.h;
      body = `<div class="h">🖍 형광펜 수정 ${h.src === 'rule' ? '<small>모든 고객 · 줄 전체</small>' : h.whole ? '<small>줄 전체</small>' : ''}</div>
        <div class="r">${COLORS.map(c => `<button class="sw ${h.color === c.k ? 'sel' : ''}" data-p="hc-${c.k}" title="${c.name}" style="background:${c.bg}"></button>`).join('')}</div>
        <div class="r"><button class="del" data-p="del">🗑 삭제</button><button class="x" data-p="close">닫기</button></div>`;
    }
    popRoot.innerHTML = `<style>
      *{box-sizing:border-box}
      .p{position:fixed;left:${Math.min(x, innerWidth - 300)}px;top:${Math.min(y + 12, innerHeight - 190)}px;width:284px;background:#fff;border-radius:14px;padding:12px;display:flex;flex-direction:column;gap:9px;
        font:13px/1.4 "Pretendard",-apple-system,"Malgun Gothic",sans-serif;color:#1F2330;box-shadow:0 18px 44px rgba(17,24,39,.24),inset 0 0 0 1px rgba(17,24,39,.07);animation:pin .12s ease}
      @keyframes pin{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}
      button{font:inherit;cursor:pointer;border:0}
      .h{font-weight:800;font-size:13px}.h small{font-weight:600;color:#8A90A2;margin-left:4px}
      .r{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
      .bdg{border-radius:8px;padding:5px 10px;font-weight:800;font-size:12px}
      .bdg.sel,.sw.sel{outline:2px solid #6366F1;outline-offset:2px}
      .sw{width:28px;height:28px;border-radius:50%;box-shadow:inset 0 0 0 1px rgba(0,0,0,.08)}
      .in{flex:1;min-width:0;border:0;border-radius:9px;padding:7px 10px;font:inherit;background:#F4F5F9;box-shadow:inset 0 0 0 1px #E6E8EF;outline:none}
      .in:focus{box-shadow:inset 0 0 0 1.5px #818CF8;background:#fff}
      .ok{border-radius:9px;padding:7px 12px;font-weight:700;color:#fff;background:linear-gradient(135deg,#6366F1,#8B5CF6)}
      .del{flex:1;border-radius:9px;padding:8px;font-weight:700;color:#B42318;background:#FEF3F2;box-shadow:inset 0 0 0 1px #FDE1DE}
      .x{border-radius:9px;padding:8px 14px;font-weight:700;color:#4B5163;background:#F4F5F9}
      .col{display:flex;flex-direction:column;gap:6px}
      .opt{text-align:left;border-radius:10px;padding:9px 11px;font-weight:700;font-size:12.5px;color:#374151;background:#F7F8FB;box-shadow:inset 0 0 0 1px #ECEEF3}
      .opt:hover{background:#EEF0FF;color:#4338CA}
      .opt.sel{background:#EEF0FF;color:#4338CA;box-shadow:inset 0 0 0 1.5px #818CF8}
    </style><div class="p">${body}</div>`;
    const pp = popRoot.querySelector('.p');
    pp.addEventListener('pointerdown', ev => ev.stopPropagation());
    pp.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Escape') closePop(); if (ev.key === 'Enter' && ev.target.classList.contains('in')) onPop('txt'); });
    popRoot.querySelectorAll('[data-p]').forEach(b => b.addEventListener('click', ev => { ev.stopPropagation(); onPop(b.dataset.p, x, y); }));
  }
  async function onPop(a, x, y) {
    const ref = popRef; if (!ref) return;
    if (a === 'close') { closePop(); return; }
    snapshot();
    if (a.startsWith('wo-')) {
      const k = ref.key;
      if (a === 'wo-cell') data.warnOff[k + '|' + ref.row] = 1;
      else if (a === 'wo-all') data.warnOff[k + '|*'] = 1;
      else if (a === 'wo-on') Object.keys(data.warnOff).forEach(x => { if (x.startsWith(k + '|')) delete data.warnOff[x]; });
      closePop(); await saveCustomer(); applyAll(); renderBar();
      toast(a === 'wo-on' ? '⚠ 이 보험의 경고를 다시 표시합니다' : '🔕 경고를 해제했습니다 (Ctrl+Z 로 되돌리기)');
      return;
    }
    if (ref.kind === 'diff') {
      const v = a.slice(3);
      if (v === 'auto') delete data.diffOv[ref.key]; else data.diffOv[ref.key] = v;
      closePop();
      await saveCustomer(); applyAll(); renderBar();
      if (diffLeft) { autoFixes = 0; replayOrder(); }
      toast(v === 'same' ? '🙋 이 보험을 본인 보험(계약자·피보험자 같은 쪽)으로 정했습니다' : v === 'diff' ? '👥 이 보험을 다른 피보험자로 정했습니다' : '↺ 자동 판단으로 돌렸습니다');
      return;
    }
    if (ref.kind === 'badge') {
      const b = data.badges[ref.idx]; if (!b) { closePop(); return; }
      if (a === 'del') { data.badges.splice(ref.idx, 1); addOff(b); closePop(); toast(`🏷 '${b.t}' 뱃지를 지웠습니다 (Ctrl+Z 로 되돌리기)`); }
      else if (a.startsWith('c-')) { const was = BADGES.some(x => x.t === b.t); b.c = a.slice(2); if (was || !b.t) b.t = badgeStyle(b.c).t; }
      else if (a === 'txt') {
        let v = popRoot.querySelector('.in').value.trim();
        if (badgeStyle(b.c).txt) { if (!v) { closePop(); return; } if (/^[\d,\s]+$/.test(v)) v = Number(v.replace(/[,\s]/g, '')).toLocaleString('ko-KR') + '원'; }   // 숫자만 쓰면 쉼표·원
        b.t = v || badgeStyle(b.c).t; closePop(); toast(badgeStyle(b.c).txt ? '✏️ 금액 글자를 바꿨습니다' : '🏷 뱃지 글자를 바꿨습니다');
      }
    } else {
      const h = ref.h; const list = h.src === 'rule' ? rules : data.hl; const rec = list[h.i];
      if (!rec) { closePop(); return; }
      if (a === 'del') { list.splice(h.i, 1); closePop(); toast(h.src === 'rule' ? `🖍 모든 고객의 '${h.loc.row}' 줄 형광펜을 지웠습니다` : '🖍 형광펜을 지웠습니다 (Ctrl+Z 로 되돌리기)'); }
      else if (a.startsWith('hc-')) { rec.color = h.color = a.slice(3); }
      if (h.src === 'rule') saveRules();
    }
    await saveCustomer(); applyAll(); renderBar();
    if (popRef) renderPop(x, y);
  }
  document.addEventListener('pointerdown', ev => { if (popHost && !(ev.composedPath && ev.composedPath().includes(popHost))) closePop(); }, true);
  document.addEventListener('keydown', ev => { if (popHost && ev.key === 'Escape') closePop(); }, true);
  // 오른쪽 클릭 — 뱃지 또는 형광펜이 있는 칸이면 수정 창 (그 밖엔 브라우저 기본 메뉴 그대로)
  document.addEventListener('contextmenu', ev => {
    if (!enabled || !cid) return;
    const cell = ev.target && ev.target.closest && ev.target.closest('td,th');
    if (!cell || !cell.closest('table')) return;
    // 넣은 표시(뱃지·사선·원·형광펜) 위 오른쪽 클릭 → 바로 삭제
    const hitObj = eraseHit(cell, ev.clientX, ev.clientY, { pad: 2 });
    if (hitObj) { const loc = locate(cell); if (loc) { ev.preventDefault(); ev.stopPropagation(); deleteObj(objKey(hitObj), loc); return; } }
    const tr0 = cell.closest('tr'); const first0 = tr0 && Array.prototype.find.call(tr0.children, c => c.tagName === 'TH');
    const rowName = first0 ? first0.textContent.replace(/\s+/g, '') : '';
    if (/^(계약자\/피보험자|피보험자|계약자)$/.test(rowName) || cell.getAttribute('aria-roledescription') === 'sortable') {
      const loc = locate(cell);
      if (loc && loc.col && loc.col !== '*') { ev.preventDefault(); ev.stopPropagation(); openPop(ev.clientX, ev.clientY, { kind: 'diff', key: loc.col }); return; }
    }
    const bd = Array.prototype.find.call(cell.querySelectorAll('[' + BD + ']:not([' + BD + '="auto"])'), el => { const r = el.getBoundingClientRect(); return ev.clientX >= r.left - 2 && ev.clientX <= r.right + 2 && ev.clientY >= r.top - 2 && ev.clientY <= r.bottom + 2; });
    if (bd) { ev.preventDefault(); ev.stopPropagation(); openPop(ev.clientX, ev.clientY, { kind: 'badge', idx: Number(bd.getAttribute(BD)) }); return; }
    if (warnCells.has(cell)) {
      const loc = locate(cell);
      if (loc && loc.col && loc.col !== '*') { ev.preventDefault(); ev.stopPropagation(); openPop(ev.clientX, ev.clientY, { kind: 'warn', key: loc.col, row: loc.row }); return; }
    }
    const h = hlAt(cell);
    if (h) { ev.preventDefault(); ev.stopPropagation(); openPop(ev.clientX, ev.clientY, { kind: 'hl', h }); }
  }, true);

  // 🖍 형광펜 드래그 — 누른 채로 끌면 지나간 네모 영역의 칸이 한 번에 칠해짐 (지우개면 한 번에 지움)
  let drag = null, dragDoneAt = 0, dragHost = null, dragBox = null;
  function dragCellAt(x, y) {
    const el = document.elementFromPoint(x, y);
    const c = el && el.closest && el.closest('td,th');
    return c && drag && c.closest('table') === drag.table ? c : null;
  }
  function dragCells() {
    const a = drag.start.getBoundingClientRect(), b = drag.cur.getBoundingClientRect();
    const L = Math.min(a.left, b.left) + 1, R = Math.max(a.right, b.right) - 1, T = Math.min(a.top, b.top) + 1, B = Math.max(a.bottom, b.bottom) - 1;
    const out = [];
    drag.table.querySelectorAll('td,th').forEach(c => {
      if (c.closest('table') !== drag.table) return;
      const r = c.getBoundingClientRect();
      if (r.width > 0 && r.left < R && r.right > L && r.top < B && r.bottom > T) out.push(c);
    });
    return { out, L, R, T, B };
  }
  function drawDrag() {
    if (!dragHost) {
      dragHost = document.createElement('div'); dragHost.setAttribute('data-tce-ui', '1');
      dragHost.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;z-index:2147483643;pointer-events:none;';
      dragBox = document.createElement('div'); dragHost.appendChild(dragBox);
    }
    if (!dragHost.isConnected) document.documentElement.appendChild(dragHost);
    const { L, R, T, B } = dragCells();
    const c = COLORS.find(x => x.k === curColor);
    dragBox.style.cssText = `position:fixed;left:${L - 1}px;top:${T - 1}px;width:${R - L + 2}px;height:${B - T + 2}px;border-radius:3px;`
      + (c ? `background:${c.bg};mix-blend-mode:multiply;` : 'background:rgba(255,255,255,.5);') + 'box-shadow:0 0 0 2px rgba(99,102,241,.75);';
  }
  function endDrag() { if (dragHost) dragHost.remove(); drag = null; }
  // (pointerdown 을 막으면 mouse* 이벤트가 안 오므로 pointer 이벤트로 처리)
  document.addEventListener('pointerdown', ev => {
    if (ev.button !== 0 || !ev.isPrimary || !enabled || mode !== 'hl' || !cid) return;
    if (ev.composedPath && ev.composedPath().includes(barHost)) return;
    const cell = ev.target.closest && ev.target.closest('td,th');
    if (!cell || !cell.closest('table') || passThrough(ev, cell)) return;
    drag = { table: cell.closest('table'), start: cell, cur: cell, moved: false };
  }, true);
  document.addEventListener('pointermove', ev => {
    if (!drag) return;
    if (!(ev.buttons & 1)) { endDrag(); return; }
    const c = dragCellAt(ev.clientX, ev.clientY);
    if (c && c !== drag.cur) { drag.cur = c; drag.moved = true; }
    if (drag.moved) { ev.preventDefault(); drawDrag(); }
  }, true);
  document.addEventListener('pointerup', async ev => {
    if (!drag) return;
    const d = drag; const moved = d.moved && d.cur !== d.start;
    const cells = moved ? dragCells().out : [];
    endDrag();
    if (!moved) return;                                  // 한 칸만 눌렀으면 평소처럼 click 이 처리
    dragDoneAt = Date.now();
    ev.preventDefault(); ev.stopPropagation();
    const locs = cells.map(locate).filter(l => l && l.row);
    if (!locs.length) return;
    snapshot();
    const color = curColor; let n = 0;
    const seen = new Set();
    for (const loc of locs) {
      if (scope === 'all') {
        const k = loc.sec + '|' + loc.row; if (seen.has(k)) continue; seen.add(k);
        const i = rules.findIndex(r => r.sec === loc.sec && r.row === loc.row);
        if (color === 'x') { if (i >= 0) { rules.splice(i, 1); n++; } }
        else if (i >= 0) { rules[i].color = color; n++; } else { rules.push({ sec: loc.sec, row: loc.row, color }); n++; }
      } else {
        const col = loc.isLabel ? '*' : loc.col;
        const i = data.hl.findIndex(h => h.sec === loc.sec && h.row === loc.row && h.col === col);
        if (color === 'x') { if (i >= 0) { data.hl.splice(i, 1); n++; } }
        else if (i >= 0) { data.hl[i].color = color; n++; } else { data.hl.push({ sec: loc.sec, row: loc.row, col, color }); n++; }
      }
    }
    if (scope === 'all') saveRules(); else await saveCustomer();
    applyAll(); renderBar();
    toast(color === 'x' ? `🧽 ${n}칸 형광펜을 지웠습니다` : `🖍 ${n}칸을 칠했습니다${scope === 'all' ? ' (모든 고객, 줄 단위)' : ''}`);
  }, true);
  window.addEventListener('blur', endDrag);
  document.addEventListener('pointercancel', endDrag, true);

  document.addEventListener('click', onClick, true);
  ['pointerdown', 'keydown', 'dragstart'].forEach(t => document.addEventListener(t, ev => {
    if (replaying || !ev.isTrusted) return;
    const h = ev.target && ev.target.closest && ev.target.closest('[aria-roledescription="sortable"]');
    if (h) userTouchAt = Date.now();
  }, true));
  ['pointermove', 'pointerup'].forEach(t => document.addEventListener(t, () => { if (userTouchAt && Date.now() - userTouchAt < 6000) userTouchAt = Date.now(); }, true));
  ['pointerdown', 'mousedown', 'keydown'].forEach(t => document.addEventListener(t, ev => {
    if (t === 'keydown') {
      if (!enabled || !cid || edBox || wsHost || !(ev.ctrlKey || ev.metaKey) || ev.altKey || !ev.key) return;
      // CRM 입력칸(메모 등)에서 쓰는 Ctrl+Z 는 그대로 둔다
      const tg = ev.composedPath ? ev.composedPath()[0] : ev.target;
      if (tg && tg.nodeType === 1 && (tg.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName))) return;
      const k = ev.key.toLowerCase();
      if (k === 'z' && !ev.shiftKey) { ev.preventDefault(); ev.stopPropagation(); doUndo(); }
      else if ((k === 'z' && ev.shiftKey) || (k === 'y' && !ev.shiftKey)) { ev.preventDefault(); ev.stopPropagation(); doRedo(); }
      return;
    }
    swallow(ev);
  }, true));
  new MutationObserver(muts => {
    if (applying) return;
    const ours = n => n.nodeType === 1 && (n.hasAttribute('data-tce-hl') || n.hasAttribute('data-tce-ui') || n.hasAttribute('data-tce-unit') || n.hasAttribute('data-tce-bd') || n.hasAttribute('data-tce-warn') || n.hasAttribute('data-tce-strike'));
    if (muts.every(m => (m.target && m.target.closest && m.target.closest('[data-tce-ui],[data-tce-hl]')) ||
      (m.type === 'childList' && Array.prototype.every.call(m.addedNodes, ours) && Array.prototype.every.call(m.removedNodes, ours)))) return;
    scheduleApply();
  }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });   // CRM이 글자만 바꿔도 다시 입힘
  setInterval(() => { if (!document.hidden) onRoute(); }, 700);
  try {
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area !== 'local') return;
      if (ch.anno_enabled) { enabled = ch.anno_enabled.newValue !== false; if (!enabled) mode = ''; applyAll(); renderBar(); }
      if (ch.anno_rules) { rules = ch.anno_rules.newValue || []; applyAll(); }
    });
  } catch (e) {}
  onRoute();
})();
