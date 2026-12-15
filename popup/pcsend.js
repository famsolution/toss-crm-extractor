// ═══════════════════════════════════════════════════════════════════
// 📤 보장 비교 보내기 창 (pcsend.html) — 보험료 비교 화면의 [📤 보장분석으로 보내기] 가 연다.
//   background 가 chrome.storage.session(메모리)에 넣어 둔 내용을 보여 주고, [보내기] 를 누르면
//   popup/pcbox.js 로 동기화 폴더 받은함에 암호화해 넣는다. (확장 로그인·승인 게이트 통과 후에만)
// ═══════════════════════════════════════════════════════════════════
const _psId = new URLSearchParams(location.search).get('id') || '';
const _psKey = 'pcsend_' + _psId;
const _psEl = id => document.getElementById(id);
const _psWon = n => (Number(n) || 0).toLocaleString('ko-KR') + '원';
const _psAmt = n => { n = Number(n) || 0; return n ? n.toLocaleString('ko-KR') + '만원' : ''; };   // 보험료 비교 화면의 금액칸은 만원 단위

// popup/render.js 의 showToast 가 없는 창이라 상태줄로 대신 보여 준다 (pcbox.js 가 부름)
function showToast(msg) { const s = _psEl('psStatus'); if (s) s.textContent = msg; }

function _psRow(parent, label, value) {
  const r = document.createElement('div'); r.className = 'ps-row';
  const a = document.createElement('span'); a.className = 'ps-k'; a.textContent = label;
  const b = document.createElement('span'); b.className = 'ps-v'; b.textContent = value || '-';
  r.appendChild(a); r.appendChild(b); parent.appendChild(r);
}

async function _psLoad() {
  let data = null;
  try { data = (await chrome.storage.session.get(_psKey))[_psKey] || null; } catch (e) {}
  return data;
}

function _psRender(data) {
  const box = _psEl('psSummary'); box.textContent = '';
  if (!data) { box.textContent = '보낼 내용이 없습니다. 보험료 비교 화면에서 [📤 보장분석으로 보내기] 를 다시 눌러 주세요.'; _psEl('psSend').disabled = true; return; }
  const c = data.customer || {};
  _psRow(box, '고객', [c.name, c.birth, c.gender, c.age].filter(Boolean).join(' · '));
  _psRow(box, '조건', [c.insType, c.product, c.expiration].filter(Boolean).join(' · '));
  const cos = data.companies || [];
  const tots = cos.map(x => x.total || 0).filter(v => v > 0);
  _psRow(box, '보험사', cos.length + '곳' + (tots.length ? ' — 최저 ' + _psWon(Math.min.apply(null, tots)) : ''));
  const covs = data.coverages || [];
  const h = document.createElement('div'); h.className = 'ps-sub'; h.textContent = '고른 특약 ' + covs.length + '개 (전체 ' + (data.allCoverageCount || covs.length) + '개 중)';
  box.appendChild(h);
  const ul = document.createElement('ul'); ul.className = 'ps-list';
  covs.forEach(x => { const li = document.createElement('li'); li.textContent = x.name + (x.currentValue ? ' — ' + _psAmt(x.currentValue) : ''); ul.appendChild(li); });
  box.appendChild(ul);
}

async function _psSend(data) {
  const btn = _psEl('psSend');
  btn.disabled = true;
  try {
    // 버튼을 누른 지금 폴더 권한을 물을 수 있다 (자동 실행은 묻지 못함)
    const h = await _sfHandle().catch(() => null);
    if (h) await _sfPerm(h, true);
    const c = data.customer || {};
    const ok = await pcboxSendAndReport('plan', { data, customer: c }, (c.name || '고객') + ' · 특약 ' + (data.coverages || []).length + '개');
    if (ok) {
      try { await chrome.storage.session.remove(_psKey); } catch (e) {}
      showToast('✅ 보냈습니다 — PC 보장분석 앱의 보장 비교에 들어갑니다 (앱이 열려 있으면 바로).');
      setTimeout(() => window.close(), 1800);
      return;
    }
  } catch (e) {
    await showAlert('보내지 못했습니다.\n\n' + (e.message || e));
  }
  btn.disabled = false;
}

// ═══════════ ↩ 지난 조건 다시 넣기 (mode=refill) ═══════════
//   PC 보장분석 앱의 '보장 비교 기록'(동기화 폴더/보장분석/저장소/premium_compare_records, 폴더 PIN 으로 암호화)을 읽어
//   고른 기록의 고객·조건·특약·금액을 보험료 비교 탭(content/pcsend-float.js)으로 보낸다.
const _psMode = new URLSearchParams(location.search).get('mode') || 'send';
const PS_REC_DIR = ['보장분석', '저장소', 'premium_compare_records'];

async function _psReadRecords() {
  const h = await _sfHandle().catch(() => null);
  if (!h) throw new Error('동기화 폴더가 연결되어 있지 않습니다.\n설정 → 📁 폴더 동기화에서 PC 보장분석 앱과 같은 폴더를 연결해 주세요.');
  if (!(await _sfPerm(h, true))) throw new Error('동기화 폴더 사용 허락이 필요합니다. 다시 눌러 허용해 주세요.');
  const fk = await _pbFolderKey(h);
  if (!fk) return null;   // PIN 취소
  let dir = h;
  try { for (const n of PS_REC_DIR) dir = await dir.getDirectoryHandle(n); }
  catch (e) { return []; }   // 아직 기록 없음
  const list = [];
  let other = 0;
  for await (const [n, fh] of dir.entries()) {
    if (fh.kind !== 'file' || !/\.json$/.test(n)) continue;
    try {
      const o = JSON.parse(await (await fh.getFile()).text());
      if (o.salt !== fk.salt) { other++; continue; }
      const d = JSON.parse(await vaultDecryptWith(fk.key, o.box));
      if (d && d.data && Array.isArray(d.data.coverages)) list.push(d);
    } catch (e) { /* 동기화 중인 파일 등은 건너뜀 */ }
  }
  if (other) showToast('다른 PIN 으로 잠긴 기록 ' + other + '건은 건너뛰었습니다.');
  return list.sort((a, b) => (b.at || 0) - (a.at || 0));
}

function _psRefillPayload(r) {
  const f = (r.data && r.data.form) || {};
  return {
    customer: { name: r.name || f.cust_name || '', birth: r.birth || f.birth_date || '', gender: f.gender || r.gender || '' },
    cfg: { insType: f.selInsuranceType || '', prodType: f.selProductsGroupCD || f.selProductsGroupCD_text || r.product || '', maturity: f.selPaymentExpirationCD || f.selPaymentExpirationCD_text || r.expiration || '' },
    coverages: (r.data.coverages || []).map(c => ({ name: c.name, amount: Number(c.currentValue) || 0 }))
  };
}

function _psFmt(t) { const d = new Date(t || 0), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; }

async function _psInitRefill() {
  const sid = new URLSearchParams(location.search).get('id') || '';
  let ctx = {};
  try { ctx = (await chrome.storage.session.get('pcrefill_' + sid))['pcrefill_' + sid] || {}; } catch (e) {}
  _psEl('psTitle').textContent = '↩ 지난 조건 다시 넣기';
  _psEl('psDesc').textContent = 'PC 보장분석 앱의 "보장 비교 기록"에서 고객을 고르면, 그때 고른 생년월일·성별·생/손보·상품·만기·특약·금액을 보험료 비교 화면에 다시 채웁니다. 다 채워지면 화면에서 확인하고 [조회하기] 를 누르세요.';
  const box = _psEl('psSummary'); box.textContent = '';
  const q = document.createElement('input'); q.id = 'psQ'; q.placeholder = '고객 이름 찾기'; q.value = ctx.q || ''; box.appendChild(q);
  const wrap = document.createElement('div'); wrap.style.cssText = 'max-height:380px;overflow:auto'; box.appendChild(wrap);
  const send = _psEl('psSend'); send.textContent = '기록 불러오기';
  _psEl('psCancel').textContent = '닫기';
  let list = null;
  const draw = () => {
    wrap.textContent = '';
    if (!list) return;
    const key = q.value.replace(/\s+/g, '');
    const rows = list.filter(r => !key || String(r.name || '').replace(/\s+/g, '').includes(key));
    if (!rows.length) { const p = document.createElement('div'); p.style.cssText = 'padding:14px 0;color:#64748B;font-size:13px'; p.textContent = list.length ? '찾는 고객의 기록이 없습니다.' : '아직 보장 비교 기록이 없습니다. [📤 보장분석으로 보내기] 로 보낸 내역이 여기에 쌓입니다.'; wrap.appendChild(p); return; }
    const t = document.createElement('table'); t.className = 'ps-tbl';
    const hr = document.createElement('tr'); ['보낸 때', '고객', '조건', '특약', ''].forEach(x => { const th = document.createElement('th'); th.textContent = x; hr.appendChild(th); }); t.appendChild(hr);
    rows.slice(0, 200).forEach(r => {
      const tr = document.createElement('tr');
      const td = v => { const c = document.createElement('td'); c.textContent = v; tr.appendChild(c); };
      td(_psFmt(r.at));
      td([r.name, r.birth, r.gender].filter(Boolean).join(' · '));
      td([r.insType, r.product, r.expiration].filter(Boolean).join(' · '));
      td((r.coverages || (r.data.coverages || []).length) + '개');
      const c = document.createElement('td'); const b = document.createElement('button'); b.type = 'button'; b.textContent = '이 조건 넣기';
      b.onclick = () => _psRefillSend(ctx.tab, r, b);
      c.appendChild(b); tr.appendChild(c); t.appendChild(tr);
    });
    wrap.appendChild(t);
  };
  q.addEventListener('input', draw);
  const ok = await (window._extAuthReady || Promise.resolve(false));
  if (!ok) return;
  send.onclick = async () => {
    send.disabled = true; showToast('기록 읽는 중…');
    try { list = await _psReadRecords(); if (list) showToast('기록 ' + list.length + '건'); draw(); }
    catch (e) { await showAlert(e.message || String(e)); showToast(''); }
    send.disabled = false;
  };
}

function _psRefillSend(tab, r, b) {
  if (tab == null) { showAlert('보험료 비교 탭을 찾지 못했습니다. 그 화면에서 [↩ 지난 조건 다시 넣기] 를 다시 눌러 주세요.'); return; }
  b.disabled = true; showToast('보험료 비교 화면에 넣는 중… (상품·특약 목록을 기다리느라 10~20초 걸릴 수 있습니다)');
  chrome.tabs.sendMessage(Number(tab), { action: 'pcRefillApply', data: _psRefillPayload(r) }, resp => {
    const err = chrome.runtime.lastError;
    b.disabled = false;
    if (err || !resp) { showAlert('보험료 비교 화면에 연결하지 못했습니다.\n그 화면을 새로고침한 뒤 다시 시도해 주세요.' + (err ? '\n\n' + err.message : '')); return; }
    if (!resp.ok) { showAlert('넣지 못했습니다: ' + (resp.error || '알 수 없음')); return; }
    const a = resp.applied || {};
    const lines = Object.keys(a).map(k => '· ' + k + ': ' + a[k]);
    showToast('✅ ' + (r.name || '고객') + ' 지난 조건을 넣었습니다. 보험료 비교 화면에서 확인 후 [조회하기] 를 누르세요.\n' + lines.join('\n'));
    try { chrome.tabs.update(Number(tab), { active: true }); } catch (e) {}
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  if (_psMode === 'refill') { _psEl('psCancel').onclick = () => window.close(); _psInitRefill(); return; }
  const data = await _psLoad();
  _psRender(data);
  _psEl('psCancel').onclick = () => window.close();
  // 🔐 로그인 + 관리자 승인 통과 전에는 보내지 않는다 (게이트 화면이 가림)
  const ok = await (window._extAuthReady || Promise.resolve(false));
  if (!ok) return;
  _psEl('psSend').onclick = () => _psSend(data);
});
