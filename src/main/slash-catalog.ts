import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { parseCommands, type SlashCommand } from '@shared/slash-commands'
import { canWrite } from './write-guard'

/** 남기는 계정·폴더 수 (넘으면 오래 안 쓴 것부터 버린다) */
const MAX_PLACES = 40

/**
 * Claude CLI가 띄울 때마다 알려 주는 명령·스킬 목록. 계정과 작업 폴더마다 다르다.
 * 새 대화는 첫 메시지를 보내기 전까지 CLI가 없으므로, 지난번 목록을 파일에 두었다가 보인다 (목록을 알려고 CLI를 따로 띄우지 않는다).
 */
export class SlashCatalog {
  private lists: Map<string, SlashCommand[]>

  constructor(private file: string) {
    this.lists = new Map()
    try {
      const o = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
      for (const [k, v] of Object.entries(o).slice(-MAX_PLACES)) {
        const l = parseCommands(v)
        if (l) this.lists.set(k, l)
      }
    } catch {
      /* 처음이거나 깨졌으면 다음 대화 때 다시 받는다 */
    }
  }

  private key = (profile: string, cwd: string): string => `${profile}|${cwd}`

  get(profile: string, cwd: string): SlashCommand[] | undefined {
    return this.lists.get(this.key(profile, cwd))
  }

  /** CLI가 준 목록을 적는다. 목록이 아니면 지난 것을 그대로 둔다 */
  learn(profile: string, cwd: string, raw: unknown): void {
    const l = parseCommands(raw)
    const k = this.key(profile, cwd)
    if (!l?.length || JSON.stringify(l) === JSON.stringify(this.lists.get(k))) return
    this.lists.delete(k)
    this.lists.set(k, l)
    for (const old of [...this.lists.keys()].slice(0, -MAX_PLACES)) this.lists.delete(old)
    if (!canWrite()) return
    try {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 })
      const tmp = `${this.file}.${process.pid}.tmp`
      writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.lists)), { mode: 0o600 })
      chmodSync(tmp, 0o600)
      renameSync(tmp, this.file)
    } catch (e) {
      console.error('[slash-catalog]', (e as Error).message)
    }
  }
}
