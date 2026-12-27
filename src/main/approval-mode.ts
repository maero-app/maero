import { dirname, join } from 'node:path'
import { DATA_DIR, ensureDir } from './paths'
import { isUntrusted, readSealed, writeSealed } from './sealed'
import { allAsks, isApprovalMode, isAskToggle, type ApprovalMode, type AskToggle, type AskToggles } from '@shared/approval-mode'

/**
 * 승인 모드와 규칙 한 줄 항목의 저장. 바꾸는 길은 앱 창의 IPC와 인증된 폰 연결뿐이다 (index.ts의 setMode·setAsk).
 * 부를 때마다 다시 읽는다. 앱 밖에서 바뀌었거나 읽지 못하면 모드는 "자동", 항목은 모두 켜짐으로 본다.
 */
export const APPROVAL_MODE_FILE = join(DATA_DIR, 'approval-mode.json')
/** 대화마다 고른 모드를 이만큼만 기억한다 (오래된 것부터 버린다) */
const MAX_CHATS = 500

interface Saved {
  default: ApprovalMode
  asks: AskToggles
  /** 대화 기록 id → 모드. 재시작해도 같은 대화면 이어진다 */
  chats: [string, ApprovalMode][]
}

export class ApprovalModes {
  /** 켜져 있는 동안 파일이 앱 밖에서 바뀌었다: 사용자가 앱에서 다시 고를 때까지 기본값으로 본다 */
  private tampered = false

  constructor(private file = APPROVAL_MODE_FILE) {}

  private read(): Saved {
    const safe: Saved = { default: 'auto', asks: allAsks(), chats: [] }
    try {
      const j = readSealed(this.file)
      if (!j || this.tampered || isUntrusted(this.file)) return safe
      const asks = allAsks()
      for (const [k, v] of Object.entries((j.asks ?? {}) as object)) if (isAskToggle(k) && v === false) asks[k] = false
      const chats = Array.isArray(j.chats) ? (j.chats as unknown[]).filter((x): x is [string, ApprovalMode] => Array.isArray(x) && typeof x[0] === 'string' && isApprovalMode(x[1])) : []
      return { default: isApprovalMode(j.default) ? j.default : 'auto', asks, chats }
    } catch {
      return safe
    }
  }

  private save(s: Saved): void {
    ensureDir(dirname(this.file))
    writeSealed(this.file, s)
    this.tampered = false
  }

  /** sealed.ts가 앱 밖의 변경을 알아차렸을 때 (index.ts onTamper) */
  noteTamper(file: string): void {
    if (file === this.file) this.tampered = true
  }

  get default(): ApprovalMode {
    return this.read().default
  }
  asks(): AskToggles {
    return this.read().asks
  }
  /** key: 대화 기록 id. 따로 고르지 않았으면 기본 모드 */
  of(key: string | undefined): ApprovalMode {
    const s = this.read()
    return s.chats.find(([k]) => k === key)?.[1] ?? s.default
  }

  setDefault(mode: ApprovalMode): void {
    this.save({ ...this.read(), default: mode })
  }
  setChat(key: string, mode: ApprovalMode): void {
    const s = this.read()
    this.save({ ...s, chats: [...s.chats.filter(([k]) => k !== key), [key, mode] as [string, ApprovalMode]].slice(-MAX_CHATS) })
  }
  setAsk(what: AskToggle, on: boolean): void {
    const s = this.read()
    this.save({ ...s, asks: { ...s.asks, [what]: on } })
  }
}
