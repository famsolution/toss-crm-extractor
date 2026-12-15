// ═════════════════════════════════════════════════════════════════
// 👤 토스 CRM 고객정보 화면 버튼 (사용자 요청 2026-12-07)
//   · '기본정보' 제목 옆 [👤 고객등록] — 화면의 고객정보를 읽어 확장 고객 창으로 보낸다.
//       확장 창이: 같은 이름 고객 중 상담 예약이 지금과 가장 가까운 기록(캘린더 일정에서 들어온 고객)에 합치고,
//       전화번호를 구글 주소록에 등록한 뒤, 상담내용(메모)·건강상태 입력 화면을 연다.
//   · '가입 설계 요청 정보' 에 값이 있으면 그 제목 옆 [🔄 정보 업데이트] — 그 칸들을 이미 등록된 고객 기록에 넣는다.
//   · 이 화면에는 저장하지 않는다. 읽은 값은 background → chrome.storage.session(잠깐) → 확장 창(PIN 금고)으로만 간다.
//   · 확장 로그인·관리자 승인(extAuthOK) 전에는 버튼을 띄우지 않는다.
//   의존: content/customer.js 의 extractCustomerData
// ═════════════════════════════════════════════════════════════════
(function () {
  if (window.__sdhCrmRegBtn) return;
  window.__sdhCrmRegBtn = true;
  if (location.hostname !== 'crm.tossinsu.com') return;

  const norm = s => String(s || '').replace(/👤\s*고객등록|🔄\s*정보\s*업데이트|읽는\s*중…/g, '').replace(/\s+/g, '');
  const isCustomerPage = () => /\/customers\/\d+/.test(location.pathname) || (/Insu\s*No\./.test(document.body ? document.body.innerText.slice(0, 20000) : '') && !!findHeading(H_BASIC));
  const H_BASIC = ['기본정보'];
  const H_PLAN = ['가입설계요청정보', '가입설계요청'];

  // 제목 요소 찾기: 글자가 딱 그 제목인 가장 안쪽 요소
  const visible = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  function findHeading(names) {
    const els = document.querySelectorAll('h1,h2,h3,h4,h5,h6,strong,b,span,p,div,dt,legend');
    const hits = [];
    for (const el of els) {
      if (el.closest('#__sdhCrmRegToast') || el.closest('#__sdhCrmRegFloat') || (el.dataset && el.dataset.sdhBtn)) continue;
      const t = norm(el.textContent);
      if (!t || t.length > 20) continue;
      if (!names.some(n => t === n)) continue;
      if ([...el.children].some(ch => !(ch.dataset && ch.dataset.sdhBtn) && names.some(n => norm(ch.textContent) === n))) continue;   // 더 안쪽 요소가 있음
      if (el.closest('table')) continue;   // 표 안의 같은 글자(머리칸)는 제목이 아님
      if (!visible(el)) continue;           // 숨은 탭·메뉴의 같은 글자 제외
      hits.push(el);
    }
    return hits[0] || null;
  }

  // 제목 아래 영역의 '라벨: 값' 들 (th/td, aria-label 셀, dt/dd)
  function sectionPairs(head, stopNames) {
    if (!head) return [];
    let box = head;
    for (let i = 0; i < 6 && box.parentElement; i++) {
      box = box.parentElement;
      if (box.querySelector('td, dd, [aria-label][role="cell"]')) break;
    }
    // 다른 섹션 제목이 같이 들어 있으면 범위를 좁힘
    const others = stopNames.map(n => findHeadingIn(box, n)).filter(Boolean);
    const pairs = [], seen = new Set();
    const add = (k, v) => {
      k = String(k || '').trim(); v = String(v || '').replace(/\s+\n/g, '\n').trim();
      if (!k || !v || v === '-' || k === v || seen.has(k)) return;
      seen.add(k); pairs.push({ label: k, value: v });
    };
    const after = (x, y) => !!(x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING);   // y 가 x 뒤에 있음
    // 이 제목 '아래' 에 있고, 그 사이에 다른 섹션 제목이 끼지 않은 칸만
    const inThis = el => after(head, el) && !others.some(o => o && o !== head && after(head, o) && after(o, el));
    box.querySelectorAll('td[aria-label], [role="cell"][aria-label]').forEach(td => { if (inThis(td)) add(td.getAttribute('aria-label'), td.innerText); });
    box.querySelectorAll('tr').forEach(tr => {
      if (!inThis(tr)) return;
      const cells = [...tr.children];
      for (let i = 0; i + 1 < cells.length; i++) if (cells[i].tagName === 'TH' && cells[i + 1].tagName === 'TD') add(cells[i].innerText, cells[i + 1].innerText);
    });
    box.querySelectorAll('dt').forEach(dt => { if (inThis(dt) && dt.nextElementSibling && dt.nextElementSibling.tagName === 'DD') add(dt.innerText, dt.nextElementSibling.innerText); });
    return pairs;
  }
  function findHeadingIn(root, name) {
    for (const el of root.querySelectorAll('h1,h2,h3,h4,h5,h6,strong,b,span,p,div')) { if (norm(el.textContent) === name && ![...el.children].some(c => norm(c.textContent) === name)) return el; }
    return null;
  }

  function toast(msg, ms) {
    let t = document.getElementById('__sdhCrmRegToast');
    if (!t) {
      t = document.createElement('div'); t.id = '__sdhCrmRegToast';
      t.style.cssText = 'position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:2147483646;background:#191f28;color:#fff;padding:11px 18px;border-radius:12px;font:600 13.5px "Malgun Gothic",system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.25);max-width:80vw;white-space:pre-wrap';
      document.body.appendChild(t);
    }
    t.textContent = msg; t.style.display = '';
    clearTimeout(t._h); t._h = setTimeout(() => { t.style.display = 'none'; }, ms || 3500);
  }

  function mkBtn(kind, label, title, color) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = label; b.title = title;
    b.dataset.sdhBtn = kind;
    b.style.cssText = 'margin-left:10px;border:0;border-radius:8px;padding:5px 11px;font:700 12.5px "Malgun Gothic",system-ui,sans-serif;cursor:pointer;vertical-align:middle;color:#fff;background:' + color + ';box-shadow:0 2px 6px rgba(0,0,0,.12)';
    b.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); run(kind, b); });
    return b;
  }

  async function run(kind, b) {
    const label = b.textContent;
    b.disabled = true; b.textContent = '읽는 중…';
    try {
      const customer = typeof extractCustomerData === 'function' ? await extractCustomerData() : {};
      const plan = sectionPairs(findHeading(H_PLAN), H_BASIC);
      if (!customer || !customer['고객명']) { toast('고객명을 찾지 못했습니다. 고객정보 화면이 다 열린 뒤 다시 눌러 주세요.'); return; }
      const crmId = (location.pathname.match(/\/customers\/(\d+)/) || [])[1] || '';
      const res = await new Promise(r => {
        try { chrome.runtime.sendMessage({ action: 'crmRegOpen', payload: { mode: kind, customer, plan, crmId, at: Date.now() } }, x => { void chrome.runtime.lastError; r(x); }); }
        catch (e) { r({ ok: false, error: String(e) }); }
      });
      if (!res || !res.ok) { toast('확장 창을 열지 못했습니다: ' + ((res && res.error) || '확장을 새로고침해 주세요')); return; }
      toast(kind === 'update' ? '🔄 확장 고객 창에서 가입 설계 요청 정보를 넣습니다' : '👤 확장 고객 창에서 등록합니다 — 상담내용·건강상태를 입력하세요');
    } catch (e) {
      toast('읽지 못했습니다: ' + (e.message || e));
    } finally { b.disabled = false; b.textContent = label; }
  }

  function ensure() {
    if (!document.body) return;
    const stale = () => { document.querySelectorAll('[data-sdh-btn]').forEach(x => x.remove()); const f = document.getElementById('__sdhCrmRegFloat'); if (f) f.remove(); };
    if (!isCustomerPage()) { stale(); return; }
    chrome.storage.local.get(['extAuthOK'], v => {
      void chrome.runtime.lastError;
      if (!v || v.extAuthOK !== true) { stale(); return; }
      const hb = findHeading(H_BASIC);
      const fl = document.getElementById('__sdhCrmRegFloat');
      if (!hb) {
        if (!fl) {
          const w = document.createElement('div'); w.id = '__sdhCrmRegFloat';
          w.style.cssText = 'position:fixed;right:22px;bottom:84px;z-index:2147483640';
          const b0 = mkBtn('register', '👤 고객등록', '확장 고객 목록에 등록', '#3182f6'); b0.style.cssText += ';padding:11px 16px;font-size:14px;border-radius:999px;margin:0';
          w.appendChild(b0); document.body.appendChild(w);
        }
      } else if (fl) fl.remove();
      if (hb && !hb.querySelector('[data-sdh-btn="register"]')) {
        document.querySelectorAll('[data-sdh-btn="register"]').forEach(x => x.remove());
        hb.appendChild(mkBtn('register', '👤 고객등록', '확장 고객 목록에 등록 — 같은 이름의 가장 가까운 상담 일정 고객에 합치고, 구글 주소록에도 등록', '#3182f6'));
      }
      const hp = findHeading(H_PLAN);
      const hasPlan = hp && sectionPairs(hp, H_BASIC).length > 0;
      const cur = document.querySelector('[data-sdh-btn="update"]');
      if (!hasPlan) { if (cur) cur.remove(); return; }
      if (!hp.querySelector('[data-sdh-btn="update"]')) {
        if (cur) cur.remove();
        hp.appendChild(mkBtn('update', '🔄 정보 업데이트', '가입 설계 요청 정보를 이미 등록된 고객 기록에 넣기', '#0f7b6c'));
      }
    });
  }
  let _t = 0;
  console.log('[상담도우미] 👤 고객등록 버튼 준비 — 고객정보 화면에서 기본정보 제목 옆에 표시');
  const soon = () => { clearTimeout(_t); _t = setTimeout(ensure, 400); };
  try { new MutationObserver(soon).observe(document.documentElement, { childList: true, subtree: true }); } catch (e) {}
  window.addEventListener('popstate', soon);
  soon();
})();
