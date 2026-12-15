// ═══════════════════════════════════════════════════════════════════
// 💾 PC 보장분석 앱으로 보내기 (사용자 요청 2026-12-06)
//   · '📤 프로그램 적용' 의 보장분석(표준)·가설계 전송을 웹(Vercel 보장분석)으로 보내지 않고,
//     📁 폴더 동기화로 연결한 폴더의 '보장분석/받은함' 에 파일 1개로 넣는다.
//   · PC 보장분석 앱(Claude 데스크톱에 '앱으로 설치'한 토스 보장분석 Pro)이 그 폴더를 보고 있다가
//     자동으로 불러와 적용하고 '받은함/처리됨' 으로 옮긴다. 폴더가 원드라이브/구글드라이브로
//     동기화되므로 다른 PC 의 앱에서도 받는다.
//   · 파일은 금고와 같은 PIN 키(폴더 금고 파일의 salt)로 AES-GCM 암호화 — 평문을 쓰지 않는다.
//   · 폴더 권한이 꺼져 있으면(크롬 재시작 후 등) 암호화한 채로 대기열(chrome.storage.local)에 두고,
//     큰 창에서 [📁 다시 허용] 하거나 동기화가 돌 때 보낸다.
//   의존: popup/vault.js, popup/syncfolder.js (_sfHandle/_sfPerm/_sfRead/_sfWrite/_sfStamp/_sfAskPin)
// ═══════════════════════════════════════════════════════════════════
const PB_DIR = '보장분석';
const PB_INBOX = '받은함';
const PB_OUTBOX_KEY = 'pcbox_outbox';
const PB_APP = 'tossinssu-pc';

function _pbStore(get, obj) {
  return new Promise(r => { try { obj ? chrome.storage.local.set(obj, () => r()) : chrome.storage.local.get(get, v => r(v || {})); } catch (e) { r({}); } });
}

// 폴더 금고 파일 기준 키 — PC 앱도 같은 파일의 meta 로 PIN 을 확인한다.
async function _pbFolderKey(h) {
  const text = await _sfRead(h, SF_FILE);
  if (!text) throw new Error('동기화 폴더에 금고 파일(' + SF_FILE + ')이 아직 없습니다.\n설정 → 📁 폴더 동기화에서 [지금 동기화] 를 한 번 눌러 주세요.');
  let meta = null;
  try { meta = JSON.parse(text).meta; } catch (e) {}
  if (!meta || !meta.salt) throw new Error('동기화 폴더의 ' + SF_FILE + ' 를 읽지 못했습니다.');
  if (!vaultIsUnlocked() && !(await vaultAskPin('PC 보장분석 앱으로 보내려면 PIN 이 필요합니다.'))) return null;
  const localMeta = await vaultMeta();
  if (localMeta && localMeta.salt === meta.salt) return { key: vaultCurrentKey(), salt: meta.salt };
  const key = await _sfAskPin(meta, '동기화 폴더 파일은 다른 PIN 으로 잠겨 있습니다.\n그 파일의 PIN 을 입력하세요.');
  return key ? { key, salt: meta.salt } : null;
}

async function _pbWrite(h, name, rec) {
  const d1 = await h.getDirectoryHandle(PB_DIR, { create: true });
  const d2 = await d1.getDirectoryHandle(PB_INBOX, { create: true });
  await _sfWrite(d2, name, JSON.stringify(rec));
}

// kind: 'standard'(보장분석 텍스트) | 'plan'(가설계 보험료 비교)
// 반환: { ok, queued, reason }
async function pcboxSend(kind, payload) {
  const h = await _sfHandle().catch(() => null);
  if (!h) return { ok: false, reason: 'nofolder' };
  // 권한 확인을 먼저: 금고 파일을 읽으려면 폴더 권한이 필요하다.
  if (!(await _sfPerm(h, sfIsFull()))) {
    // 권한이 없으면 키를 정할 수 없으므로, 이 PC 금고 키로 잠가 대기열에 둔다(보낼 때 폴더 키로 다시 잠금).
    if (!vaultIsUnlocked() && !(await vaultAskPin('PC 보장분석 앱으로 보내려면 PIN 이 필요합니다.'))) return { ok: false, reason: 'pin' };
    const box = await vaultEncryptWith(vaultCurrentKey(), JSON.stringify(payload));
    const q = (await _pbStore([PB_OUTBOX_KEY]))[PB_OUTBOX_KEY] || [];
    q.push({ kind, at: Date.now(), box });
    await _pbStore(null, { [PB_OUTBOX_KEY]: q.slice(-10) });
    return { ok: false, queued: true, reason: 'perm' };
  }
  const fk = await _pbFolderKey(h);
  if (!fk) return { ok: false, reason: 'pin' };
  const at = Date.now();
  const rec = { app: PB_APP, v: 1, kind, at, salt: fk.salt, box: await vaultEncryptWith(fk.key, JSON.stringify(payload)) };
  await _pbWrite(h, _sfStamp(new Date(at)) + '_' + Math.random().toString(36).slice(2, 8) + '.json', rec);
  return { ok: true };
}

// 대기열 보내기 — 폴더 권한이 있고 금고가 열려 있을 때만(자동 실행은 조용히 건너뜀)
async function pcboxFlush() {
  const q = (await _pbStore([PB_OUTBOX_KEY]))[PB_OUTBOX_KEY] || [];
  if (!q.length || !vaultIsUnlocked()) return 0;
  const h = await _sfHandle().catch(() => null);
  if (!h || !(await _sfPerm(h, false))) return 0;
  let fk;
  try { fk = await _pbFolderKey(h); } catch (e) { return 0; }
  if (!fk) return 0;
  let n = 0;
  for (const it of q) {
    if (Date.now() - (it.at || 0) > 24 * 3600e3) continue;   // 하루 지난 건 버림(앱도 하루 지난 건 적용 안 함)
    try {
      const plain = await vaultDecryptWith(vaultCurrentKey(), it.box);
      const rec = { app: PB_APP, v: 1, kind: it.kind, at: it.at, salt: fk.salt, box: await vaultEncryptWith(fk.key, plain) };
      await _pbWrite(h, _sfStamp(new Date(it.at)) + '_' + Math.random().toString(36).slice(2, 8) + '.json', rec);
      n++;
    } catch (e) { console.warn('[pcbox] 대기열 항목 보내기 실패', e); }
  }
  await _pbStore(null, { [PB_OUTBOX_KEY]: [] });
  if (n) { try { showToast('💾 대기 중이던 ' + n + '건을 PC 보장분석 앱으로 보냈습니다'); } catch (e) {} }
  return n;
}

// '📤 프로그램 적용' 에서 부르는 공통 처리: 결과 안내까지
async function pcboxSendAndReport(kind, payload, label) {
  let r;
  try { r = await pcboxSend(kind, payload); }
  catch (e) { await showAlert('PC 보장분석 앱으로 보내지 못했습니다.\n\n' + (e.message || e)); return false; }
  if (r.ok) { showToast('💾 PC 보장분석 앱으로 보냈습니다 — ' + label + ' (앱이 열려 있으면 바로 적용)'); return true; }
  if (r.queued) {
    await showAlert('📁 동기화 폴더 사용 허락이 꺼져 있어 잠시 보관했습니다.\n\n열리는 창에서 [📁 다시 허용] 을 누르면 PC 보장분석 앱으로 바로 보내집니다.');
    try { sfOpenFull(true); } catch (e) {}
    return false;
  }
  if (r.reason === 'nofolder') {
    await showAlert('PC 보장분석 앱으로 보내려면 동기화 폴더가 필요합니다.\n\n설정 → 📁 폴더 동기화에서 원드라이브/구글드라이브 폴더를 먼저 연결해 주세요.\n(PC 보장분석 앱도 같은 폴더를 씁니다)');
    return false;
  }
  return false;   // PIN 취소
}

// 동기화가 끝나거나 금고가 열리면 대기열을 보낸다
try { document.addEventListener('vault-synced', () => { pcboxFlush().catch(() => {}); }); } catch (e) {}
setTimeout(() => { pcboxFlush().catch(() => {}); }, 1500);
