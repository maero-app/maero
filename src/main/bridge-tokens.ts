import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * 브리지 토큰: 세션마다 하나. 토큰이 세션과 쓸 수 있는 도구 묶음을 정하므로, 새어 나가도 다른 세션인 척하거나 더 많은 도구를 쓸 수 없다.
 * 값은 명령줄이나 환경 변수에 싣지 않고 권한 0600 파일로 넘긴다. 파일 이름이 bridge-로 시작해 에이전트의 파일 도구와 셸은 읽지 못한다(guard-files.ts).
 * 세션이 닫히면 토큰과 파일을 함께 없앤다. 메모리에는 해시만 둔다.
 */
export interface BridgeGrant {
  chatId: string
  tools: readonly string[]
}

const hash = (t: string) => createHash('sha256').update(t).digest('hex')
const FILE = /^bridge-(\d+)-[0-9a-f]+\.token$/

export class BridgeTokens {
  private grants = new Map<string, BridgeGrant & { file: string }>()

  constructor(private dir: string, private pid = process.pid) {}

  /** 새 토큰을 만들고 파일 경로를 돌려준다. 같은 세션의 옛 토큰은 폐기한다. keep이면 남긴다(새 프로세스를 뒤에서 준비하는 동안): 바꾼 뒤 retire로 없앤다 */
  issue(chatId: string, tools: readonly string[], keep = false): string {
    if (!keep) this.revoke(chatId)
    mkdirSync(this.dir, { recursive: true })
    const token = randomBytes(32).toString('hex')
    const file = join(this.dir, `bridge-${this.pid}-${randomBytes(8).toString('hex')}.token`)
    writeFileSync(file, token, { mode: 0o600, flag: 'wx' })
    chmodSync(file, 0o600)
    this.grants.set(hash(token), { chatId, tools: [...tools], file })
    return file
  }

  verify(token: unknown): BridgeGrant | null {
    return typeof token === 'string' ? this.grants.get(hash(token)) ?? null : null
  }

  revoke(chatId: string): void {
    for (const [k, g] of this.grants) if (g.chatId === chatId) this.drop(k, g.file)
  }

  /** 이 파일로 준 토큰 하나만 폐기한다 */
  retire(file: string): void {
    for (const [k, g] of this.grants) if (g.file === file) this.drop(k, g.file)
  }

  clear(): void {
    for (const [k, g] of this.grants) this.drop(k, g.file)
  }

  private drop(key: string, file: string): void {
    this.grants.delete(key)
    remove(file)
  }

  /** 비정상 종료로 남은 파일 정리: 만든 프로세스가 없어진 것만 지운다 (토큰은 그 프로세스와 함께 이미 무효다) */
  sweep(): void {
    let names: string[] = []
    try {
      names = readdirSync(this.dir)
    } catch {
      return
    }
    for (const n of names) {
      const pid = Number(FILE.exec(n)?.[1])
      if (pid && pid !== this.pid && !alive(pid)) remove(join(this.dir, n))
    }
  }
}

function remove(file: string): void {
  try {
    unlinkSync(file)
  } catch {
    /* 이미 없다 */
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** 이 메서드가 속한 도구 묶음 (chat.ts가 세션에 켜 준 이름과 같다) */
export function toolGroup(method: string): string {
  if (method.startsWith('computer_') || method === 'computer.tools') return 'computer'
  if (method.startsWith('browser_')) return 'browser'
  if (method === 'request_user_approval' || method === 'request_login_approval') return 'approval'
  if (method === 'trash_files') return 'trash'
  if (method === 'request_add_project') return 'project'
  if (method === 'show_phone_pairing' || method === 'show_secret') return 'show'
  return 'orchestrator'
}
