import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { QueueItem } from '@shared/types'
import { canWrite } from './write-guard'

/** 열지 않은 대화의 대기 메시지를 두는 기간 */
const KEEP_MS = 30 * 86_400_000

export interface WaitingBox {
  available(): boolean
  encrypt(text: string): Buffer
  decrypt(b: Buffer): string
}
type Kept = Record<string, { at: number; items: QueueItem[] }>

/**
 * 다시 시작하는 동안 대기 메시지를 맡아 둔다. 열쇠는 대화의 thread(다시 켜도 같은 값)다.
 * 되살린 것은 사용자의 말로 보내지므로 키체인 열쇠로 암호화한다: 앱 밖(에이전트의 셸 등)에서 글을 끼워 넣을 수 없다.
 */
export class WaitingStore {
  private kept: Kept | null = null

  constructor(
    private file: string,
    private box: WaitingBox,
    private now: () => number = Date.now
  ) {}

  private load(): Kept {
    if (this.kept) return this.kept
    let all: Kept = {}
    try {
      all = JSON.parse(this.box.decrypt(readFileSync(this.file))) as Kept
    } catch {
      /* 없거나 우리가 쓴 것이 아니다 */
    }
    return (this.kept = Object.fromEntries(Object.entries(all).filter(([, v]) => this.now() - v.at < KEEP_MS && v.items.length)))
  }

  /** 지금 대기 중인 것과 아직 찾아가지 않은 것을 함께 적는다 */
  save(live: Map<string, QueueItem[]>): void {
    const at = this.now()
    const now = [...live].filter(([, items]) => items.length).map(([k, items]) => [k, { at, items: items.map(({ state: _s, ...i }) => i) }] as const)
    this.write({ ...this.load(), ...Object.fromEntries(now) })
  }

  /** 그 대화의 것을 찾아간다. 한 번만 준다 */
  take(thread: string): QueueItem[] {
    const all = this.load()
    if (!Object.hasOwn(all, thread)) return []
    const { items } = all[thread]
    delete all[thread]
    this.write(all)
    return items
  }

  private write(all: Kept): void {
    if (!canWrite()) return
    if (!Object.keys(all).length) return rmSync(this.file, { force: true })
    if (!this.box.available()) throw new Error('safeStorage unavailable')
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 })
    writeFileSync(this.file + '.tmp', this.box.encrypt(JSON.stringify(all)), { mode: 0o600 })
    renameSync(this.file + '.tmp', this.file)
  }
}
