import { execFile } from 'node:child_process'
import { basename } from 'node:path'
import type { AppPushKeyResult } from '@shared/types'
import { parseApnsKey } from './remote/apns'
import { keychainWrite } from './secret-input'
import { APNS_SECRETS } from './secrets'
import { SECRETS_SERVICE } from '@shared/identity'

/**
 * 아이폰 앱 알림 키(애플 푸시 .p8)를 키체인에 넣고 지운다 (설정 › 고급). 앱을 직접 빌드해 쓰는 사람만 필요하다.
 * 키 내용은 화면·기록·오류로 나가지 않는다: 결과는 켜짐 여부와 오류 종류뿐이다.
 */
export interface KeyStoreDeps {
  write(name: string, value: string): Promise<void>
  remove(name: string): Promise<void>
}

/** 없는 항목을 지우는 것은 실패가 아니다 (security의 종료 코드 44) */
const keychainRemove = (name: string): Promise<void> =>
  new Promise((ok, no) => execFile('security', ['delete-generic-password', '-s', SECRETS_SERVICE, '-a', name], { timeout: 10_000 }, (err) => (!err || err.code === 44 ? ok() : no(new Error('keychain delete failed')))))

const KEYCHAIN: KeyStoreDeps = { write: (n, v) => keychainWrite(n, v), remove: keychainRemove }

/** 애플이 주는 파일 이름(AuthKey_<키 ID>.p8)에서 키 ID를 읽는다 */
export const keyIdOf = (file: string): string => /^AuthKey_([A-Z0-9]{10})\.p8$/.exec(basename(file))?.[1] ?? ''

export async function saveApnsKey(p8: string, keyId: string, team: string, d: KeyStoreDeps = KEYCHAIN): Promise<AppPushKeyResult> {
  if (!/^[A-Z0-9]{10}$/.test(keyId) || !/^[A-Z0-9]{10}$/.test(team)) return { on: false, error: 'id' }
  if (!parseApnsKey(p8, keyId, team)) return { on: false, error: 'file' }
  try {
    await d.write(APNS_SECRETS.keyId, keyId)
    await d.write(APNS_SECRETS.team, team)
    await d.write(APNS_SECRETS.key, p8.trim())
    return { on: true }
  } catch {
    return { on: false, error: 'keychain' }
  }
}

export async function removeApnsKey(d: KeyStoreDeps = KEYCHAIN): Promise<AppPushKeyResult> {
  try {
    for (const n of Object.values(APNS_SECRETS)) await d.remove(n)
    return { on: false }
  } catch {
    return { on: true, error: 'keychain' }
  }
}
