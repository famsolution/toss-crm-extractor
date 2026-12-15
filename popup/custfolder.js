// ═══════════════════════════════════════════════════════════════════
// 📂 고객 폴더 자동 만들기 (요청 2026-12-09)
//   · 고객을 새로 등록하면(👤 고객 탭 [＋ 새 고객] 저장 · 토스 CRM [고객등록] 버튼) 내가 고른 폴더 안에
//     "261209 홍길동님(83)" 처럼  오늘날짜(YYMMDD) + 이름 + 님 + (생년 뒤 2자리)  폴더를 만든다.
//   · 생년을 모르면 "261209 홍길동님". 같은 이름·생년 폴더가 이미 있으면 새로 만들지 않는다.
//   · 폴더는 👤 고객 탭 위쪽 [📂 고객 폴더] 에서 한 번 고른다(원드라이브·구글드라이브 폴더도 됨).
//   · 폴더 이름만 만든다 — 고객 정보(전화·주민번호 등)는 폴더에 쓰지 않는다.
// ═══════════════════════════════════════════════════════════════════
const CF_DONE_KEY = 'custfolder_done';   // { 고객 id: 만든 폴더 이름 }

function _cfDb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('tce_sync', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('h');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function _cfHandle(set) {
  const db = await _cfDb();
  return new Promise((res, rej) => {
    const tx = db.transaction('h', set === undefined ? 'readonly' : 'readwrite');
    const st = tx.objectStore('h');
    const q = set === undefined ? st.get('custdir') : (set === null ? st.delete('custdir') : st.put(set, 'custdir'));
    q.onsuccess = () => res(set === undefined ? q.result || null : true); q.onerror = () => rej(q.error);
  });
}
function _cfStore(get, obj) {
  return new Promise(r => { try { obj ? chrome.storage.local.set(obj, () => r()) : chrome.storage.local.get(get, v => r(v || {})); } catch (e) { r({}); } });
}
async function _cfPerm(h, ask) {
  const o = { mode: 'readwrite' };
  try {
    if ((await h.queryPermission(o)) === 'granted') return true;
    if (ask && (await h.requestPermission(o)) === 'granted') return true;
  } catch (e) {}
  return false;
}

// 생년 뒤 2자리 — 생년월일(830101 / 1983-01-01 / 19830101) 또는 주민등록번호 앞자리에서
function _cfBirthYY(c) {
  const d = String((c && c['생년월일']) || '').replace(/\D/g, '');
  if (d.length >= 8) return d.slice(2, 4);
  if (d.length >= 6 || d.length === 2) return d.slice(0, 2);
  const r = String((c && c['주민등록번호']) || '').replace(/\D/g, '');
  if (r.length >= 6) return r.slice(0, 2);
  return '';
}
function _cfToday() { const d = new Date(), p = n => String(n).padStart(2, '0'); return String(d.getFullYear()).slice(2) + p(d.getMonth() + 1) + p(d.getDate()); }
function _cfClean(s) { return String(s || '').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim(); }
function cfFolderName(c) {
  const yy = _cfBirthYY(c);
  return _cfClean(`${_cfToday()} ${c['고객명']}님${yy ? `(${yy})` : ''}`);
}

async function cfPickFolder() {
  if (!window.showDirectoryPicker) { await showAlert('이 크롬에서는 폴더 고르기를 쓸 수 없습니다. 크롬을 최신으로 업데이트해 주세요.'); return; }
  let h;
  try { h = await window.showDirectoryPicker({ id: 'tce-custdir', mode: 'readwrite' }); }
  catch (e) { return; }   // 취소
  if (!(await _cfPerm(h, true))) { await showAlert('폴더에 쓰기 권한을 주지 않아 연결하지 못했습니다.'); return; }
  await _cfHandle(h);
  cfRenderBtn();
  showToast(`📂 고객 폴더를 '${h.name}' 로 정했습니다 — 새 고객을 등록하면 이 안에 폴더가 생깁니다`);
}

async function cfRenderBtn() {
  const b = document.getElementById('cuFolderBtn'); if (!b) return;
  let h = null; try { h = await _cfHandle(); } catch (e) {}
  b.textContent = h ? `📂 고객 폴더: ${h.name}` : '📂 고객 폴더 정하기';
  b.title = h ? '새 고객을 등록하면 이 폴더 안에 "261209 홍길동님(83)" 폴더가 생깁니다 — 눌러서 다른 폴더로 바꾸기' : '새 고객을 등록할 때 날짜·이름 폴더를 만들 위치를 고릅니다';
}

// 고객 폴더 만들기 — 이미 만들었거나(같은 고객) 같은 이름·생년 폴더가 있으면 건너뜀
async function cfEnsureFolder(c, opt) {
  if (!c || !c['고객명']) return null;
  let h = null; try { h = await _cfHandle(); } catch (e) {}
  if (!h) return null;   // 폴더를 아직 안 정함 — 조용히 넘어감
  const done = (await _cfStore([CF_DONE_KEY]))[CF_DONE_KEY] || {};
  if (c.id && done[c.id]) return null;
  if (!(await _cfPerm(h, false))) {
    // 크롬을 다시 켜면 권한이 꺼짐 — 한 번 물어서(누르는 순간 권한 다시 받음) 만든다
    const ok = await showConfirm(`'${c['고객명']}' 고객 폴더를 만들려면 '${h.name}' 폴더 사용 허락이 한 번 더 필요합니다.\n[확인] 을 누르면 허락 창이 뜹니다.`, '📂 고객 폴더');
    if (!ok || !(await _cfPerm(h, true))) { showToast('📂 고객 폴더는 만들지 않았습니다 (폴더 권한 없음)'); return null; }
  }
  const name = cfFolderName(c);
  const tail = name.replace(/^\d{6}\s+/, '');   // "홍길동님(83)"
  try {
    for await (const [n, e] of h.entries()) {
      if (e.kind === 'directory' && n.replace(/^\d{6}\s+/, '') === tail) {
        if (c.id) { done[c.id] = n; await _cfStore(null, { [CF_DONE_KEY]: done }); }
        if (!(opt && opt.quiet)) showToast(`📂 이미 '${n}' 폴더가 있어 새로 만들지 않았습니다`);
        return n;
      }
    }
    await h.getDirectoryHandle(name, { create: true });
    if (c.id) { done[c.id] = name; await _cfStore(null, { [CF_DONE_KEY]: done }); }
    showToast(`📂 '${h.name}/${name}' 폴더를 만들었습니다`);
    return name;
  } catch (e) {
    showToast('📂 고객 폴더를 만들지 못했습니다: ' + (e.message || e));
    return null;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const b = document.getElementById('cuFolderBtn');
  if (b) b.addEventListener('click', cfPickFolder);
  cfRenderBtn();
});
// 👤 고객 탭에서 새 고객을 저장하면 (등록일 = 수정일 인 첫 저장)
document.addEventListener('cu-saved', e => {
  const c = e.detail;
  if (c && c['등록일'] && c['등록일'] === c['수정일']) cfEnsureFolder(c);
});
