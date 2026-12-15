// 🔐 offscreen 승인 확인 (authcheck.html) — ext-auth-gate.js 와 같은 판단: 로그인 + extUsers/{uid}.active === true
//   결과를 extAuthOK·extAuthAt 에 저장하고 백그라운드에 끝났다고 알린다. 화면·개인정보 없음, Firestore 읽기 1번.
(function () {
  function done(v, user) {
    const o = v ? { extAuthOK: true, extAuthAt: Date.now(), extUid: (user && user.uid) || '', extEmail: (user && user.email) || '' }
                : { extAuthOK: false, extAuthAt: Date.now() };
    chrome.storage.local.set(o, () => { try { chrome.runtime.sendMessage({ action: 'authCheckDone', ok: !!v }); } catch (e) {} });
  }
  if (!window._fbAuth || !window._fbDb) { try { chrome.runtime.sendMessage({ action: 'authCheckDone', error: 'firebase' }); } catch (e) {} return; }
  let first = true;
  window._fbAuth.onAuthStateChanged(async user => {
    if (!first) return; first = false;
    if (!user) { done(false); return; }
    try {
      const doc = await window._fbDb.collection('extUsers').doc(user.uid).get();
      done(!!(doc.exists && doc.data() && doc.data().active === true), user);
    } catch (e) {
      // 네트워크 문제 등으로 못 읽으면 기존 상태를 그대로 둔다 (승인을 함부로 끄지 않음)
      try { chrome.runtime.sendMessage({ action: 'authCheckDone', error: String(e && e.message || e) }); } catch (_) {}
    }
  });
})();
