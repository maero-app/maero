/**
 * 지금 보고 있는 창 고르기 (순수). 왼쪽 목록 강조와 창 접기 명령이 이 값을 따른다.
 * 고른 순서를 남겨 두고, 맨 위 창이 닫히면 그 전에 보던 창으로 돌아간다.
 */
const MAX = 50

export function touchPane(log: string[], key: string): string[] {
  return log[log.length - 1] === key ? log : [...log.filter((k) => k !== key), key].slice(-MAX)
}

/** 열려 있는 창 가운데 가장 나중에 고른 것. 고른 창이 하나도 안 남았으면 null */
export function currentPane(log: string[], open: string[]): string | null {
  return [...log].reverse().find((k) => open.includes(k)) ?? null
}

/**
 * 대화 창을 감싸는 요소에 붙인다. 누르기, 창 안에서 키 누르기, Tab으로 들어오기를 "이 창을 본다"로 친다.
 * focus 이벤트는 쓰지 않는다: 대화상자가 닫히면서 옛 입력칸으로 포커스를 되돌리면 방금 연 창에서 옛 창으로 돌아가 버린다.
 * 캡처 단계에서 알리기만 하고 이벤트는 막지 않아 버튼·글자 선택·입력은 그대로 된다.
 */
export function paneFocusProps(onFocus: () => void) {
  return {
    onPointerDownCapture: onFocus,
    onKeyDownCapture: onFocus,
    onKeyUpCapture: (e: { key: string }) => {
      if (e.key === 'Tab') onFocus()
    }
  }
}
