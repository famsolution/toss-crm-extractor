// ═══════════════════════════════════════════════════════════════
// ⬆ 백그라운드 자동 업데이트 (화면 없는 offscreen 문서에서 실행)
//   팝업에서 한 번 골라 둔 확장 폴더(IndexedDB 'sdh-upd' → 'dir')에 크롬 허락이 살아 있으면
//   최신 릴리스 zip 을 받아 덮어쓴다. 허락이 없으면 아무것도 바꾸지 않고 'perm' 을 돌려준다(팝업이 버튼으로 안내).
//   offscreen 문서에는 chrome.runtime 만 있으므로 저장·다시 시작은 background.js 가 한다.
//   받는 것은 공개 릴리스 zip 뿐, 보내는 데이터는 없다. .bat 같은 실행 파일은 덮어쓰지 않는다.
// ═══════════════════════════════════════════════════════════════
(function () {
  const ZIP_URL = 'https://github.com/famsolution/toss-crm-extractor/releases/latest/download/sangdam-helper.zip';
  const newer = (a, b) => {
    const x = String(a || '').split('.').map(n => parseInt(n, 10) || 0), y = String(b || '').split('.').map(n => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); }
    return false;
  };
  function idb() { return new Promise((res, rej) => { const r = indexedDB.open('sdh-upd', 1); r.onupgradeneeded = () => r.result.createObjectStore('h'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
  async function getDir() { try { const db = await idb(); return await new Promise(res => { const q = db.transaction('h').objectStore('h').get('dir'); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); }); } catch (e) { return null; } }
  async function readText(dir, name) { try { return await (await (await dir.getFileHandle(name)).getFile()).text(); } catch (e) { return null; } }
  async function unzip(buf) {
    const dv = new DataView(buf), u8 = new Uint8Array(buf), out = new Map();
    let e = -1;
    for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) { if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; } }
    if (e < 0) throw new Error('받은 파일이 zip 이 아닙니다');
    const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true); const td = new TextDecoder();
    for (let k = 0; k < n; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('zip 목록이 손상되었습니다');
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
      const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
      const name = td.decode(u8.subarray(p + 46, p + 46 + nl)); p += 46 + nl + xl + cl;
      if (name.endsWith('/')) continue;
      const ds = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true);
      const raw = u8.slice(ds, ds + csize);
      let data;
      if (method === 0) data = raw;
      else if (method === 8) data = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
      else throw new Error('지원하지 않는 압축 방식: ' + name);
      out.set(name.replace(/^\.\//, ''), data);
    }
    return out;
  }
  async function writeFile(root, path, data) {
    const parts = path.split('/').filter(Boolean); if (parts.some(x => x === '..')) return;
    let d = root; for (const seg of parts.slice(0, -1)) d = await d.getDirectoryHandle(seg, { create: true });
    const w = await (await d.getFileHandle(parts[parts.length - 1], { create: true })).createWritable(); await w.write(data); await w.close();
  }
  async function run(cur, name) {
    const dir = await getDir();
    if (!dir) return { ok: false, why: 'nodir' };
    let st = 'prompt'; try { st = await dir.queryPermission({ mode: 'readwrite' }); } catch (e) {}
    if (st !== 'granted') return { ok: false, why: 'perm' };
    const mine = await (await fetch('manifest.json', { cache: 'no-store' })).text();
    const there = await readText(dir, 'manifest.json');
    if (there === null || there.trim() !== mine.trim()) return { ok: false, why: 'folder' };
    const r = await fetch(ZIP_URL + '?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return { ok: false, why: 'download ' + r.status };
    const files = await unzip(await r.arrayBuffer());
    const mf = files.get('manifest.json'); if (!mf) return { ok: false, why: 'nomanifest' };
    const nm = JSON.parse(new TextDecoder().decode(mf));
    if (nm.name !== name) return { ok: false, why: 'notours' };
    if (!newer(nm.version, cur)) return { ok: false, why: 'latest' };
    for (const f of [...files.keys()].filter(x => x !== 'manifest.json' && !/\.(bat|cmd|exe|ps1|vbs)$/i.test(x))) await writeFile(dir, f, files.get(f));
    await writeFile(dir, 'manifest.json', mf);   // 버전 표시는 맨 마지막에
    return { ok: true, v: nm.version };
  }
  chrome.runtime.onMessage.addListener((msg, sender, send) => {
    if (!msg || msg.action !== 'updApplyOffscreen') return;
    run(msg.cur, msg.name).then(send, e => send({ ok: false, why: String((e && e.message) || e) }));
    return true;
  });
})();
