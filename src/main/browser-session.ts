import type { Session, WebContents } from 'electron'
import { setupIdentity } from './browser-identity'

/**
 * 내장 브라우저가 쓰는 세션의 공통 규칙.
 * - 웹 권한(카메라·마이크·위치·알림·장치)은 요청도, 미리 묻는 조회(permissions.query)도 거부한다. IDE 화면 자신의 조회만 예외.
 * - 사이트 호환성을 위해 브라우저 이름에서 앱 이름과 Electron 표시만 뺀다. 구글 로그인에는 Electron 표시를 남긴다(browser-identity.ts).
 *   자동화 여부 같은 그 밖의 표시는 바꾸지 않는다.
 */
export function hardenSession(ses: Session, isIde: (wc: WebContents) => boolean, appNames: string[]): void {
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false))
  ses.setPermissionCheckHandler((wc) => !!wc && isIde(wc))
  ses.setDevicePermissionHandler(() => false)
  setupIdentity(ses, appNames)
}
