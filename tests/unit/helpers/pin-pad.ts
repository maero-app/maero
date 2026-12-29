// 시험용 가짜 숫자판: 브라우저 없이 CDP 답만 흉내 낸다. 누를 때마다 자리를 섞고, 지금 배열을 실제 PNG로 그려 준다.
import { deflateSync } from 'node:zlib'
import type { AgentTab } from '../../../src/main/agent-tab'

const W = 300
const H = 400
/** 화면에서 숫자판의 자리 */
const AT = { x: 40, y: 120 }
export const KEYS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '', 'del']
const gray = (k: string) => (k === '' ? 255 : k === 'del' ? 230 : 10 + 20 * Number(k))

function png(order: string[]): string {
  const raw = Buffer.alloc((W * 3 + 1) * H)
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) raw.fill(gray(order[Math.floor(y / 100) * 3 + Math.floor(x / 100)]), y * (W * 3 + 1) + 1 + x * 3, y * (W * 3 + 1) + 4 + x * 3)
  const chunk = (t: string, d: Buffer) => Buffer.concat([Buffer.from(new Uint32Array([d.length]).buffer).reverse(), Buffer.from(t), d, Buffer.alloc(4)])
  const head = Buffer.alloc(13)
  head.writeUInt32BE(W, 0)
  head.writeUInt32BE(H, 4)
  head.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]).toString('base64')
}

export interface Pad {
  tab: AgentTab
  /** 실제로 눌린 글쇠 */
  got: string[]
  shots: number
  /** 저절로 섞는다 */
  shuffle(): void
  order: string[]
  url: string
  loader: string
  /** 캡처할 때마다 저절로 섞는다 */
  spin: boolean
  /** 이 글쇠를 누른 뒤 할 일 */
  after?: () => void
  mode: 'pad' | 'input'
  /** 칸에 친 글자 */
  typed: string
}

export function fakePad(o: { mode?: 'pad' | 'input'; key?: string } = {}): Pad {
  const p: Pad = {
    got: [], shots: 0, order: [...KEYS], url: 'https://pay.example.com/pin', loader: 'l1', spin: false, mode: o.mode ?? 'pad', typed: '',
    shuffle() {
      // 모든 칸이 반드시 다른 글쇠가 되게 섞는다
      const was = p.order
      do p.order = [...was].map((k) => [Math.random(), k] as const).sort((x, y) => x[0] - y[0]).map((x) => x[1])
      while (p.order.some((k, i) => k === was[i]))
    },
    tab: null as unknown as AgentTab
  }
  const evaluate = (ex: string): unknown => {
    if (ex.includes('checkCover')) return { x: 50, y: 130, label: '숫자판', how: '', tag: 'div', itype: '' }
    if (ex.includes('return { mode }')) return { mode: p.mode }
    if (ex.includes('__idePinVals = new Map')) return { fields: [], len: p.typed.length }
    if (ex.includes('return p.contains(outer)')) return true
    if (ex.includes('e.blur()')) return null
    if (ex.includes('descOf(e)')) return { o: 'https://pay.example.com', p: '/pin', n: 'pin', i: '', l: '', h: '', x: 'INPUT1' }
    if (ex.includes('sx: scrollX')) return { w: 800, h: 600, sx: 0, sy: 0, dpr: 1 }
    if (ex.includes('w: innerWidth')) return { w: 800, h: 600, sx: 0, sy: 0, dpr: 1 }
    if (ex.includes('p.getBoundingClientRect()')) return { x: AT.x, y: AT.y, w: W, h: H }
    if (ex.includes('maxElements')) return { url: p.url, title: 't', elements: [], more: 0, text: '비밀번호 입력', truncated: false, n: 0 }
    return null
  }
  p.tab = {
    key: o.key ?? 'fake:' + Math.random(),
    guardsNavigation: true,
    alive: () => true,
    cdp: async (method: string, params: Record<string, unknown> = {}) => {
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'f', loaderId: p.loader, url: p.url, securityOrigin: new URL(p.url).origin } } } as never
      if (method === 'Page.createIsolatedWorld') return { executionContextId: 1 } as never
      if (method === 'Page.captureScreenshot') {
        p.shots++
        if (p.spin) p.shuffle()
        return { data: png(p.order) } as never
      }
      if (method === 'Input.dispatchMouseEvent' && params.type === 'mousePressed' && p.mode === 'pad') {
        const c = Math.floor((Number(params.x) - AT.x) / 100)
        const r = Math.floor((Number(params.y) - AT.y) / 100)
        p.got.push(p.order[r * 3 + c])
        p.shuffle()
        p.after?.()
      }
      if (method === 'Input.dispatchKeyEvent' && params.type === 'keyDown') p.typed += params.text
      if (method === 'Runtime.evaluate') return { result: { value: evaluate(String(params.expression)) } } as never
      return {} as never
    },
    goto: async () => {},
    isLoading: async () => false,
    back: async () => {},
    url: async () => p.url,
    title: async () => 't'
  }
  return p
}

/** 그 글쇠가 지금 배열에서 있는 자리 (그림 안 비율). 시험의 "사용자 눈" */
export function where(p: Pad, k: string): [number, number] {
  const i = p.order.indexOf(k)
  return [((i % 3) * 100 + 50) / W, (Math.floor(i / 3) * 100 + 50) / H]
}
