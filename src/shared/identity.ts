/**
 * 앱의 식별자를 모은 곳. 데이터 폴더, 키체인, MCP 이름, 포트처럼 저장된 데이터·권한과 묶이는 이름은 여기에서만 정한다.
 * 승인 보호(guard-files, read-guard, permission-policy, shell-guard, codex-permissions)도 이 값을 쓴다.
 * 포장 설정(build/identity.cjs)과 받아쓰기 도우미 빌드가 이 파일의 글자를 읽으므로 BUNDLE_ID, APP_SLUG, REPO는 한 줄 문자열로 둔다.
 * 화면에 보이는 앱 이름은 app-name.ts에 있다.
 */

/** 번들 ID. 첫 공개 전에 확정한다. 배포한 뒤 바꾸면 macOS 권한 허용, 키체인 항목, 자동 업데이트가 끊긴다 */
export const BUNDLE_ID = 'io.github.maero-app.maero'

/** 소문자 짧은 이름 (패키지 이름, 파일 이름, 프로토콜의 클라이언트 이름) */
export const APP_SLUG = 'maero'

/** 새 버전을 올리고 확인하는 GitHub 저장소 */
export const REPO = 'maero-app/maero'

/** 데이터 폴더: 홈 아래 이 경로. 시험할 때는 환경 변수 MAERO_HOME으로 바꾼다 */
export const DATA_DIR_PARTS = ['Library', 'Application Support', 'Maero'] as const

/** 새 대화의 기본 작업 폴더: 홈 아래 이 경로. 처음 쓸 때 만든다 */
export const WORK_DIR_PARTS = ['Documents', 'Maero'] as const

/** 키체인 서비스: 앱 자신의 비밀(원격 접속 키, 인증서 키, 푸시 키) */
export const KEYCHAIN_SERVICE = `${BUNDLE_ID}.internal`
/** 키체인 서비스: 사용자가 등록한 비밀값 (계정 = 변수명) */
export const SECRETS_SERVICE = `${BUNDLE_ID}.secrets`

/** 에이전트에 붙는 도구 서버 이름. 도구의 전체 이름은 MCP_PREFIX + 도구 이름이다 */
export const MCP_SERVER = 'maero'
export const MCP_PREFIX = `mcp__${MCP_SERVER}__`

/** 프로젝트 폴더 안에 두는 설정 폴더 (규칙 파일) */
export const PROJECT_DIR = '.maero'

/** 에이전트 지시문의 제목 표식. chat-import가 이 글자로 마에로가 띄운 대화를 알아본다 */
export const PROMPT_MARK = '(Maero)'

/** Bonjour에 보이는 서비스 이름 */
export const BONJOUR_NAME = 'Maero'

/** 폰 접속 기본 포트 */
export const REMOTE_PORT_DEFAULT = 4787

/** 폰 접속 인증서에 적는 조직과 루트 인증서 이름 */
export const CERT_ORG = 'Maero'
export const CA_NAME = 'Maero Local CA'

/** 메시지마다 붙는 승인 규칙 한 줄의 표식 (shared/approval-mode.ts) */
export const RULE_MARK = 'Maero 승인 규칙'
