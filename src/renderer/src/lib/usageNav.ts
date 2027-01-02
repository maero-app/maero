/** 어디서나 "남은 한도" 창을 연다 (창은 상태 표시줄의 UsageStatus가 갖고 있다) */
let handler: () => void = () => {}
export const onOpenUsage = (f: () => void): void => void (handler = f)
export const openUsage = (): void => handler()
