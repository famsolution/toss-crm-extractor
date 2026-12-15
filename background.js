// ─────────────────────────────────────────────────────────────
// background.js — 확장 서비스워커 (MV3)
//
//   역할: 확장 UI 모드(팝업 / 사이드패널) 저장·복원.
//     · chrome.action.setPopup 으로 아이콘 클릭 동작을 전환
//     · 설치/브라우저 시작 시 저장된 모드를 복원
//     · 팝업에서 { action:'extSetUiMode', mode, open } 메시지로 전환 요청
//
//   ※ 이전에는 pcs-automation/pcs-local-driver.js (금소법 확인서 자동화)가
//      서비스워커를 겸했으나, 금소법 기능 제거에 따라 확장 기본 동작만
//      이 파일로 분리했다.
// ─────────────────────────────────────────────────────────────
'use strict';

// 보험사 주소 목록·판별 (popup 과 공용)
try { importScripts('insurer-sites.js'); } catch (e) { console.warn('[bg] insurer-sites.js 로드 실패', e); }

const EXT_UI_MODE_KEY = 'ext_ui_mode_v1';

async function _activeWindowId(sender) {
  if (sender && sender.tab && sender.tab.windowId != null) return sender.tab.windowId;
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs && tabs[0] && tabs[0].windowId != null) return tabs[0].windowId;
  } catch (_) {}
  try {
    const win = await chrome.windows.getCurrent();
    return win && win.id;
  } catch (_) {}
  return undefined;
}

async function _applyExtensionUiMode(mode, sender, opts) {
  const next = mode === 'sidepanel' ? 'sidepanel' : 'popup';
  if (next === 'sidepanel' && !chrome.sidePanel) {
    await chrome.storage.local.set({ [EXT_UI_MODE_KEY]: 'popup' });
    if (chrome.action && chrome.action.setPopup) await chrome.action.setPopup({ popup: 'popup.html' });
    return { ok: false, mode: 'popup', error: 'Current Chrome does not support sidePanel API.' };
  }
  await chrome.storage.local.set({ [EXT_UI_MODE_KEY]: next });
  if (chrome.action && chrome.action.setPopup) {
    await chrome.action.setPopup({ popup: next === 'popup' ? 'popup.html' : '' });
  }
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: next === 'sidepanel' });
  }
  let openError = '';
  if (next === 'sidepanel' && opts && opts.open && chrome.sidePanel && chrome.sidePanel.open) {
    try {
      const windowId = await _activeWindowId(sender);
      if (windowId != null) await chrome.sidePanel.open({ windowId });
    } catch (e) {
      openError = String(e && e.message || e);
    }
  }
  return { ok: true, mode: next, openError };
}

function _restoreExtensionUiMode() {
  try {
    chrome.storage.local.get([EXT_UI_MODE_KEY], (v) => {
      _applyExtensionUiMode(v && v[EXT_UI_MODE_KEY] === 'sidepanel' ? 'sidepanel' : 'popup', null, { open: false }).catch(() => {});
    });
  } catch (_) {}
}

_restoreExtensionUiMode();
chrome.runtime.onInstalled.addListener(_restoreExtensionUiMode);
chrome.runtime.onStartup.addListener(_restoreExtensionUiMode);

chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
  if (!req || req.action !== 'extSetUiMode') return;
  _applyExtensionUiMode(req.mode, sender, { open: !!req.open })
    .then(sendResponse)
    .catch(e => sendResponse({ ok: false, error: String(e && e.message || e) }));
  return true;
});

// 🆕 페인트프로 전송용 — CRM '이미지 복사'는 탭 배율이 100% 가 아니면 글자가 겹친 이미지를 만든다.
//   content/paint-pro.js 가 캡처 직전 100% 로 맞추고(op:set100), 끝나면 원래 배율로 되돌린다(op:restore).
chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
  if (!req || req.action !== 'paintProZoom') return;
  const tabId = sender && sender.tab && sender.tab.id;
  if (tabId == null) { sendResponse({ ok: false }); return; }
  (async () => {
    if (req.op === 'set100') {
      const prev = await chrome.tabs.getZoom(tabId);
      if (Math.abs(prev - 1) > 0.001) await chrome.tabs.setZoom(tabId, 1);
      return { ok: true, prev };
    }
    if (req.op === 'restore' && req.zoom > 0) {
      await chrome.tabs.setZoom(tabId, req.zoom);
      return { ok: true };
    }
    return { ok: false };
  })().then(sendResponse).catch(e => sendResponse({ ok: false, error: String(e && e.message || e) }));
  return true;
});

// ═══════════════════════════════════════════════════════════════════
// 🔑 보험사 사이트 자동 표시 (insurer-card.js) — PC 금고에서 이 사이트 계정만 꺼내 준다
//   · 금고 키는 popup/vault.js 가 잠금 해제 때 chrome.storage.session 에 넣어 둔 것(PIN 입력 후 6시간).
//     없거나 만료면 잠김으로 응답한다(PIN 은 페이지에서 받지 않는다).
//   · 요청한 페이지 주소(sender.url)에 해당하는 보험사 계정만 돌려준다.
//   · 같은 탭·같은 보험사 도메인은 자동으로 한 번만 띄운다(이후엔 🔑 버튼만).
// ═══════════════════════════════════════════════════════════════════
const CRED_CARD_SHOWN_KEY = 'credCardShown';

function _bgB64(str) { const s = atob(str); const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; }

async function _bgVaultCreds() {
  const sess = await chrome.storage.session.get('vault_session');
  const v = sess && sess.vault_session;
  if (!v || !v.k || !(v.exp > Date.now())) return null;   // 잠김
  const st = await chrome.storage.local.get('vault_creds');
  if (!st.vault_creds) return [];
  const key = await crypto.subtle.importKey('raw', _bgB64(v.k), { name: 'AES-GCM' }, false, ['decrypt']);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: _bgB64(st.vault_creds.iv) }, key, _bgB64(st.vault_creds.ct));
  const arr = JSON.parse(new TextDecoder().decode(pt));
  return Array.isArray(arr) ? arr : [];
}

// 🔓 금고가 잠겼을 때 쓰는 '처음 10초' 미리보기 사본 (popup/vault.js vaultWriteCardCache)
async function _bgCardCache() {
  const st = await chrome.storage.local.get(['card_cache', 'card_dev_key', 'credPreviewNoPin']);
  if (st.credPreviewNoPin === false || !st.card_cache || !st.card_dev_key) return null;
  const key = await crypto.subtle.importKey('raw', _bgB64(st.card_dev_key), { name: 'AES-GCM' }, false, ['decrypt']);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: _bgB64(st.card_cache.iv) }, key, _bgB64(st.card_cache.ct));
  const arr = JSON.parse(new TextDecoder().decode(pt));
  return Array.isArray(arr) ? arr : null;
}

async function _bgCredCardLookup(req, sender) {
  const url = (sender && (sender.url || (sender.tab && sender.tab.url))) || '';
  const tabId = sender && sender.tab && sender.tab.id;
  const local = await chrome.storage.local.get(['credCardAuto', 'vault_meta', CRED_SITES_KEY]);
  // 내장 보험사 주소 + 사용자가 계정에 연결한 주소
  const lk = _credLookupUrl(url, local[CRED_SITES_KEY] || []);
  const names = lk.names;
  if (!names.length && !lk.cids.length) return { ok: true, show: false };
  if (!local.vault_meta) return { ok: true, show: false };                  // 금고를 아직 안 만듦
  if (local.credCardAuto === false && !req.force) return { ok: true, show: false };

  let host = '';
  try { host = new URL(url).hostname; } catch (e) {}
  const base = _credBaseDomain(host);
  const sess = await chrome.storage.session.get(CRED_CARD_SHOWN_KEY);
  const shown = (sess && sess[CRED_CARD_SHOWN_KEY]) || {};
  const already = tabId != null && Array.isArray(shown[tabId]) && shown[tabId].includes(base);

  let creds;
  try { creds = await _bgVaultCreds(); } catch (e) { creds = null; }
  const markShown = async () => {
    if (tabId == null) return;
    shown[tabId] = Array.from(new Set((shown[tabId] || []).concat(base)));
    await chrome.storage.session.set({ [CRED_CARD_SHOWN_KEY]: shown });
  };
  if (creds === null) {                                                     // 잠김
    if (already && !req.force) return { ok: true, show: false, pill: true };
    // 처음 자동으로 뜰 때만 PIN 없이 10초 미리보기 (🔑 버튼으로 다시 열 때는 안 됨 — 반복 열람 방지)
    if (!already && !req.force) {
      let pre = null;
      try { pre = await _bgCardCache(); } catch (e) { pre = null; }
      const hits = (pre || []).filter(c => _credMatchLookup(c, lk));
      if (hits.length) { await markShown(); return { ok: true, show: true, names, items: hits, previewSec: 10 }; }
    }
    await markShown();
    return { ok: true, show: true, locked: true, names };
  }
  const items = creds.filter(c => _credMatchLookup(c, lk))
    .map(c => ({ doc_id: c.doc_id || '', 보험사: c['보험사'] || '', ID: c['ID'] || '', 비밀번호: c['비밀번호'] || '', 생년월일: c['생년월일'] || '', 년월일: c['년월일'] || '', 비고: c['비고'] || '' }));
  if (!items.length) return { ok: true, show: false };
  if (already && !req.force) return { ok: true, show: false, pill: true };
  await markShown();
  return { ok: true, show: true, names, items };
}

// ✏️ 사이트 카드에서 계정 고치기 (2026-12-08 요청) — 금고가 열려 있을 때만, 이 페이지 보험사 계정만 고칠 수 있다.
//   고친 항목은 고친 시각(_u)을 새로 찍어 폴더·클라우드 동기화 때 '나중에 고친 쪽'으로 퍼진다.
async function _bgCredCardSave(req, sender) {
  const sess = await chrome.storage.session.get('vault_session');
  const v = sess && sess.vault_session;
  if (!v || !v.k || !(v.exp > Date.now())) return { ok: false, locked: true, error: 'PC 금고가 잠겨 있습니다 — 확장 아이콘을 눌러 PIN 을 입력한 뒤 저장해 주세요' };
  const url = (sender && (sender.url || (sender.tab && sender.tab.url))) || '';
  const local = await chrome.storage.local.get(['vault_creds', CRED_SITES_KEY]);
  if (!local.vault_creds) return { ok: false, error: '저장된 계정이 없습니다' };
  const lk = _credLookupUrl(url, local[CRED_SITES_KEY] || []);
  const key = await crypto.subtle.importKey('raw', _bgB64(v.k), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: _bgB64(local.vault_creds.iv) }, key, _bgB64(local.vault_creds.ct));
  const arr = JSON.parse(new TextDecoder().decode(pt));
  const it = Array.isArray(arr) && arr.find(c => c.doc_id && c.doc_id === req.doc_id);
  if (!it || !_credMatchLookup(it, lk)) return { ok: false, error: '이 사이트의 계정만 고칠 수 있습니다' };
  const f = req.fields || {};
  ['ID', '비밀번호', '생년월일', '년월일', '비고'].forEach(k => { if (typeof f[k] === 'string') it[k] = f[k].slice(0, 200); });
  it._u = Date.now();
  const enc = async (k, text) => { const iv = crypto.getRandomValues(new Uint8Array(12)); const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode(text)); const b = x => { const u = new Uint8Array(x); let s2 = ''; for (let i = 0; i < u.length; i++) s2 += String.fromCharCode(u[i]); return btoa(s2); }; return { iv: b(iv), ct: b(ct) }; };
  await chrome.storage.local.set({ vault_creds: await enc(key, JSON.stringify(arr)) });
  // 🔓 PIN 없이 보는 10초 미리보기 사본도 같이 고침 (켜 둔 경우만)
  try {
    const st = await chrome.storage.local.get(['card_cache', 'card_dev_key', 'credPreviewNoPin']);
    if (st.credPreviewNoPin !== false && st.card_dev_key) {
      const dk = await crypto.subtle.importKey('raw', _bgB64(st.card_dev_key), { name: 'AES-GCM' }, false, ['encrypt']);
      const items = arr.map(c => ({ doc_id: c.doc_id || '', 보험사: c['보험사'] || '', ID: c['ID'] || '', 비밀번호: c['비밀번호'] || '', 생년월일: c['생년월일'] || '', 년월일: c['년월일'] || '', 비고: c['비고'] || '' }));
      await chrome.storage.local.set({ card_cache: await enc(dk, JSON.stringify(items)) });
    }
  } catch (e) {}
  // 열려 있는 팝업·PC 워크스페이스가 있으면 동기화하라고 알림 (없으면 다음에 열 때 _u 로 맞춰짐)
  try { chrome.runtime.sendMessage({ action: 'vaultChangedBg', name: 'creds' }, () => void chrome.runtime.lastError); } catch (e) {}
  return { ok: true, item: { doc_id: it.doc_id, 보험사: it['보험사'] || '', ID: it['ID'] || '', 비밀번호: it['비밀번호'] || '', 생년월일: it['생년월일'] || '', 년월일: it['년월일'] || '', 비고: it['비고'] || '' } };
}
chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
  if (!req || req.action !== 'credCardSave') return;
  _bgCredCardSave(req, sender).then(sendResponse).catch(e => sendResponse({ ok: false, error: String(e && e.message || e) }));
  return true;
});

chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
  if (!req || req.action !== 'credCardLookup') return;
  _bgCredCardLookup(req, sender).then(sendResponse).catch(e => sendResponse({ ok: false, error: String(e && e.message || e) }));
  return true;
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  try {
    const sess = await chrome.storage.session.get(CRED_CARD_SHOWN_KEY);
    const shown = (sess && sess[CRED_CARD_SHOWN_KEY]) || {};
    if (shown[tabId]) { delete shown[tabId]; await chrome.storage.session.set({ [CRED_CARD_SHOWN_KEY]: shown }); }
  } catch (e) {}
});

// ═══════════════════════════════════════════════════════════════════
// 🌐 사용자가 계정에 연결한 보험사 주소에도 계정 카드(insurer-card.js)를 띄운다
//   manifest 에는 내장 보험사 도메인만 있으므로, 'cred_sites' 의 나머지 도메인은 실행 중에
//   content script 로 등록한다(크롬을 다시 켜도 유지). 목록이 바뀌면 다시 맞춘다.
// ═══════════════════════════════════════════════════════════════════
const USER_CARD_SCRIPT_ID = 'insurer-card-user';
async function _bgSyncUserCardScript() {
  try {
    const st = await chrome.storage.local.get(CRED_SITES_KEY);
    const builtin = _credBuiltinBases();
    const bases = Array.from(new Set((st[CRED_SITES_KEY] || []).map(m => m && m.base).filter(b => b && !builtin.has(b))));
    const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [USER_CARD_SCRIPT_ID] }).catch(() => []);
    if (!bases.length) {
      if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: [USER_CARD_SCRIPT_ID] });
      return;
    }
    const script = {
      id: USER_CARD_SCRIPT_ID,
      matches: bases.flatMap(b => [`https://*.${b}/*`, `http://*.${b}/*`]),
      js: ['insurer-card.js'], runAt: 'document_idle', persistAcrossSessions: true
    };
    if (existing.length) await chrome.scripting.updateContentScripts([script]);
    else await chrome.scripting.registerContentScripts([script]);
  } catch (e) { console.warn('[bg] 사용자 보험사 주소 등록 실패', e); }
}
chrome.runtime.onInstalled.addListener(_bgSyncUserCardScript);
chrome.runtime.onStartup.addListener(_bgSyncUserCardScript);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[CRED_SITES_KEY]) _bgSyncUserCardScript();
});

// ═══════════════════════════════════════════════════════════════════
// 🖍 보장분석 화면 표시 저장 (content/annotate.js)
//   고객별 형광펜·고친 글자·보험 순서를 이 PC 전용 키(anno_dev_key)로 암호화해 anno_c_<고객번호> 에 둔다.
//   (고친 글자에 고객 정보가 들어갈 수 있어서 평문으로 두지 않음)
// ═══════════════════════════════════════════════════════════════════
async function _bgAnnoKey() {
  let st = await chrome.storage.local.get('anno_dev_key');
  if (!st.anno_dev_key) {
    const raw = crypto.getRandomValues(new Uint8Array(32));
    let s = ''; raw.forEach(b => { s += String.fromCharCode(b); });
    await chrome.storage.local.set({ anno_dev_key: btoa(s) });
    st = await chrome.storage.local.get('anno_dev_key');
  }
  return crypto.subtle.importKey('raw', _bgB64(st.anno_dev_key), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}
function _bgB64enc(buf) { const b = new Uint8Array(buf); let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s); }
async function _bgAnno(req) {
  const cid = String(req.cid || '').replace(/[^0-9]/g, '');
  if (!cid) return { ok: false, error: '고객번호 없음' };
  const k = 'anno_c_' + cid;
  const key = await _bgAnnoKey();
  if (req.action === 'annoLoad') {
    const st = await chrome.storage.local.get(k);
    if (!st[k] || st[k].empty) return { ok: true, data: null };
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: _bgB64(st[k].iv) }, key, _bgB64(st[k].ct));
    return { ok: true, data: JSON.parse(new TextDecoder().decode(pt)) };
  }
  const at = Date.now();
  await _bgAnnoPut(key, k, req.data, at);
  return { ok: true, at };
}
// 표시가 하나도 없으면 '비었음 + 시각' 만 남김 — 📁 폴더 동기화가 지운 것을 다른 PC 에도 반영하도록
function _bgAnnoEmpty(d) {
  return !Object.values(d || {}).some(v => Array.isArray(v) ? v.length : v && typeof v === 'object' ? Object.keys(v).length : !!v);
}
async function _bgAnnoPut(key, k, d, at) {
  if (_bgAnnoEmpty(d)) { await chrome.storage.local.set({ [k]: { empty: 1, at } }); return; }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(d)));
  await chrome.storage.local.set({ [k]: { iv: _bgB64enc(iv), ct: _bgB64enc(ct), at } });
}
// 📁 폴더 동기화(popup/syncfolder.js)용 — 모든 고객 표시를 꺼내고/나중에 고친 것만 받아 넣음
async function _bgAnnoSync(req) {
  const key = await _bgAnnoKey();
  const all = await chrome.storage.local.get(null);
  if (req.action === 'annoExport') {
    const recs = {};
    for (const [k, v] of Object.entries(all)) {
      if (!/^anno_c_\d+$/.test(k) || !v) continue;
      let data = null;
      if (!v.empty) { try { data = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: _bgB64(v.iv) }, key, _bgB64(v.ct)))); } catch (e) { continue; } }
      recs[k.slice(7)] = { at: v.at || 0, data };
    }
    return { ok: true, recs };
  }
  let n = 0;
  for (const [cid, r] of Object.entries(req.recs || {})) {
    if (!/^\d+$/.test(cid) || !r) continue;
    const k = 'anno_c_' + cid, cur = all[k];
    if (cur && (cur.at || 0) >= (r.at || 0)) continue;
    await _bgAnnoPut(key, k, r.data, r.at || Date.now()); n++;
  }
  return { ok: true, n };
}
chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
  if (req && (req.action === 'annoExport' || req.action === 'annoImport')) {
    if (!sender || !String(sender.url || '').startsWith(chrome.runtime.getURL(''))) return;   // 확장 화면(팝업·워크스페이스)만
    _bgAnnoSync(req).then(sendResponse).catch(e => sendResponse({ ok: false, error: String(e && e.message || e) }));
    return true;
  }
  if (!req || (req.action !== 'annoLoad' && req.action !== 'annoSave')) return;
  _bgAnno(req).then(sendResponse).catch(e => sendResponse({ ok: false, error: String(e && e.message || e) }));
  return true;
});

// ═══════════════════════════════════════════════════════════════════
// 🪟 고객관리 팝업 창 — popup.html?full=1&tab=cust&solo=1 을 작은 창으로 (이미 열려 있으면 앞으로)
//   위치·크기는 창이 기억(cu_solo_bounds). 팝업 버튼 · 단축키(Alt+Shift+C)로 연다.
// ═══════════════════════════════════════════════════════════════════
async function _bgOpenCustomerSolo() {
  const base = chrome.runtime.getURL('popup.html');
  try {
    const tabs = await chrome.tabs.query({ url: base + '*' });
    const t = (tabs || []).find(x => /[?&]solo=1/.test(x.url || ''));
    if (t) { await chrome.windows.update(t.windowId, { focused: true, state: 'normal' }); return; }
  } catch (e) {}
  const st = await chrome.storage.local.get('cu_solo_bounds');
  const b = st.cu_solo_bounds || {};
  const opt = { url: base + '?full=1&tab=cust&solo=1', type: 'popup', width: b.width || 560, height: b.height || 820, focused: true };
  if (b.left != null && b.top != null) { opt.left = b.left; opt.top = b.top; }
  try { await chrome.windows.create(opt); }
  catch (e) { delete opt.left; delete opt.top; await chrome.windows.create(opt); }   // 저장된 위치가 화면 밖이면 기본 위치로
}
chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
  if (!req || req.action !== 'cuOpenSolo') return;
  _bgOpenCustomerSolo().then(() => sendResponse({ ok: true })).catch(e => sendResponse({ ok: false, error: String(e) }));
  return true;
});
try { chrome.commands.onCommand.addListener(cmd => { if (cmd === 'open-customers') _bgOpenCustomerSolo(); }); } catch (e) {}

// 👤 토스 CRM 고객정보 화면의 [고객등록] / [정보 업데이트] (content/crm-regbtn.js, 사용자 요청 2026-12-07)
//   읽은 고객정보는 chrome.storage.session 에만 잠깐 두고(디스크 X) 확장 고객 창(popup/crmreg.js)이 받아 PIN 금고에 저장한다.
chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
  if (!req || req.action !== 'crmRegOpen') return;
  chrome.storage.local.get(['extAuthOK'], async v => {
    if (!v || v.extAuthOK !== true) { sendResponse({ ok: false, error: '확장 로그인·관리자 승인이 필요합니다.' }); return; }
    try {
      await chrome.storage.session.set({ crmreg_pending: Object.assign({}, req.payload || {}, { tabId: sender && sender.tab ? sender.tab.id : null }) });
      await _bgOpenCustomerSolo();
      sendResponse({ ok: true });
    } catch (e) { sendResponse({ ok: false, error: String(e && e.message || e) }); }
  });
  return true;
});

// 🎨 페인트프로 편집기 열기 (content/paint-pro.js) — 확장 버튼에서 시작하면 페이지의 window.open 이
//   팝업 차단에 막히므로 여기서 새 탭으로 연다. 보낸 탭 바로 옆에.
chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
  if (!req || req.action !== 'paintProOpenEditor') return;
  const url = String(req.url || '');
  if (!/^https:\/\/tossinssu-pro\.vercel\.app\//.test(url)) { sendResponse({ ok: false }); return; }
  const opt = { url, active: true };
  if (sender && sender.tab) { opt.index = sender.tab.index + 1; opt.openerTabId = sender.tab.id; opt.windowId = sender.tab.windowId; }
  chrome.tabs.create(opt).then(() => sendResponse({ ok: true })).catch(e => sendResponse({ ok: false, error: String(e) }));
  return true;
});

// 🗂 PC 워크스페이스 (workspace.html) — 이미 열려 있으면 그 탭으로, 없으면 새 탭
async function _bgOpenPcWorkspace(hash) {
  const url = chrome.runtime.getURL('workspace.html'), full = url + (hash ? '#' + hash : '');
  try {
    const tabs = await chrome.tabs.query({ url: url + '*' });
    if (tabs && tabs[0]) { await chrome.tabs.update(tabs[0].id, Object.assign({ active: true }, hash ? { url: full } : {})); await chrome.windows.update(tabs[0].windowId, { focused: true }); return; }
  } catch (e) {}
  await chrome.tabs.create({ url: full, active: true });
}
chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
  if (!req || req.action !== 'openPcWorkspace') return;
  _bgOpenPcWorkspace(req.hash).then(() => sendResponse({ ok: true })).catch(e => sendResponse({ ok: false, error: String(e) }));
  return true;
});
try { chrome.commands.onCommand.addListener(cmd => { if (cmd === 'open-pc-workspace') _bgOpenPcWorkspace(); }); } catch (e) {}


// ═══════════════════════════════════════════════════════════════
// 🆕 업데이트 확인 — GitHub 의 manifest.json 버전만 읽는다 (보내는 데이터 없음)
//   새 버전이 있으면 확장 아이콘에 'NEW' 표시, 팝업이 안내 띠를 보여 준다.
// ═══════════════════════════════════════════════════════════════
const UPD_MANIFEST_URL = 'https://raw.githubusercontent.com/famsolution/toss-crm-extractor/main/manifest.json';
function _updNewer(a, b) {   // a 가 b 보다 새 버전이면 true
  const x = String(a || '').split('.').map(n => parseInt(n, 10) || 0), y = String(b || '').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); }
  return false;
}
async function _updCheck() {
  const cur = chrome.runtime.getManifest().version;
  let latest = '';
  try {
    const r = await fetch(UPD_MANIFEST_URL + '?t=' + Date.now(), { cache: 'no-store' });
    if (r.ok) latest = String((await r.json()).version || '');
  } catch (e) { return null; }
  if (!latest) return null;
  const has = _updNewer(latest, cur);
  await chrome.storage.local.set({ updLatest: latest, updCheckedAt: Date.now() });
  try {
    await chrome.action.setBadgeText({ text: has ? 'NEW' : '' });
    if (has) await chrome.action.setBadgeBackgroundColor({ color: '#F97316' });
  } catch (e) {}
  // ⬆ 폴더를 골라 두었으면 확장을 열지 않아도 바로 설치 → 다시 시작
  if (has) { const a = await _updAutoApply(latest); if (a && a.ok) return { cur, latest, has, applied: a.v }; }
  // 새 버전을 처음 알게 되면 한 번 알림 (자동 설치를 못 했을 때만)
  if (has) {
    const st = await chrome.storage.local.get(['updNotified', 'updAuto']);
    if (st.updNotified !== latest) {
      await chrome.storage.local.set({ updNotified: latest });
      try {
        chrome.notifications.create('sdh-update', { type: 'basic', iconUrl: 'icons/icon128.png', title: '상담 도우미 새 버전 v' + latest,
          message: '확장을 열어 [⬆ 지금 업데이트] 를 눌러 주세요.' });
      } catch (e) {}
    }
  }
  return { cur, latest, has };
}
// 화면 없는 문서(updater.html)에서 골라 둔 폴더에 덮어쓰기 — 크롬 폴더 허락이 살아 있을 때만
let _updApplying = false;
async function _updAutoApply(latest) {
  if (_updApplying) return null;
  try {
    const st = await chrome.storage.local.get(['updAuto', 'updBusyAt']);
    if (st.updAuto === false) return null;
    if (st.updBusyAt && Date.now() - st.updBusyAt < 90000) return null;   // 팝업이 지금 설치 중
    if (!chrome.offscreen) return null;
    _updApplying = true;
    await chrome.storage.local.set({ updBusyAt: Date.now() });
    try { if (!(await chrome.offscreen.hasDocument())) await chrome.offscreen.createDocument({ url: 'updater.html', reasons: ['BLOBS'], justification: '새 버전 zip 을 풀어 확장 폴더에 쓰기' }); } catch (e) {}
    const r = await new Promise(res => chrome.runtime.sendMessage({ action: 'updApplyOffscreen', cur: chrome.runtime.getManifest().version, name: chrome.runtime.getManifest().name }, x => { void chrome.runtime.lastError; res(x || null); }));
    try { await chrome.offscreen.closeDocument(); } catch (e) {}
    if (r && r.ok) {
      await chrome.storage.local.set({ updLastApplied: { v: r.v, at: Date.now() }, updBusyAt: 0 });
      try { chrome.notifications.create('sdh-updated', { type: 'basic', iconUrl: 'icons/icon128.png', title: '상담 도우미 v' + r.v + ' 설치 완료', message: '자동으로 업데이트했습니다. 열려 있는 CRM 탭은 새로고침해 주세요.' }); } catch (e) {}
      setTimeout(() => { try { chrome.runtime.reload(); } catch (e) {} }, 800);
    } else await chrome.storage.local.set({ updBusyAt: 0, updAutoWhy: r ? r.why : 'noreply' });
    return r;
  } catch (e) { try { await chrome.storage.local.set({ updBusyAt: 0 }); } catch (_) {} return null; }
  finally { _updApplying = false; }
}
chrome.runtime.onInstalled.addListener(() => { chrome.alarms.create('tce-update-check', { periodInMinutes: 30 }); _updCheck(); });
chrome.runtime.onStartup.addListener(() => { chrome.alarms.create('tce-update-check', { periodInMinutes: 30 }); _updCheck(); });
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'tce-update-check') _updCheck(); });

// 🔐 승인 상태 다시 확인 — 6시간마다 보이지 않는 문서(authcheck.html)에서 Firebase 로 한 번 (Firestore 읽기 1번)
//   팝업은 이 결과(12시간 안)를 믿고 Firebase 없이 바로 열린다. 관리자가 승인을 끄면 다음 확인 때 반영.
async function _bgAuthCheck() {
  try {
    if (!chrome.offscreen) return;
    const st = await chrome.storage.local.get(['extUid', 'extAuthAt']);
    if (!st.extUid) return;                                         // 로그인한 적 없음 — 팝업에서 로그인
    if (Date.now() - (st.extAuthAt || 0) < 5 * 3600 * 1000) return; // 최근에 확인함
    if (await chrome.offscreen.hasDocument()) return;               // 업데이트 중이면 다음에
    await chrome.offscreen.createDocument({ url: 'authcheck.html', reasons: ['LOCAL_STORAGE'], justification: '로그인·관리자 승인 상태 확인' });
    await new Promise(res => {
      const t = setTimeout(res, 60000);
      const h = m => { if (m && m.action === 'authCheckDone') { clearTimeout(t); chrome.runtime.onMessage.removeListener(h); res(); } };
      chrome.runtime.onMessage.addListener(h);
    });
    try { await chrome.offscreen.closeDocument(); } catch (e) {}   // 우리가 연 문서만 닫음
  } catch (e) {}
}
try { chrome.alarms.get('sdh-authcheck', a => { if (!a) chrome.alarms.create('sdh-authcheck', { delayInMinutes: 2, periodInMinutes: 360 }); }); } catch (e) {}
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'sdh-authcheck') _bgAuthCheck(); });
chrome.notifications.onClicked.addListener(id => { if (id === 'sdh-update') { chrome.tabs.create({ url: chrome.runtime.getURL('popup.html?full=1&upd=1') }); chrome.notifications.clear(id); } });
chrome.runtime.onMessage.addListener((msg, sender, send) => {
  if (msg && msg.action === 'updCheckNow') { _updCheck().then(r => send(r || { error: 'offline' })); return true; }
  if (msg && msg.action === 'updReload') { send({ ok: true }); setTimeout(() => chrome.runtime.reload(), 150); return true; }
});


// ═══════════════════════════════════════════════════════════════════
// 🔄 캘린더 동기화를 백그라운드에서도 — 워크스페이스 창을 닫아 둬도 3분마다
//   네이버 ↔ 확장 ↔ 웹 워크스페이스를 맞춘다 (사용자가 설정에서 켠 곳만, popup/calsync.js 그대로 사용).
//   금고 키는 PIN 을 넣은 뒤 6시간 동안 chrome.storage.session(메모리)에만 있으므로 그 동안만 동작.
// ═══════════════════════════════════════════════════════════════════
try {
  if (typeof document === 'undefined') {   // 서비스 워커에는 화면이 없음 — 이벤트만 받는 빈 문서로 대신
    const d = new EventTarget();
    d.visibilityState = 'hidden'; d.querySelector = () => null; d.querySelectorAll = () => []; d.getElementById = () => null;
    self.document = d;
  }
  importScripts('popup/vault.js', 'popup/calsync.js', 'popup/custsync.js');
  if (typeof _gcUserIds !== 'function') {
    // 웹 계정 이름 — popup/gcontacts.js 의 같은 함수에서 화면 의존(로그인 객체)만 뺀 것
    self._gcUserIds = async function () {
      const st = await new Promise(r => { try { chrome.storage.local.get(['gcContactUserId', 'extEmail'], v => r(v || {})); } catch (e) { r({}); } });
      const out = [], add = v => { v = String(v || '').trim(); if (v && !out.includes(v)) out.push(v); };
      add(st.gcContactUserId); const em = String(st.extEmail || '').trim(); add(em); if (em.includes('@')) add(em.split('@')[0]);
      return out;
    };
  }
} catch (e) { console.warn('[bg] 캘린더 동기화 준비 실패', e); }
async function _bgCalSync() {
  try {
    if (typeof csSync !== 'function') return;
    const o = await csOptions(), co = await cusOptions(); if (!o.web && !o.naver && !co.on) return;
    if (!vaultIsUnlocked()) await _vRestoreBg();   // 화면이 잠겼어도 이번 브라우저 세션에 PIN 을 넣었으면 계속
    if (!vaultIsUnlocked()) return;   // 크롬을 새로 켠 뒤 아직 PIN 을 안 넣음 — 워크스페이스에서 PIN 입력하면 다시 시작
    const r1 = co.on ? await cusSync({}) : null;
    const r2 = (o.web || o.naver) ? await csSync({}) : null;
    // 화면이 잠긴 동안 들어온 변경 기록 (PIN 을 넣으면 워크스페이스가 알려 줌) — 개수 문구만, 개인정보 없음
    const real = x => (x || []).filter(t => t && !/바뀐 것 없음|변경 없음/.test(t));
    if (real(r1).length || real(r2).length) {
      const st = await chrome.storage.local.get(['sync_bglog']);
      const log = (st.sync_bglog || []).concat([{ at: Date.now(), cust: real(r1), cal: real(r2) }]).slice(-30);
      await chrome.storage.local.set({ sync_bglog: log });
    }
  } catch (e) { console.warn('[bg] 캘린더 동기화', e); }
}
// 💾 확장 고객 창에서 고객을 저장한 직후 — 웹 워크스페이스와 바로 맞춤 (popup/crmreg.js 가 요청)
chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
  if (!req || req.action !== 'custSyncNow') return;
  (async () => {
    try {
      if (typeof cusSync !== 'function') return sendResponse({ ok: false });
      const co = await cusOptions(); if (!co.on) return sendResponse({ ok: false, off: true });
      if (!vaultIsUnlocked()) await _vRestoreBg();
      if (!vaultIsUnlocked()) return sendResponse({ ok: false, locked: true });
      const r = await cusSync({});
      sendResponse({ ok: true, r });
    } catch (e) { sendResponse({ ok: false, error: String(e && e.message || e) }); }
  })();
  return true;
});
function _bgCalAlarm() { try { chrome.alarms.get('sdh-calsync', a => { if (!a) chrome.alarms.create('sdh-calsync', { delayInMinutes: 1, periodInMinutes: 10 }); else if (a.periodInMinutes !== 10) { chrome.alarms.clear('sdh-calsync', () => chrome.alarms.create('sdh-calsync', { delayInMinutes: 1, periodInMinutes: 10 })); } }); } catch (e) {} }
_bgCalAlarm();
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'sdh-calsync') _bgCalSync(); });
// PIN 을 넣으면(세션 키가 생기면) 바로 한 번
let _bgCalT = null;
try {
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'session' && ((ch.vault_session && ch.vault_session.newValue) || (ch.vault_bgkey && ch.vault_bgkey.newValue))) { clearTimeout(_bgCalT); _bgCalT = setTimeout(_bgCalSync, 4000); }
    // 어느 화면에서든 고객·일정을 저장하면 곧바로 웹·네이버로 (실시간에 가깝게)
    if (area === 'local' && (ch.vault_customers || ch.vault_events)) { clearTimeout(_bgCalT); _bgCalT = setTimeout(_bgCalSync, 2500); }
  });
} catch (e) {}

// 📤 보험료 비교 화면의 [보장분석으로 보내기] → 보내기 창(pcsend.html) 열기 (2026-12-06)
//   내용은 chrome.storage.session(메모리, 디스크 X, 확장 화면만 읽음)에 잠깐 두고, 창이 PIN·폴더 권한을 받아 보낸다.
chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
  if (!req || req.action !== 'pcSendOpen') return;
  (async () => {
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    await chrome.storage.session.set({ ['pcsend_' + id]: req.data });
    await chrome.windows.create({ url: chrome.runtime.getURL('pcsend.html?id=' + id), type: 'popup', width: 480, height: 640, focused: true });
    return { ok: true };
  })().then(sendResponse).catch(e => sendResponse({ ok: false, error: String(e && e.message || e) }));
  return true;
});

// ↩ 보험료 비교 화면의 [지난 조건 다시 넣기] → 기록 고르기 창 (pcsend.html?mode=refill) — 고른 기록은 그 탭으로 돌려보냄
chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
  if (!req || req.action !== 'pcRefillOpen') return;
  const tabId = sender && sender.tab && sender.tab.id;
  if (tabId == null) { sendResponse({ ok: false, error: '탭을 찾지 못함' }); return; }
  (async () => {
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    await chrome.storage.session.set({ ['pcrefill_' + id]: { tab: tabId, q: String(req.q || '').slice(0, 40) } });   // 고객 이름은 주소에 넣지 않음
    await chrome.windows.create({ url: chrome.runtime.getURL('pcsend.html?mode=refill&id=' + id), type: 'popup', width: 760, height: 640, focused: true });
    return { ok: true };
  })().then(sendResponse).catch(e => sendResponse({ ok: false, error: String(e && e.message || e) }));
  return true;
});
