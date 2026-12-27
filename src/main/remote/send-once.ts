// 폰이 보낸 글을 한 번만 받는다. 폰은 글마다 열쇠를 붙이고, 답을 받기 전에 연결이 끊기면 같은 열쇠로 다시 보낸다.
// 이미 받은 열쇠면 그때의 결과를 돌려주고 다시 보내지 않는다. 받았는지 알 수 없으면(맥이 그 사이 다시 켜짐, 너무 오래됨) 보내지 않고 폰에 돌려준다.

/** 받은 열쇠를 기억하는 시간과 수 */
export const SENT_KEEP_MS = 60 * 60_000
const SENT_MAX = 500

/** 받았는지 확인하지 못했다. 폰은 글을 입력창에 되돌려 사용자가 보고 정하게 한다 */
export class SendUnsure extends Error {
  readonly code = 'unsure'
  constructor() {
    super('전에 보낸 글이 들어갔는지 확인하지 못했어요. 대화를 보고 다시 보내 주세요')
  }
}

export class SendOnce {
  private seen = new Map<string, { at: number; result: unknown }>()
  private since: number
  constructor(private now: () => number = Date.now) {
    this.since = now()
  }

  /** key가 없으면(예전 화면) 그대로 실행한다. age: 폰이 처음 보낸 뒤 흐른 시간. 처음 보내는 것이면 0 */
  run<T>(key: unknown, age: unknown, fn: () => T): T {
    if (key === undefined) return fn()
    if (typeof key !== 'string' || !/^[\w-]{16,64}$/.test(key) || typeof age !== 'number' || !Number.isFinite(age) || age < 0) throw new Error('bad argument')
    const t = this.now()
    for (const [k, v] of this.seen) if (t - v.at > SENT_KEEP_MS || this.seen.size > SENT_MAX) this.seen.delete(k)
    const was = this.seen.get(key)
    if (was) return was.result as T
    if (age > 0 && (age > SENT_KEEP_MS || age >= t - this.since)) throw new SendUnsure()
    // 거절된 글은 기억하지 않는다: 고쳐서 다시 보낼 수 있다
    const result = fn()
    this.seen.set(key, { at: t, result })
    if (result instanceof Promise) result.catch(() => this.seen.delete(key))
    return result
  }
}
