/** 답을 받기 전에 연결이 끊겼다 */
export class MacLost extends Error {}
/** 상대가 거절했다. message는 상대가 만든 한국어 문장 (화면이 옮긴다) */
export class MacRefused extends Error {
  constructor(message: string, readonly code?: string) {
    super(message)
  }
}
