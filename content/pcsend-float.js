// ═══════════════════════════════════════════════════════════════════
// 📤 보험료 비교(ohmymanager · mmlfcp/mmlfcp3) 화면 → PC 보장분석 앱 '보장 비교' (사용자 요청 2026-12-06)
//   · 고객마다 생년월일·생/손보·상품·만기·특약을 직접 고르고 조회한 뒤, 화면 오른쪽 아래
//     [📤 보장분석으로 보내기] 한 번으로 '고른 특약만' 보낸다(자동 전송 아님 — 마지막 확정본만).
//   · 조회 결과가 지금 선택과 다르면(특약을 바꾸고 다시 조회 안 함) 알려 준다.
//   · 실제 보내기(PIN·폴더 권한·암호화)는 확장 창(pcsend.html)이 한다 — 이 화면에는 저장하지 않는다.
//   · 확장 로그인·관리자 승인(extAuthOK) 전에는 버튼을 띄우지 않는다.
//   · [↩ 지난 조건 다시 넣기] — PC 보장분석 앱의 '보장 비교 기록'(동기화 폴더)에서 고른 고객의 지난 선택
//     (생년월일·성별·생손보·상품·만기·특약·금액)을 이 화면에 다시 채운다. 조회하기는 사용자가 누른다.
//   의존: content/premium.js (extractPremiumComparison), content/premium-apply.js
//         (applyToPremiumFormUnified · fillCoverageInputs · normalizeCoverageName)
// ═══════════════════════════════════════════════════════════════════
(function () {
  if (window.__sdhPcSendFloat) return;
  window.__sdhPcSendFloat = true;
  if (!/(^|\.)ohmymanager\.com$/i.test(location.hostname)) return;

  const isComparePage = () => !!(document.getElementById('companyInfo') && document.getElementById('bojang_lists'));
  let btn = null;   // 버튼 묶음(보내기 + 다시 넣기)

  // ── 화면 안 안내창 (alert/confirm 금지 — Promise 로 답을 돌려줌) ──
  function sdhAsk(message, okLabel, cancelLabel) {
    return new Promise(resolve => {
      const wrap = document.createElement('div');
      wrap.style.cssText = 'position:fixed;inset:0;z-index:2147483646;background:rgba(15,23,42,.45);display:flex;align-items:center;justify-content:center;font-family:"Malgun Gothic",system-ui,sans-serif';
      const box = document.createElement('div');
      box.style.cssText = 'background:#fff;border-radius:14px;box-shadow:0 20px 50px rgba(0,0,0,.25);width:min(440px,92vw);padding:20px 20px 14px;color:#0f172a';
      const msg = document.createElement('div');
      msg.style.cssText = 'font-size:14px;line-height:1.6;white-space:pre-wrap;word-break:keep-all;max-height:60vh;overflow:auto';
      msg.textContent = message;
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;margin-top:14px';
      const mk = (label, primary, val) => {
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = label;
        b.style.cssText = 'border:0;border-radius:9px;padding:9px 16px;font-size:13.5px;font-weight:700;cursor:pointer;' + (primary ? 'background:#2563eb;color:#fff' : 'background:#f1f5f9;color:#334155');
        b.onclick = () => { wrap.remove(); resolve(val); };
        return b;
      };
      if (cancelLabel) row.appendChild(mk(cancelLabel, false, false));
      row.appendChild(mk(okLabel || '확인', true, true));
      box.appendChild(msg); box.appendChild(row); wrap.appendChild(box);
      document.body.appendChild(wrap);
    });
  }
  function toast(t) {
    const el = document.createElement('div');
    el.style.cssText = 'position:fixed;right:20px;bottom:80px;z-index:2147483646;background:#0f172a;color:#fff;padding:10px 16px;border-radius:10px;font:600 13px "Malgun Gothic",system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.2)';
    el.textContent = t;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3500);
  }

  // ── 보낼 내용 만들기 + 점검 ──
  async function collectAndSend() {
    let r;
    try { r = extractPremiumComparison(); }
    catch (e) { await sdhAsk('화면에서 값을 읽지 못했습니다.\n' + (e.message || e)); return; }
    const picked = (r.coverages || []).filter(c => c.checked);
    if (!(r.companies || []).length) { await sdhAsk('조회 결과가 없습니다.\n생년월일·상품·특약을 고른 뒤 [조회하기] 를 먼저 눌러 주세요.'); return; }
    if (!picked.length) { await sdhAsk('선택한 특약이 없습니다.\n이 고객에게 넣을 특약을 체크한 뒤 조회하고 보내 주세요.'); return; }
    // 조회 결과 ↔ 지금 선택 비교: 고른 특약에 보험료가 없거나, 안 고른 특약에 보험료가 있으면 다시 조회가 필요
    const noPrem = picked.filter(c => !Object.keys(c.premiums || {}).length).map(c => c.name);
    const extra = (r.coverages || []).filter(c => !c.checked && Object.values(c.premiums || {}).some(v => v > 0)).map(c => c.name);
    if (noPrem.length || extra.length) {
      const lines = [];
      if (noPrem.length) lines.push('· 체크했지만 보험료가 없는 특약: ' + noPrem.slice(0, 8).join(', ') + (noPrem.length > 8 ? ' …' : ''));
      if (extra.length) lines.push('· 체크를 풀었지만 결과에 남은 특약: ' + extra.slice(0, 8).join(', ') + (extra.length > 8 ? ' …' : ''));
      const go = await sdhAsk('⚠ 조회 결과가 지금 선택과 다릅니다.\n특약을 바꾼 뒤 [조회하기] 를 다시 누르지 않은 것 같아요.\n\n' + lines.join('\n') + '\n\n다시 조회한 뒤 보내는 걸 권합니다. 그래도 지금 화면대로 보낼까요?', '그래도 보내기', '취소');
      if (!go) return;
    }
    const f = r.form || {};
    const payload = Object.assign({}, r, {
      coverages: picked,
      allCoverageCount: (r.coverages || []).length,
      source: location.hostname,
      customer: {
        name: f.cust_name || '', birth: f.birth_date || '', gender: f.gender_text || f.gender || '', age: f.insur_age_label || '',
        insType: f.selInsuranceType_text || '', product: f.selProductsGroupCD_text || '', expiration: f.selPaymentExpirationCD_text || ''
      }
    });
    try {
      chrome.runtime.sendMessage({ action: 'pcSendOpen', data: payload }, resp => {
        void chrome.runtime.lastError;
        if (resp && resp.ok) toast('📤 보내기 창을 열었습니다 — 창에서 [보내기] 를 눌러 주세요');
        else sdhAsk('보내기 창을 열지 못했습니다.\n확장을 새로고침(chrome://extensions)한 뒤 다시 시도해 주세요.' + (resp && resp.error ? '\n\n' + resp.error : ''));
      });
    } catch (e) { sdhAsk('확장과 연결이 끊겼습니다. 이 페이지를 새로고침해 주세요.'); }
  }

  // ── 지난 조건 다시 넣기: 기록 고르기 창 열기 → 창이 고른 기록을 이 탭으로 보내 줌 ──
  function openRefill() {
    const nm = (document.getElementById('cust_name') || {}).value || '';
    try {
      chrome.runtime.sendMessage({ action: 'pcRefillOpen', q: nm }, resp => {
        void chrome.runtime.lastError;
        if (!resp || !resp.ok) sdhAsk('기록 창을 열지 못했습니다.\n확장을 새로고침(chrome://extensions)한 뒤 다시 시도해 주세요.' + (resp && resp.error ? '\n\n' + resp.error : ''));
      });
    } catch (e) { sdhAsk('확장과 연결이 끊겼습니다. 이 페이지를 새로고침해 주세요.'); }
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function refillApply(d) {
    // 1) 고객 · 생손보 → 상품 → 만기 (목록이 뜰 때까지 기다리며 순서대로)
    const out = await applyToPremiumFormUnified({ customer: d.customer || {}, cfg: d.cfg || {}, clickSearch: false, applyCoverages: false });
    // 2) 특약 목록이 뜰 때까지 대기 후, 지난번에 고른 특약만 체크 + 금액(만원) 타이핑
    for (let i = 0; i < 40 && !document.querySelector('#bojang_lists input[type="checkbox"][data-cd]'); i++) await sleep(250);
    const target = (d.coverages || []).map(c => ({ name: c.name, keys: [normalizeCoverageName(c.name)], standardName: c.name, amount: c.amount > 0 ? c.amount : null }));
    const o2 = { applied: {} };
    if (target.length) await fillCoverageInputs(target, o2);
    return { ok: true, filled: out.filled || {}, applied: Object.assign({}, out.applied || {}, o2.applied) };
  }
  try {
    chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
      if (!req || req.action !== 'pcRefillApply') return;
      chrome.storage.local.get(['extAuthOK'], v => {
        if (!v || v.extAuthOK !== true) { sendResponse({ ok: false, error: '확장 로그인·관리자 승인이 필요합니다.' }); return; }
        refillApply(req.data || {})
          .then(r => { sendResponse(r); toast('↩ 지난 조건을 넣었습니다 — 확인 후 [조회하기] 를 눌러 주세요'); })
          .catch(e => sendResponse({ ok: false, error: e.message || String(e) }));
      });
      return true;
    });
  } catch (e) {}

  function ensureBtn() {
    if (!document.body) return;
    if (!isComparePage()) { if (btn) { btn.remove(); btn = null; } return; }
    try {
      chrome.storage.local.get(['extAuthOK'], v => {
        void chrome.runtime.lastError;
        const ok = !!(v && v.extAuthOK);
        if (!ok) { if (btn) { btn.remove(); btn = null; } return; }
        if (btn && document.body.contains(btn)) return;
        btn = document.createElement('div');
        btn.id = '__sdhPcSendBar';
        btn.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483640;display:flex;gap:8px;align-items:center';
        const mkBtn = (id, label, title, primary, fn) => {
          const b = document.createElement('button');
          b.type = 'button'; b.id = id; b.textContent = label; b.title = title;
          b.style.cssText = 'border:0;border-radius:999px;padding:12px 18px;font:700 14px "Malgun Gothic",system-ui,sans-serif;cursor:pointer;' +
            (primary ? 'background:#2563eb;color:#fff;box-shadow:0 8px 24px rgba(37,99,235,.35)' : 'background:#fff;color:#1e40af;border:1.5px solid #bfdbfe;box-shadow:0 6px 18px rgba(15,23,42,.12)');
          b.onclick = e => { e.preventDefault(); e.stopPropagation(); fn(); };
          return b;
        };
        btn.appendChild(mkBtn('__sdhPcRefillBtn', '↩ 지난 조건 다시 넣기', '이 고객에게 예전에 보낸 특약 선택을 보장 비교 기록에서 골라 이 화면에 다시 채웁니다', false, openRefill));
        btn.appendChild(mkBtn('__sdhPcSendBtn', '📤 보장분석으로 보내기', '이 고객에게 고른 특약과 조회 결과를 PC 보장분석 앱의 보장 비교로 보냅니다', true, collectAndSend));
        document.body.appendChild(btn);
      });
    } catch (e) { /* 확장이 새로고침되어 연결이 끊긴 경우 — 다음 페이지 로드 때 다시 */ }
  }
  ensureBtn();
  setInterval(ensureBtn, 3000);
})();
