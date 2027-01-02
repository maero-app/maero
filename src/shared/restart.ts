/** 다시 시작하면 끊기는 것 하나. title은 대화 제목이나 "프로그램 · 폴더"이고, 이미 닫힌 작업자가 남긴 일이면 비어 있다 */
export interface RestartItem {
  kind: 'chat' | 'worker' | 'terminal'
  title: string
}

/** 확인 화면에 보일 것 */
export interface RestartPlan {
  /** 지금 켜져 있는 앱의 번호. 다시 켜지면 바뀌므로 폰이 이것으로 알아본다 */
  boot: string
  items: RestartItem[]
  /** 아직 보내지 않은 대기 메시지 수 */
  waiting: number
  /** 내려받아 둔 새 버전. ready=이번에는 설치되지 않는다, staged=이미 설치할 준비를 마쳐 이번에 바뀐다 */
  update: 'ready' | 'staged' | null
}

export type RestartAnswer = { ok: true; boot: string } | { ok: false; reason: string }
