import { homedir } from 'node:os'
import { basename, isAbsolute, relative } from 'node:path'
import { guardRoots, realPath } from './guard-files'

/**
 * 비밀값이 있는 파일과 위치를 이름으로 알아본다. 파일을 폰에 보이거나, 프로젝트로 등록하거나, 휴지통으로 옮겨도 되는지 볼 때 쓴다.
 * 도구 호출을 묻거나 막는 데는 쓰지 않는다 (승인 관련 파일의 거부는 guard-files.ts).
 */
const HOME = homedir()
const H = realPath(HOME)
const under = (p: string, d: string): boolean => {
  const r = relative(d, p)
  return r === '' || (!/^\.\.(\/|$)/.test(r) && !isAbsolute(r))
}

/** 보호된 위치 (홈 기준). 앞에서부터 처음 맞는 이름을 쓴다 */
const PROTECTED: [RegExp, string][] = [
  [/^\.ssh(\/|$)/, 'SSH 키'],
  [/^\.aws(\/|$)|^\.azure(\/|$)|^\.config\/gcloud(\/|$)/, '클라우드 인증 정보'],
  [/^(\.gnupg|\.password-store|\.1password|\.config\/op)(\/|$)/, '암호 키'],
  [/^(\.netrc|\.npmrc|\.pypirc|\.git-credentials|\.docker|\.kube|\.terraform\.d|\.config\/gh|\.config\/hub|\.cargo\/credentials[^/]*|\.cache\/huggingface)(\/|$)/, '개발 도구 인증 정보'],
  [/^(\.claude|\.claude\.json[^/]*|\.codex|\.gemini|\.antigravity|\.grok|\.config\/muse|\.local\/share\/muse|\.local\/state\/muse)(\/|$)/, 'AI 도구의 로그인·대화 기록'],
  [/^Library\/Keychains(\/|$)/, '키체인'],
  [/^Library\/(Application Support|Caches)\/(Google|Chromium|BraveSoftware|Firefox|Mozilla|Arc|Microsoft Edge|Vivaldi|ego[^/]*|com\.apple\.Safari)(\/|$)|^Library\/(Safari|Cookies|WebKit|HTTPStorages)(\/|$)/i, '브라우저 프로필'],
  [/^Library(\/|$)/, '다른 앱의 데이터'],
  [/^\.[^/]*_(history|sessions)(\/|$)/, '셸 명령 기록']
]
const PROTECTED_ABS = /^(\/Library\/(Keychains|Application Support|Preferences)|\/private\/var\/db|\/private\/etc\/(sudoers|master\.passwd|ssh))(\/|\.|$)/i
const PROTECTED_NAME = /^(id_(rsa|ed25519|ecdsa|dsa)[^/]*|credentials[^/]*|\.env[^/]*|[^/]+\.(pem|p12|pfx|keychain|keychain-db|kdbx)|[^/]*(private|server|client|ssl|tls)[^/]*\.key)$/i
/** 비밀 파일 이름: 키·인증서·자격 증명·비밀값 목록 */
export const SECRET_NAME = /^(?:id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|secrets?\.md|.*\.(?:pem|key|p8|p12|pfx|keychain|keychain-db|kdbx|mobileprovision|keystore|jks))$/i
/** 키를 모아 두는 폴더 이름 */
export const KEY_DIR = /^(?:signing|secrets?|credentials?|private[-_]?keys?|keystores?|keychains?)$/i

/** 통째로 맡기기에는 너무 넓은 곳 */
export const isBroad = (d: string): boolean => under(H, d) || /^\/(Users|Volumes|private|opt|Library)?$/.test(d) || /^\/Volumes\/[^/]+$/.test(d)

/** 키·인증서·자격 증명으로 보이는 파일 이름인가 */
export const isKeyFile = (path: string): boolean => PROTECTED_NAME.test(basename(path)) || SECRET_NAME.test(basename(path))

const DATA = guardRoots()
/** 민감한 위치면 그 이름 */
export function protectedPlace(path: string): string | null {
  const p = realPath(path)
  if (DATA.some((d) => under(p, d))) return '마에로의 대화·설정'
  const home = [H, HOME].find((h) => under(p, h))
  const rel = home ? relative(home, p) : ''
  // iCloud·클라우드 드라이브의 문서는 보통 폴더로 본다
  if (home && !/^Library\/(Mobile Documents|CloudStorage)\/[^/]+\//.test(rel)) {
    const hit = PROTECTED.find(([re]) => re.test(rel))
    if (hit) return hit[1]
  }
  return PROTECTED_ABS.test(p) ? '시스템 비밀 정보' : null
}
