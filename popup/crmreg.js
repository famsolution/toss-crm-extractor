// ═════════════════════════════════════════════════════════════════
// 👤 토스 CRM [고객등록] / [정보 업데이트] 받기 (content/crm-regbtn.js → background → 여기, 사용자 요청 2026-12-07)
//   [고객등록]
//     1) 같은 이름의 고객 중 '다음 상담 예약'(캘린더 상담 일정에서 들어온 것 포함)이 지금과 가장 가까운 기록을 찾아
//        CRM 정보(연락처·생년월일 등)를 합친다. 예약이 있는 같은 이름 고객이 없으면 기존 규칙(cuImportExtracted)대로.
//     2) 전화번호를 구글 주소록에 등록(워크스페이스 주소록 연동, popup/gcontacts.js) — 이미 있으면 그대로.
//     3) 그 고객 입력 화면을 열어 상담내용(메모 → 웹 상담이력)·건강상태를 바로 입력.
//   [정보 업데이트]
//     '가입 설계 요청 정보' 칸들을 이미 등록된 그 고객 기록에 넣는다
//     (아는 칸은 그 칸에, 나머지는 '가입 설계 요청 정보' 칸과 메모(상담이력)에 날짜와 함께).
//   · 받은 값은 chrome.storage.session 'crmreg_pending' 에서 한 번 꺼내고 바로 지운다. 금고가 잠겨 있으면 PIN 후 이어서.
// ═════════════════════════════════════════════════════════════════
const CRMREG_KEY = 'crmreg_pending';
let _crBusy = false, _crWaiting = null;

const _crNameKey = s => String(s || '').replace(/\s+/g, '');
const _crToday = () => { const d = new Date(Date.now() + 9 * 3600e3); return d.toISOString().slice(0, 10); };
function _crApptTime(c) {
  const s = String(c['다음예약일시'] || '').replace('T', ' ').trim();
  const m = s.match(/^(\d{4}-\d{2}-\d{2})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (!m) return NaN;
  return Date.parse(m[1] + 'T' + (m[2] ? m[2].padStart(2, '0') + ':' + m[3] : '00:00') + ':00+09:00');
}
// 같은 이름 · 예약이 지금과 가장 가까운 고객
function _crNearestScheduled(name) {
  const now = Date.now(), key = _crNameKey(name);
  let best = null, bestD = Infinity;
  (_cuList || []).forEach(c => {
    if (_crNameKey(c['고객명']) !== key) return;
    const t = _crApptTime(c); if (isNaN(t)) return;
    const d = Math.abs(t - now);
    if (d < bestD) { bestD = d; best = c; }
  });
  return best;
}
// 정보 업데이트 대상: CRM 고객번호로 등록된 고객 → 없으면 같은 이름 중 예약이 가까운/최근 고친 고객
function _crFindRegistered(crmId, name) {
  if (crmId) { const hit = (_cuList || []).find(c => String(c['CRM고객번호'] || '') === String(crmId)); if (hit) return hit; }
  const near = _crNearestScheduled(name); if (near) return near;
  const same = (_cuList || []).filter(c => _crNameKey(c['고객명']) === _crNameKey(name))
    .sort((a, b) => String(b['수정일'] || '').localeCompare(String(a['수정일'] || '')));
  return same[0] || null;
}
// CRM 값 합치기 (마스킹 값으로 온전한 값을 덮지 않음)
function _crMerge(target, picked) {
  const masked = [];
  Object.keys(picked).forEach(k => {
    const v = picked[k];
    if (_cuIsMasked(v)) { if (String(target[k] || '').trim()) return; masked.push(k); }
    target[k] = v;
  });
  return masked;
}
// 가입 설계 요청 정보 → 아는 칸은 그 칸에, 전체는 '가입설계요청' 칸 + 메모(상담이력)에 날짜와 함께
const CR_PLAN_MAP = { '직업': '직업', '하는일': '하는일', '하는 일': '하는일', '운전여부': '운전여부', '운전 여부': '운전여부', '키': '키', '몸무게': '몸무게', '이메일': '이메일', '주소': '주소', '통신사': '통신사', '연락처': '연락처', '생년월일': '생년월일' };
function _crApplyPlan(target, plan) {
  if (!Array.isArray(plan) || !plan.length) return 0;
  plan.forEach(p => {
    const f = CR_PLAN_MAP[_crNameKey(p.label)] || CR_PLAN_MAP[String(p.label || '').trim()];
    if (!f) return;
    let v = String(p.value || '').trim();
    if (f === '키' || f === '몸무게') v = v.replace(/[^\d.]/g, '');
    if (v && !_cuIsMasked(v)) target[f] = v;
  });
  const text = plan.map(p => `${p.label}: ${p.value}`).join('\n');
  const changed = String(target['가입설계요청'] || '') !== text;
  target['가입설계요청'] = text;
  if (changed) {
    const block = `[가입 설계 요청 ${_crToday()}]\n` + text;
    const memo = String(target['메모'] || '');
    if (memo.indexOf(text) < 0) target['메모'] = block + (memo ? '\n\n' + memo : '');   // 새 내용을 위에 (웹 상담이력과 같은 방향)
  }
  return plan.length;
}
async function _crContacts(c) {
  if (typeof gcSyncOne !== 'function') return '';
  const digits = String(c['연락처'] || '').replace(/\D/g, '');
  if (digits.length < 9 || _cuIsMasked(c['연락처'])) return '📇 전화번호가 없거나 가려져 있어 주소록은 건너뜀';
  try {
    const res = await gcSyncOne(c);
    if (res.status === 'nolink') return '📇 구글 주소록이 연결되어 있지 않음 — 워크스페이스 🔗 Google 에서 [📇 주소록 연동]';
    if (res.status === 'error') return '📇 주소록 등록 실패: ' + res.error;
    if (typeof _gcSaveResource === 'function') await _gcSaveResource(c, res);
    return res.status === 'matched' ? '📇 같은 번호 연락처가 이미 있어 그대로 둠' : res.status === 'linked' ? '📇 이미 주소록에 있음' : '📇 구글 주소록에 등록함';
  } catch (e) { return '📇 주소록 등록 실패: ' + (e.message || e); }
}

async function _crRun(p) {
  if (!p || !p.customer) return;
  if (typeof _cuShowTab === 'function') _cuShowTab();
  if (!vaultIsUnlocked()) {
    _crWaiting = p;
    const ok = await vaultAskPin(`토스 CRM 의 '${p.customer['고객명'] || '고객'}' 을(를) ${p.mode === 'update' ? '업데이트' : '등록'}하려면 PIN 이 필요합니다.`);
    if (!ok) { _crWaiting = null; showToast('등록하지 않았습니다 (PIN 입력 취소)'); }
    return;   // 열리면 vault-unlocked 에서 이어서
  }
  if (typeof cuLoad === 'function') await cuLoad();
  const picked = _cuPickExtracted(p.customer);
  const name = picked['고객명'];
  if (!name) { await showAlert('고객명을 찾지 못했습니다. CRM 고객정보 화면에서 다시 눌러 주세요.', '👤 고객등록'); return; }
  const before = _cuList.slice();
  let target = null, how = '', masked = [];

  if (p.mode === 'update') {
    const hit = _crFindRegistered(p.crmId, name);
    if (!hit) { showToast(`'${name}' 은(는) 아직 등록되지 않아 먼저 고객등록 합니다`); p = Object.assign({}, p, { mode: 'register' }); }
    else {
      target = Object.assign({}, hit);
      const n = _crApplyPlan(target, p.plan);
      if (p.crmId) target['CRM고객번호'] = p.crmId;
      target['수정일'] = _cuNow();
      _cuList[_cuList.indexOf(hit)] = target;
      try { await _cuPersist(); } catch (e) { _cuList = before; await showAlert('저장 실패: ' + (e.message || e)); return; }
      showToast(`🔄 '${name}' 에 가입 설계 요청 정보 ${n}칸을 넣었습니다`);
      cuOpenForm(target);
      return;
    }
  }

  // ── 고객등록 ──
  const near = _crNearestScheduled(name);
  if (near) {
    target = Object.assign({}, near);
    masked = _crMerge(target, picked);
    how = `📅 상담 예약(${String(near['다음예약일시'] || '').replace('T', ' ').slice(0, 16)}) 고객에 합침`;
    target['수정일'] = _cuNow();
    if (!target['등록일']) target['등록일'] = target['수정일'];
    if (p.crmId) target['CRM고객번호'] = p.crmId;
    if (p.plan && p.plan.length) _crApplyPlan(target, p.plan);
    _cuList[_cuList.indexOf(near)] = target;
    try { await _cuPersist(); } catch (e) { _cuList = before; await showAlert('저장 실패: ' + (e.message || e)); return; }
  } else {
    target = await cuImportExtracted(Object.assign({ __picked: true }, picked), { quiet: true });
    if (!target) return;
    how = '예약이 있는 같은 이름 고객이 없어 기존 규칙으로 저장';
    let dirty = false;
    if (p.crmId && target['CRM고객번호'] !== p.crmId) { target['CRM고객번호'] = p.crmId; dirty = true; }
    if (p.plan && p.plan.length) { _crApplyPlan(target, p.plan); dirty = true; }
    if (dirty) { const i = _cuList.findIndex(c => c.id === target.id); if (i >= 0) _cuList[i] = target; try { await _cuPersist(); } catch (e) {} }
  }
  const gc = await _crContacts(target);
  try { if (typeof cfEnsureFolder === 'function') await cfEnsureFolder(target, { quiet: true }); } catch (e) {}   // 📂 '261209 홍길동님(83)' 고객 폴더
  try { cuRenderList(); } catch (e) {}
  cuOpenForm(target);
  showToast(`👤 '${name}' 등록 — ${how}${gc ? ' · ' + gc : ''}${masked.length ? ' · ⚠ 가려진 값: ' + masked.join(', ') : ''}\n상담내용(메모)·건강상태를 입력하고 💾 저장하세요`);
}

async function crmRegCheck() {
  if (_crBusy) return;
  let p = null;
  try { p = (await chrome.storage.session.get(CRMREG_KEY))[CRMREG_KEY]; } catch (e) { return; }
  if (!p) return;
  try { await chrome.storage.session.remove(CRMREG_KEY); } catch (e) {}
  if (p.at && Date.now() - p.at > 10 * 60e3) return;   // 10분 넘게 묵은 요청은 버림
  _crBusy = true;
  try { await _crRun(p); }
  catch (e) { await showAlert('CRM 고객등록 실패: ' + (e.message || e), '👤 고객등록'); }
  finally { _crBusy = false; }
}

// 고객 창(solo)·크게 보기에서만 받는다 (작은 팝업이 먼저 가져가지 않도록)
if (/[?&](solo|full)=1\b/.test(location.search) && !/[?&]embed=1\b/.test(location.search)) {   // PC 워크스페이스 안에 끼운 화면(embed)은 제외
  document.addEventListener('DOMContentLoaded', () => setTimeout(crmRegCheck, 600));
  try { chrome.storage.onChanged.addListener((ch, area) => { if (area === 'session' && ch[CRMREG_KEY] && ch[CRMREG_KEY].newValue) crmRegCheck(); }); } catch (e) {}
  document.addEventListener('vault-unlocked', () => {
    if (!_crWaiting) return;
    const p = _crWaiting; _crWaiting = null;
    setTimeout(async () => { _crBusy = true; try { await _crRun(p); } catch (e) { await showAlert('CRM 고객등록 실패: ' + (e.message || e), '👤 고객등록'); } finally { _crBusy = false; } }, 400);
  });
}

// 💾 고객 창에서 고객을 저장하면(상담내용·건강상태 포함) 곧바로 웹 워크스페이스와 맞추도록 백그라운드에 요청
//   (popup.html 에는 고객 동기화 코드가 없어 1분 주기까지 기다렸다 — 사용자 요청 2026-12-07)
//   PC 워크스페이스(workspace.html)는 custsync.js 를 직접 실행하므로 요청하지 않는다.
if (typeof cusSync !== 'function') {
  let _crSyncT = null;
  document.addEventListener('vault-changed', e => {
    if (!e.detail || e.detail.name !== 'customers') return;
    clearTimeout(_crSyncT);
    _crSyncT = setTimeout(() => { try { chrome.runtime.sendMessage({ action: 'custSyncNow' }, () => { void chrome.runtime.lastError; }); } catch (er) {} }, 1200);
  });
}
