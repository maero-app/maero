import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'

const MONO = '"JetBrains Mono Variable"'
const FALLBACK = 'ui-monospace, Menlo, "Pretendard Variable", monospace'
// 한글은 Pretendard로 폴백한다
const FONT = `${MONO}, ${FALLBACK}`

/** 터미널 화면 하나. 이 맥과 상대 맥의 터미널이 같은 글꼴과 색을 쓴다 */
export function newTerm(host: HTMLElement): { term: Terminal; fit: FitAddon; onFont(cb: () => void): void } {
  const css = getComputedStyle(document.documentElement)
  const v = (name: string) => css.getPropertyValue(name).trim()
  const term = new Terminal({
    fontFamily: document.fonts.check(`13px ${MONO}`) ? FONT : FALLBACK,
    fontSize: 13,
    lineHeight: 1.15,
    cursorBlink: true,
    allowProposedApi: true,
    scrollback: 10000,
    theme: {
      background: v('--color-panel'),
      foreground: v('--color-fg'),
      cursor: v('--color-accent'),
      selectionBackground: 'rgba(107, 138, 253, 0.3)'
    }
  })
  const fit = new FitAddon()
  term.loadAddon(fit)
  term.open(host)
  return {
    term,
    fit,
    // 웹폰트가 늦게 로드되면 글자 폭이 달라지므로 다시 맞춘다
    onFont: (cb) =>
      void document.fonts.load(`13px ${MONO}`).then(() => {
        if (term.options.fontFamily === FONT) return
        term.options.fontFamily = FONT
        cb()
      })
  }
}

/** 상대 맥의 출력이 이 맥을 건드리지 못하게: 클립보드 쓰기·읽기(OSC 52)는 버리고, 링크(OSC 8)는 눌러도 열지 않는다. 창 제목·크기 바꾸기는 xterm이 원래 받지 않는다 */
export function guardTerm(term: Terminal): void {
  term.parser.registerOscHandler(52, () => true)
  term.options.linkHandler = { activate: () => {}, allowNonHttpProtocols: false }
}
