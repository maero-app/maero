import { SECRET_FILL_ALLOW } from '../../../src/main/computer-policy'

/** 배포판의 허용 목록은 비어 있다. 시험에서만 앱과 변수명의 짝을 넣어 나머지 보호를 확인한다 */
export const DEFAULT_RULES = [...SECRET_FILL_ALLOW]
export function addFillRules(): void {
  SECRET_FILL_ALLOW.push(
    { bundle: 'com.microsoft.rdc.macos', label: 'Windows App', secrets: ['PORTAL_PASSWORD'], aliases: ['windows app'], submitId: 'saveButton', remote: true },
    { bundle: 'com.example.messenger', label: '메신저', secrets: ['CHAT_PASSWORD'], aliases: ['messenger', '메신저'] }
  )
}
