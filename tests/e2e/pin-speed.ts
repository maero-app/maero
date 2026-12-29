// 숫자판 속도와 틀린 숫자 재기 (시험에만 있는 시간 기록). 평소 e2e에는 끼지 않는다:
//   PIN_SPEED=1 node scripts/browser-e2e.mjs builtin 16      # 단계별 시간
//   PIN_SPEED=1 node scripts/browser-e2e.mjs ego 17          # 늦게·계속 섞기, 빠르게 연속으로 누르기에서 틀린 숫자 세기
// 누름마다의 값은 찍지 않고 모은 통계만 찍는다.
import type { AgentTab, TabProvider } from '../../src/main/agent-tab'
import { PinHub } from '../../src/main/pin-input'
import type { PinFrame, PinInfo, PinOpened } from '../../src/shared/types'
import { BASE, kit, ok, test } from './browser-kit'
import { find } from './pin-scenario'

interface Mark {
  kind: 'shot' | 'input' | 'other'
  from: number
  to: number
}

const q = (l: number[], p: number) => [...l].sort((a, b) => a - b)[Math.min(l.length - 1, Math.floor(l.length * p))] ?? 0
const line = (name: string, l: number[], unit = 'ms') => `     ${name}: 중간 ${Math.round(q(l, 0.5))}${unit}, p90 ${Math.round(q(l, 0.9))}${unit} (${l.length}번)`

/** 눌렀다고 답한 숫자들(want)과 페이지가 받은 것(got)을 맞춰 본다. wrong: 답하지 않은 숫자가 들어갔다, lost: 눌렀다고 했는데 들어가지 않았다 */
function compare(want: string, got: string): { wrong: number; lost: number } {
  // 가장 긴 공통 부분열
  const d = Array.from({ length: want.length + 1 }, () => new Array<number>(got.length + 1).fill(0))
  for (let i = 1; i <= want.length; i++) for (let j = 1; j <= got.length; j++) d[i][j] = want[i - 1] === got[j - 1] ? d[i - 1][j - 1] + 1 : Math.max(d[i - 1][j], d[i][j - 1])
  const same = d[want.length][got.length]
  return { wrong: got.length - same, lost: want.length - same }
}

export function pinSpeed(provider: () => TabProvider, page: (id: string, expr: string) => Promise<unknown>, done: (id: string) => void, draw?: (src: string) => Promise<number>): void {
  if (!process.env.PIN_SPEED) return
  let marks: Mark[] = []
  const timed = (t: AgentTab): AgentTab =>
    Object.create(t, {
      cdp: {
        value: async (m: string, p?: Record<string, unknown>) => {
          const k: Mark = { kind: m === 'Page.captureScreenshot' ? 'shot' : m.startsWith('Input.') && p?.type !== 'mouseMoved' ? 'input' : 'other', from: performance.now(), to: 0 }
          marks.push(k)
          try {
            return await t.cdp(m, p)
          } finally {
            k.to = performance.now()
          }
        }
      }
    })
  const { ag, call } = kit(() => {
    const p = provider()
    return { name: p.name, tab: async (a) => timed(await p.tab(a)) }
  })
  let asked: ((i: PinInfo) => void) | null = null
  let closing: (() => Promise<unknown>) | null = null
  const run = (name: string, fn: () => Promise<void>) => test(name, () => fn().finally(async () => (await closing?.(), (closing = null))))
  const hub = new PinHub({ emit: (ch, a) => ch === 'pin:request' && asked?.(a[0] as PinInfo) })
  ag.pin = hub
  const begin = async (id: string, url: string): Promise<{ o: PinOpened; stop(): Promise<unknown> }> => {
    await call(id, 'navigate', { url: BASE + url })
    const got = new Promise<PinInfo>((r) => (asked = r))
    const frame = url.startsWith('/pinframe') ? /\b(f\d+)\b/.exec((await call(id, 'snapshot')).text)?.[1] : undefined
    const end = call(id, 'request_pin', { purpose: '시험', selector: '#pad', ...(frame ? { frame } : {}) }, 38000)
    const info = await Promise.race([got, end.then((r) => Promise.reject(new Error(r.text.slice(0, 200))))])
    const o = hub.open('mac', info.id)
    const stop = async () => {
      try {
        hub.cancel('mac', info.id, o.token)
      } catch {
        /* 이미 끝남 */
      }
      return end
    }
    closing = stop
    return { o, stop }
  }

  for (const [name, url, n] of [['보통', '/pin', 30], ['iframe', '/pinframe', 18], ['누름 효과 200ms', '/pin?fx=200', 12]] as const)
    run(`16 속도: ${name}`, async () => {
      const { o, stop } = await begin('spd', url)
      const all: number[] = [], before: number[] = [], tap: number[] = [], wait: number[] = [], fresh: number[] = [], shots: number[] = [], shot: number[] = [], bytes: number[] = [], paint: number[] = []
      let f: PinFrame = o.frame!
      for (let i = 0; i < n; i++) {
        const at = find(f, String(i % 10))
        marks = []
        const t = performance.now()
        const r = await hub.press('mac', o.info.id, o.token, f.seq, at.x, at.y)
        const end = performance.now()
        ok(r.frame, '멈춤: ' + r.state)
        f = r.frame
        if (r.state !== 'pressed') continue
        const tapped = marks.filter((m) => m.kind === 'input')
        const after = marks.filter((m) => m.kind === 'shot' && m.from > tapped[tapped.length - 1].from)
        all.push(end - t)
        before.push(tapped[0].from - t)
        tap.push(tapped[tapped.length - 1].to - tapped[0].from)
        wait.push(after[0].from - tapped[tapped.length - 1].to)
        fresh.push(end - after[0].from)
        shots.push(marks.filter((m) => m.kind === 'shot').length)
        shot.push(...marks.filter((m) => m.kind === 'shot').map((m) => m.to - m.from))
        bytes.push(f.image.length / 1024)
        if (draw) paint.push(await draw(f.image))
      }
      await stop()
      done('spd')
      console.log([line('전체', all), line('누르기 전 확인', before), line('누르기', tap), line('누른 뒤 첫 캡처까지', wait), line('새 그림 확정', fresh), line('캡처 수', shots, '장'), line('캡처 한 장', shot), line('보내는 그림', bytes, 'KB'), ...(draw ? [line('그림 풀기', paint)] : [])].join('\n'))
    })

  // 그림에서 본 숫자만 누른다. '눌렀다'고 답한 숫자를 이은 것과 페이지가 받은 것이 한 글자라도 다르면 실패
  for (const v of ['slow=30', 'slow=60', 'slow=120', 'slow=300', 'slow=700', 'fx=200', 'fx=200&slow=90', 'spin=400', 'spin=1'])
    run(`17 틀린 숫자 없음: ${v}`, async () => {
      const { o, stop } = await begin('safe', '/pin?' + v)
      let f: PinFrame | null = o.frame
      let want = ''
      let changed = 0
      let dropped = 0
      const until = Date.now() + 7000
      while (f && Date.now() < until && want.length < 40) {
        const k = String(Math.floor(Math.random() * 10))
        const at = find(f, k)
        const seq: number = f.seq
        // 빠르게 연속으로: 답을 기다리지 않고 세 번 보낸다
        const [r, ...more] = await Promise.all([0, 1, 2].map(() => hub.press('mac', o.info.id, o.token, seq, at.x, at.y)))
        dropped += more.filter((m) => m.state === 'stale').length
        ok(more.every((m) => m.state === 'stale'), '새 그림 전의 누름을 받음')
        if (r.state === 'pressed') want += k
        else changed++
        f = r.frame
      }
      await new Promise((r) => setTimeout(r, 100))
      const got = String(await page('safe', 'window.__got'))
      await stop()
      done('safe')
      const { wrong, lost } = compare(want, got)
      console.log(`     눌림 ${want.length}, 바뀌어 안 누름 ${changed}, 준비 전이라 안 받음 ${dropped}, 틀린 숫자 ${wrong}, 빠진 숫자 ${lost}`)
      // 누름과 뗌 사이(1~2ms)에 섞이면 브라우저가 클릭을 만들지 않아 그 숫자가 빠진다. 다른 숫자가 들어가지는 않고 찍힌 점 수로 보인다: 드문 것만 봐준다
      ok(!wrong && lost <= 1, `틀린 숫자 ${wrong}, 빠진 숫자 ${lost}`)
    })
}
