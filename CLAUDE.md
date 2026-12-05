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
- 확장 코드에서 `alert`/`confirm`/`prompt` 를 쓰지 마세요. 대신 팝업에서는 `popup/dialog.js` 의
  `showAlert` / `showConfirm` / `showPrompt`, content script 에서는 `content/paint-pro.js` 의
  `pageAlert` / `pageConfirm` 을 씁니다. 전부 Promise 를 돌려주므로 호출 함수가 `async`
  인지 먼저 확인하세요. `tools/verify.js` 가 잔존 여부를 오류로 잡습니다.
- MV3 서비스 워커는 유휴 시 종료됩니다. 상태는 `chrome.storage`에 두세요.
