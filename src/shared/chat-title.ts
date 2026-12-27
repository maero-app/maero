// 사용자가 정하는 채팅 이름의 규칙. 폰·데스크톱·저장소가 모두 이 검사를 거친다 (main이 최종 검사).

/** 이름의 최대 글자 수 (저장소가 제목을 자르는 길이와 같다) */
export const CHAT_TITLE_MAX = 80

export type ChatTitleParse = { ok: true; title: string } | { ok: false; reason: string }
/** 이름 바꾸기 결과 (title은 정리된 이름) */
export type ChatRenameResult = ChatTitleParse

/** 줄바꿈·제어 문자는 빈칸으로, 글 방향을 뒤집는 문자와 보이지 않는 문자는 없앤 뒤 앞뒤 공백을 뗀다. 빈 이름과 80자가 넘는 이름은 거부한다 */
export function parseChatTitle(v: unknown): ChatTitleParse {
  if (typeof v !== 'string') return { ok: false, reason: '이름 형식이 맞지 않습니다.' }
  const title = v
    .slice(0, 10_000)
    .replace(/[\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g, '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!title.replace(/[\u200c\u200d\u00ad\u3164\s]/g, '')) return { ok: false, reason: '이름을 입력해 주세요.' }
  if (title.length > CHAT_TITLE_MAX) return { ok: false, reason: `이름은 ${CHAT_TITLE_MAX}자까지 쓸 수 있습니다.` }
  return { ok: true, title }
}

/** 카드가 뜬 뒤 이름이 바뀌었으면 카드에 적힌 옛 이름을 지금 이름으로 바꿔 보인다 ("작업자 · 이름"처럼 앞말이 붙은 것도) */
export function currentTitle(shown: string, atRequest: string, now: string | false | undefined): string {
  if (!now || !atRequest || now === atRequest) return shown
  if (shown === atRequest) return now
  return shown.endsWith(' · ' + atRequest) ? shown.slice(0, -atRequest.length) + now : shown
}
