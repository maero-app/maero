// 채팅 입력창의 메시지 단위 모드. 렌더러·메인·테스트가 같이 쓰는 말단 모듈.

/** 메시지 단위 모드: image=이미지 생성 */
export type ChatMode = 'image'

/** IPC·원격 인자에서 모드를 읽는다. 모르는 값은 모드 없음 */
export const parseChatMode = (v: unknown): ChatMode | undefined => (v === true || v === 'image' ? 'image' : undefined)
