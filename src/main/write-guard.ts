/**
 * 대화·상태 파일(sessions, chats, state.json) 쓰기 울타리.
 * 재시작으로 새 인스턴스가 데이터 폴더를 넘겨받았거나 이 인스턴스가 마지막 저장을 끝냈으면, 옛 메모리 내용으로 새 파일을 덮지 못하게 막는다.
 * 저장소들은 쓰기 직전에 canWrite()를 본다. 판단은 index.ts가 instance.ts로 넣는다 (넣지 않으면 항상 허용: 시험·캡처).
 */
let guard: (() => boolean) | null = null

export function setWriteGuard(fn: (() => boolean) | null): void {
  guard = fn
}

export function canWrite(): boolean {
  return guard ? guard() : true
}
