# 상담 도우미 (크롬 확장)

상담 도우미 + 보험료비교 폼 자동입력. **로그인 + 관리자 승인** 권한 게이트가
들어 있습니다.

- 저장소: `https://github.com/famsolution/toss-crm-extractor.git` (branch `main`)
- 상세: `README.md`

## 구조 (MV3, 빌드 단계 없음)

| 파일 | 역할 |
| --- | --- |
| `manifest.json` | MV3 매니페스트 |
| `background.js` | 서비스 워커 |
| `content/*.js` | CRM 페이지 주입 — 데이터 추출 (10개 모듈) |
| `insurer-fill.js` | 보험사 보험료비교 폼 자동입력 |
| `pcs-clip-intercept.js` | 클립보드 인터셉트 |
| `ext-auth-gate.js` | **권한 게이트** — 승인 전 기능 차단 |
| `firebase-init.js` | Firebase 인증 초기화 |
| `popup.html` / `popup.css` / `popup/*.js` | 팝업 UI (회원가입·로그인, 8개 모듈) |
| `tools/verify.js` | 정합성 검사 (문법·참조·주입목록·금지 API) |
| `vendor/` | 외부 라이브러리 |
| `.github/` | zip 릴리스 자동 빌드 워크플로 |

주입되는 `content/*.js` 목록은 **두 곳**에 있고 서로 같아야 합니다 —
`manifest.json` 의 `content_scripts` 와 `popup/boot.js` 의 `CONTENT_SCRIPT_FILES`.
`node tools/verify.js` 가 이 일치를 검사합니다.

## 변경 후에는 `node tools/verify.js`

테스트가 없는 프로젝트입니다. 대신 이 스크립트가 문법, `manifest`/`popup.html` 의 파일
참조, 주입 목록 일치, 금지 API(`alert`/`confirm`) 잔존을 검사합니다. 릴리스 워크플로도
zip 을 만들기 전에 이걸 실행하므로, 실패하면 배포가 멈춥니다.

## 권한 게이트는 제품 요구사항입니다

이메일/비밀번호 가입 → 자동으로 **승인 대기** 상태 → 관리자가 승인 토글을 켜야 활성화.
승인 전에는 추출·자동입력이 차단됩니다. `ext-auth-gate.js`의 이 검사를 우회하거나
비활성화하는 변경은 하지 마세요.

## 배포

`.github` 워크플로가 releases/latest의 `sangdam-helper.zip`을 자동 갱신합니다.
사용자는 그 zip을 받아 `chrome://extensions`에서 압축해제 로드합니다.
버전을 올릴 때 `manifest.json`의 `version`을 함께 올리세요.

## 주의

- 고객 개인정보를 다루는 확장입니다. 추출 데이터를 로그로 남기거나 외부로 전송하는 코드를
  추가하지 마세요.
  - 예외(사용자 승인, 2026-11-27): `popup/calsync.js` 캘린더 동기화 — 사용자가 켠 경우에만 PC 워크스페이스
    일정을 웹 워크스페이스(Firestore `schedules`)·네이버 캘린더(CalDAV)와 주고받는다. 일정 외 데이터는 보내지 않는다.
    2026-12-06 사용자 요청: 웹 워크스페이스에 연동된 구글 캘린더(토큰은 웹의 `gcalToken` 함수)와도 일정을 주고받고, 네이버 ↔ 구글을 잇는다 (공유받은 다른 사람 캘린더 일정은 네이버로 보기만).
  - 📁 폴더 동기화(`popup/syncfolder.js`, 사용자 요청 2026-11-30): 사용자가 고른 원드라이브/구글드라이브 폴더의
    `상담도우미_금고.json` 에 금고(비번·고객)와 함께 보장분석 화면 표시(`anno_c_*`)도 PIN 암호화 상태로 넣는다.
    평문으로 파일에 쓰지 말 것.
  - 🔑🌐 비번 동기화(`popup/credsync.js`, 사용자 요청 2026-11-30): 사용자가 켠 경우에만 금고 `creds` 를 웹 워크스페이스
    Firestore `credentials` 와 양방향으로 맞춘다. ID·비밀번호·생년월일·년월일·비고는 금고 PIN 키로 암호화한 `enc` 로만 올리고
    (평문 칸은 비움), 웹이 PIN 으로 풀 수 있게 `vault_meta/{계정}` 에 salt·iter·check 만 올린다. PIN·평문 비번을 올리지 말 것.
    웹 쪽은 `고객관리/claude/public/js/jmin-credlock.js`.
  - 👤 고객 동기화(`popup/custsync.js`, 사용자 요청 2026-12-01): 사용자가 설정에서 켠 경우에만 금고 `customers` 를 웹 워크스페이스
    Firestore `customers`(같은 계정 owner_id)와 양방향으로 맞춘다. 사용자가 주민등록번호·건강상태까지 **그대로** 올리는 것을 골랐다
    (웹 고객과 같은 칸·같은 형식). 백그라운드(`background.js`)에서도 1분마다·저장 직후 돈다. 고객 칸 외 데이터는 보내지 않는다.
  - 💾 PC 보장분석 앱 전송(`popup/pcbox.js`, 사용자 요청 2026-12-06): '📤 프로그램 적용' 의 표준 보장분석·가설계 데이터는
    웹(Vercel 보장분석)으로 보내지 않고 📁 동기화 폴더의 `보장분석/받은함/*.json` 에 넣는다. 폴더 금고 파일의 PIN 키로
    AES-GCM 암호화한 `box` 로만 쓴다(평문 금지). Claude 데스크톱에 '앱으로 설치'한 보장분석 프로그램(토스 보장분석 Pro 아티팩트)이
    같은 폴더를 읽어 적용하고 `받은함/처리됨` 으로 옮긴다. 상담등록(CRM) 경로는 그대로.
    보험료 비교 사이트(ohmymanager · mmlfcp3 등)에는 `content/pcsend-float.js` 가 [📤 보장분석으로 보내기] 버튼을 띄운다
    (extAuthOK 일 때만). 고른 특약(checked)만 추려 background → `pcsend.html`(로그인 게이트·PIN·폴더 권한) → 받은함(kind 'plan').
    내용은 chrome.storage.session 에만 잠깐 둔다(디스크 X).
    [↩ 지난 조건 다시 넣기]: pcsend.html?mode=refill 이 동기화 폴더 `보장분석/저장소/premium_compare_records/*.json`
    (PC 앱이 폴더 PIN 키로 암호화해 둔 보장 비교 기록)을 읽어, 고른 기록의 고객·조건·특약·금액을 그 탭에 다시 채운다
    (premium-apply.js 의 applyToPremiumFormUnified + fillCoverageInputs 재사용). 조회하기는 누르지 않는다.
  - 👤 CRM 고객등록 버튼(`content/crm-regbtn.js` → background `crmRegOpen` → `popup/crmreg.js`, 사용자 요청 2026-12-07):
    토스 CRM 고객정보 화면 '기본정보' 옆 [👤 고객등록], '가입 설계 요청 정보' 에 값이 있으면 그 옆 [🔄 정보 업데이트] (extAuthOK 일 때만).
    읽은 값은 chrome.storage.session `crmreg_pending` 에 잠깐 두고 고객 창(solo/full)이 꺼내 PIN 금고 `customers` 에 저장한다.
    등록: 같은 이름 고객 중 '다음예약일시'(캘린더 상담 일정에서 들어온 것 포함)가 지금과 가장 가까운 기록에 합침 → 없으면 cuImportExtracted.
    전화번호는 구글 주소록(gcontacts.js gcSyncOne)에 등록, 이어서 그 고객 입력 화면(메모=상담내용, 건강상태)을 연다.
    업데이트: CRM고객번호 → 같은 이름 예약 가까운 순으로 찾은 기록에 아는 칸은 그 칸, 전체는 `가입설계요청` 칸과 메모(상담이력) 맨 위에 날짜와 함께.
  - 🚗 운전 정보 맞추기(사용자 요청 2026-12-07): 고객정보 '운전여부' ↔ 건강고지 운전 질문(모든 분류)을 항상 같게.
    각 쪽을 마지막으로 바꾼 때 '운전여부_수정일'·'건강운전_수정일'(한국 시각, 웹도 같은 칸). 열 때·저장할 때 다르면 최근 쪽을 앞세워 묻는다
    (popup/customers.js `_cuDrvCheck`, 웹 jmin.js `jminDrivingCheck`). 두 칸은 custsync 로 주고받되 지문에는 넣지 않는다(CUS_EXTRA).
- 확장 코드에서 `alert`/`confirm`/`prompt` 를 쓰지 마세요. 대신 팝업에서는 `popup/dialog.js` 의
  `showAlert` / `showConfirm` / `showPrompt`, content script 에서는 `content/paint-pro.js` 의
  `pageAlert` / `pageConfirm` 을 씁니다. 전부 Promise 를 돌려주므로 호출 함수가 `async`
  인지 먼저 확인하세요. `tools/verify.js` 가 잔존 여부를 오류로 잡습니다.
- MV3 서비스 워커는 유휴 시 종료됩니다. 상태는 `chrome.storage`에 두세요.
