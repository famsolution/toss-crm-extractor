// ═══════════════════════════════════════════════════════════════════
// insurer-card.js — 보험사 GA/설계사 포털에 들어가면 그 보험사 계정(ID/비번)을
//   화면 가운데에 40초 동안 자동으로 띄운다(2026-12-09: 오른쪽 아래 → 가운데, [수정]·[저장] 추가). (확장 아이콘을 누르지 않아도 됨)
//
//   · 계정은 PC 금고(PIN 암호화)에 있다. 이 스크립트는 금고를 직접 못 열고,
//     background 에 이 페이지 주소의 계정만 달라고 요청한다(credCardLookup).
//     금고가 잠겨 있으면(PIN 입력 후 6시간 지남·브라우저 재시작) '잠김' 안내만 띄운다.
//   · 사이트 스크립트가 못 읽게 닫힌(closed) Shadow DOM 안에 그린다. ID·비번은 카드가 떠 있는
//     동안 바로 보인다([숨김] 으로 가릴 수 있음). [복사] 는 바로 클립보드로 보낸다.
//   · 같은 탭에서 같은 보험사는 한 번만 자동으로 뜬다(페이지 이동마다 뜨지 않게).
//     40초가 지나면 작은 🔑 버튼만 남고, 누르면 다시 열린다.
//   · 끄기: 확장 팝업 🔑 비번 탭 아래 '사이트 자동 표시' 체크.
//   · 2026-12-15: 로그인 화면(비밀번호 칸이 보이는 페이지)에서만 자동으로 뜸 — 보험사 안의 다른 페이지·새 창에서는 안 뜸.
//     모양은 오른쪽 위(확장 아이콘 아래)에 가로 한 줄로 작게.
// ═══════════════════════════════════════════════════════════════════
(function () {
  if (window.top !== window) return;               // iframe 안에서는 띄우지 않음
  if (window.__sdhCredCardBound) return;
  window.__sdhCredCardBound = true;

  const SHOW_SEC = 40;
  let host = null, root = null, timer = null, left = SHOW_SEC, paused = false;

  const CSS = `
    :host { all: initial; }
    .wrap { position: fixed; right: 12px; top: 8px; z-index: 2147483646;
            font-family: -apple-system, BlinkMacSystemFont, "Malgun Gothic", "Segoe UI", sans-serif; }
    .card { position: relative; display: flex; align-items: center; gap: 8px; max-width: 96vw; background: #fff; border: 1.5px solid #2563EB; border-radius: 10px;
            box-shadow: 0 6px 18px rgba(15,23,42,.18); padding: 5px 8px 7px; color: #0F172A; }
    .accs { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
    .hd { display: flex; align-items: center; gap: 4px; order: 9; flex: 0 0 auto; }
    .t { font-size: 14px; flex: 0 0 auto; }
    .sec { font-size: 11px; color: #64748B; }
    .x { border: none; background: none; font-size: 16px; color: #64748B; cursor: pointer; padding: 0 2px; line-height: 1; }
    .acc { display: flex; align-items: center; gap: 10px; white-space: nowrap; }
    .acc.edit { display: block; border: 1px solid #E2E8F0; border-radius: 8px; padding: 6px 8px; white-space: normal; width: 320px; }
    .ins { font-size: 12px; font-weight: 800; color: #1D4ED8; }
    .kv { display: flex; align-items: center; gap: 4px; font-size: 13px; }
    .k { flex: 0 0 auto; font-size: 11px; color: #94A3B8; font-weight: 700; }
    .v { max-width: 190px; overflow: hidden; text-overflow: ellipsis; }
    .mono { font-family: Consolas, "Courier New", monospace; letter-spacing: .5px; }
    .b { flex: 0 0 auto; padding: 2px 8px; border: 1px solid #CBD5E1; border-radius: 5px; background: #fff;
         color: #475569; font-size: 11px; font-weight: 700; cursor: pointer; }
    .b:hover { border-color: #2563EB; color: #2563EB; }
    .ex { font-size: 11px; color: #475569; max-width: 180px; overflow: hidden; text-overflow: ellipsis; }
    .msg { font-size: 12px; color: #475569; line-height: 1.45; max-width: 430px; white-space: normal; }
    .bar { position: absolute; left: 6px; right: 6px; bottom: 2px; height: 2px; background: #DBEAFE; border-radius: 99px; overflow: hidden; }
    .bar i { display: block; height: 100%; background: #2563EB; width: 100%; transition: width 1s linear; }
    .pill { width: 30px; height: 30px; border-radius: 50%; border: 1.5px solid #2563EB; background: #fff;
            box-shadow: 0 4px 12px rgba(15,23,42,.18); font-size: 14px; cursor: pointer; }
    .toast { font-size: 11px; color: #059669; font-weight: 700; white-space: nowrap; }
    .toast:empty { display: none; }
    .pre { font-size: 11px; color: #B45309; font-weight: 700; white-space: nowrap; }
    .ed { display: flex; align-items: center; gap: 6px; margin-top: 5px; }
    .ed .k { width: 52px; }
    .ed input { flex: 1; min-width: 0; height: 28px; border: 1px solid #CBD5E1; border-radius: 6px; padding: 0 8px; font-size: 13px; color: #0F172A; background: #fff; box-sizing: border-box; }
    .ed input:focus { outline: none; border-color: #2563EB; box-shadow: 0 0 0 2px rgba(37,99,235,.15); }
    .acts { display: flex; justify-content: flex-end; gap: 6px; }
    .acc.edit .acts { margin-top: 6px; }
    .b.pri { background: #2563EB; border-color: #2563EB; color: #fff; }
    .b.pri:hover { color: #fff; background: #1D4ED8; }
    .b:disabled { opacity: .5; cursor: default; }
    .err { font-size: 11px; color: #DC2626; font-weight: 700; margin-top: 5px; }`;

  function ensureHost() {
    if (host && document.documentElement.contains(host)) return;
    host = document.createElement('div');
    host.setAttribute('data-sdh-cred', '');
    root = host.attachShadow({ mode: 'closed' });
    (document.body || document.documentElement).appendChild(host);
  }
  function clearTimer() { if (timer) { clearInterval(timer); timer = null; } }
  function removeAll() { clearTimer(); try { host && host.remove(); } catch (e) {} host = null; root = null; }

  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  async function copyText(t) {
    try { await navigator.clipboard.writeText(t); return true; } catch (e) {}
    // http 사이트 등 clipboard API 가 막힌 경우 — 숨긴 입력칸으로 복사 후 즉시 제거
    try {
      const ta = document.createElement('textarea');
      ta.value = t; ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
      root.appendChild(ta); ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e) { return false; }
  }

  function showPill() {
    clearTimer();
    ensureHost();
    root.innerHTML = '';
    const st = el('style'); st.textContent = CSS; root.appendChild(st);
    const w = el('div', 'wrap pw');
    const p = el('button', 'pill', '🔑'); p.title = '보험사 계정 보기';
    p.addEventListener('click', () => request(true));
    w.appendChild(p); root.appendChild(w);
  }

  function render(res) {
    ensureHost();
    root.innerHTML = '';
    const st = el('style'); st.textContent = CSS; root.appendChild(st);
    const w = el('div', 'wrap'); const card = el('div', 'card');
    const hd = el('div', 'hd');
    const tt = el('div', 't', '🔑'); tt.title = ((res.names && res.names[0]) || '보험사') + ' 계정'; hd.appendChild(tt);
    const sec = el('span', 'sec'); hd.appendChild(sec);
    const x = el('button', 'x', '×'); x.title = '닫기'; x.addEventListener('click', showPill); hd.appendChild(x);
    card.appendChild(hd);
    const toast = el('div', 'toast');

    const lockLater = [];
    const accs = el('div', 'accs'); card.appendChild(accs);
    if (res.locked) {
      accs.appendChild(el('div', 'msg', '🔒 PC 금고가 잠겨 있어 계정을 표시할 수 없습니다. 확장 아이콘을 눌러 PIN 을 입력하면 바로 여기에 표시됩니다.'));
    } else {
      (res.items || []).forEach(it => { accs.appendChild(accBox(it)); });
    }
    function accBox(it) {
        const acc = el('div', 'acc');
        acc.appendChild(el('div', 'ins', it.보험사 || ''));
        const r1 = el('div', 'kv'); r1.appendChild(el('span', 'k', 'ID')); r1.appendChild(el('span', 'v', it.ID || '-'));
        if (it.ID) { const b = el('button', 'b', '복사'); b.addEventListener('click', async () => { toast.textContent = (await copyText(it.ID)) ? 'ID 복사됨' : '복사 실패'; }); r1.appendChild(b); }
        acc.appendChild(r1);
        const pw = String(it.비밀번호 || '');
        const r2 = el('div', 'kv'); r2.appendChild(el('span', 'k', '비번'));
        // 카드가 떠 있는 동안은 비번을 바로 보여준다 — 가리고 싶으면 [숨김]
        const pv = el('span', 'v mono', pw || '-'); r2.appendChild(pv);
        if (pw) {
          let shown = true;
          const sb = el('button', 'b', '숨김');
          sb.addEventListener('click', () => { shown = !shown; pv.textContent = shown ? pw : '•'.repeat(Math.min(pw.length, 10)); sb.textContent = shown ? '숨김' : '보기'; });
          const cb = el('button', 'b', '복사');
          cb.addEventListener('click', async () => { toast.textContent = (await copyText(pw)) ? '비번 복사됨' : '복사 실패'; });
          r2.appendChild(sb); r2.appendChild(cb);
          // 🔓 PIN 없이 보는 미리보기면 previewSec 뒤 비번을 가리고 버튼을 없앤다 (PIN 을 넣어야 다시 보임)
          if (res.previewSec) lockLater.push(() => { pv.textContent = '•'.repeat(Math.min(pw.length, 10)); sb.remove(); cb.remove(); });
        }
        acc.appendChild(r2);
        const ex = [it.생년월일 && ('생년월일 ' + it.생년월일), it.년월일 && ('년월일 ' + it.년월일), it.비고].filter(Boolean).join(' · ');
        if (ex) acc.appendChild(el('div', 'ex', ex));
        // ✏️ 수정 — PIN 으로 금고가 열려 있을 때만 (미리보기 상태에선 안내만)
        if (it.doc_id) {
          const acts = el('div', 'acts');
          const eb = el('button', 'b', '✏️ 수정');
          eb.addEventListener('click', () => {
            if (res.previewSec) { toast.textContent = ''; const m = el('div', 'err', '🔒 수정하려면 확장 아이콘을 눌러 PIN 을 입력해 주세요'); acc.appendChild(m); return; }
            editBox(acc, it);
          });
          acts.appendChild(eb); acc.appendChild(acts);
        }
        return acc;
    }
    function editBox(acc, it) {
      paused = true;   // 고치는 동안은 40초 카운트다운 멈춤
      const box = el('div', 'acc edit');
      box.appendChild(el('div', 'ins', (it.보험사 || '') + ' — 수정'));
      const F = [['ID', 'ID'], ['비밀번호', '비번'], ['생년월일', '생년월일'], ['년월일', '년월일'], ['비고', '비고']];
      const inputs = {};
      F.forEach(([k, lab]) => {
        const row = el('div', 'ed'); row.appendChild(el('span', 'k', lab));
        const inp = el('input'); inp.type = 'text'; inp.value = it[k] || ''; inp.spellcheck = false; inp.autocomplete = 'off';
        if (k === '비밀번호') inp.className = 'mono';
        inp.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') save.click(); if (e.key === 'Escape') cancel.click(); });
        inp.addEventListener('keypress', e => e.stopPropagation()); inp.addEventListener('keyup', e => e.stopPropagation());
        inputs[k] = inp; row.appendChild(inp); box.appendChild(row);
      });
      const err = el('div', 'err'); box.appendChild(err);
      const acts = el('div', 'acts');
      const cancel = el('button', 'b', '취소'); const save = el('button', 'b pri', '저장');
      acts.appendChild(cancel); acts.appendChild(save); box.appendChild(acts);
      acc.replaceWith(box);
      setTimeout(() => { try { inputs.ID.focus(); } catch (e) {} }, 30);
      cancel.addEventListener('click', () => { box.replaceWith(accBox(it)); paused = false; });
      save.addEventListener('click', () => {
        const fields = {}; F.forEach(([k]) => { fields[k] = inputs[k].value.trim(); });
        save.disabled = true; save.textContent = '저장 중…'; err.textContent = '';
        try {
          chrome.runtime.sendMessage({ action: 'credCardSave', doc_id: it.doc_id, fields }, r => {
            void chrome.runtime.lastError;
            save.disabled = false; save.textContent = '저장';
            if (!r || !r.ok) { err.textContent = '⚠ ' + ((r && r.error) || '저장하지 못했습니다'); return; }
            Object.assign(it, r.item);
            box.replaceWith(accBox(it));
            toast.textContent = '✅ 저장했습니다 (다른 PC·웹에도 동기화됩니다)';
            paused = false;
          });
        } catch (e) { save.disabled = false; save.textContent = '저장'; err.textContent = '⚠ 확장이 새로고침되어 저장하지 못했습니다 — 페이지를 새로고침해 주세요'; }
      });
    }
    card.appendChild(toast);
    if (res.previewSec) {
      // 마우스를 올려도 멈추지 않는 별도 타이머 — 정확히 previewSec 뒤 가림
      const note = el('div', 'pre', `🔓 PIN 없이 ${res.previewSec}초 동안만 보입니다`);
      card.insertBefore(note, toast);
      let pl = res.previewSec;
      const pt = setInterval(() => {
        pl--;
        if (!note.isConnected) { clearInterval(pt); return; }
        if (pl > 0) { note.textContent = `🔓 PIN 없이 ${pl}초 동안만 보입니다`; return; }
        clearInterval(pt);
        lockLater.forEach(f => { try { f(); } catch (e) {} });
        note.className = 'msg';
        note.textContent = '🔒 비번을 가렸습니다. 확장 아이콘을 눌러 PIN 을 입력하면 다시 보입니다.';
      }, 1000);
    }
    const bar = el('div', 'bar'); const fill = el('i'); bar.appendChild(fill); card.appendChild(bar);
    w.appendChild(card); root.appendChild(w);

    // 40초 카운트다운 — 마우스를 올려 두면 멈춘다
    clearTimer(); left = SHOW_SEC; paused = false;
    card.addEventListener('mouseenter', () => { paused = true; });
    card.addEventListener('mouseleave', () => { if (!card.querySelector('.ed')) paused = false; });
    const tick = () => {
      sec.textContent = paused ? '멈춤' : left + '초';
      fill.style.width = Math.max(0, left / SHOW_SEC * 100) + '%';
    };
    tick();
    timer = setInterval(() => {
      if (!paused) left--;
      if (left <= 0) { showPill(); return; }
      tick();
    }, 1000);
  }

  function request(force) {
    try {
      chrome.runtime.sendMessage({ action: 'credCardLookup', force: !!force }, res => {
        void chrome.runtime.lastError;
        if (!res || !res.ok) return;
        if (!res.show) { if (res.pill) showPill(); return; }
        render(res);
      });
    } catch (e) { /* 확장이 새로고침돼 연결이 끊긴 경우 — 조용히 무시 */ }
  }

  // 🔐 로그인 화면인가 = 보이는 비밀번호 칸이 있는가 (같은 출처 iframe 안도 봄)
  function hasLogin() {
    const vis = i => { try { const r = i.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(i).visibility !== 'hidden'; } catch (e) { return false; } };
    const look = d => { try { return Array.prototype.some.call(d.querySelectorAll('input[type="password"]'), vis); } catch (e) { return false; } };
    if (look(document)) return true;
    for (const f of document.querySelectorAll('iframe,frame')) { try { if (f.contentDocument && look(f.contentDocument)) return true; } catch (e) {} }
    return false;
  }

  // 팝업에서 금고를 풀면 — 로그인 화면이거나 이미 카드·🔑 가 떠 있는 탭에만 다시 띄운다
  try {
    chrome.runtime.onMessage.addListener(msg => { if (msg && msg.action === 'credCardRetry' && (host || hasLogin())) request(true); });
  } catch (e) {}

  // 로그인 화면에서만 자동으로: 처음 열 때 비밀번호 칸이 보이면 바로, 아니면 15초 동안 비밀번호 칸이 생기는지 지켜봄
  let asked = false;
  const tryLogin = () => { if (asked || !hasLogin()) return false; asked = true; request(false); return true; };
  const start = () => setTimeout(() => {
    if (tryLogin()) return;
    let mo = null; const stop = () => { try { mo && mo.disconnect(); } catch (e) {} };
    try { mo = new MutationObserver(() => { if (tryLogin()) stop(); }); mo.observe(document.documentElement, { childList: true, subtree: true }); } catch (e) {}
    setTimeout(stop, 15000);
  }, 600);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
