// "다른 맥 연결": 이 맥(클라이언트)과 상대 맥(서버)이 주고받는 모양. 화면(window.api.macs)과 메인(remote-mac/)이 함께 쓴다.
// 토큰·주소·인증서는 여기 없다: 메인 밖으로 나가지 않는다.
import type { MacWork } from './mac-work'
import type { PhoneProfiles, PhoneProject } from './projects'
import type { SlashList } from './slash-commands'
import type { AgentKind, AttachmentUpload, ChatAgent, ChatEvent, ChatInfo, IdeApi, PermissionRequest } from './types'

/** 상대 맥의 사용자가 이 맥에 따로 켜 준 것 */
export interface MacGrants {
  files: boolean
  terminal: boolean
  /** 이 맥의 AI가 맡기는 일을 받는다. 없으면 일 맡기기를 모르는 옛 판이다 */
  work?: boolean
  /** 위험한 승인도 이 맥에서 허용할 수 있다. 없으면 가리지 않는 옛 판이다 */
  approve?: boolean
}

export type MacEntryKind = 'dir' | 'file'
/** 상대 맥의 폴더 하나 */
export interface MacDir {
  entries: { name: string; kind: MacEntryKind; size: number; mtime: number }[]
  /** 숨김·비밀 파일이나 밖을 가리키는 링크라 보이지 않는 것의 수 */
  hidden: number
  /** 너무 많아 뺀 것의 수 */
  more: number
}

/** 상대 맥의 파일을 이 맥 화면에 보일 모양. HTML과 SVG도 글로만 온다 */
export type MacFileView = { size: number; mtime: number } & (
  | { as: 'text'; text: string; markdown: boolean; cut: boolean }
  | { as: 'image'; url: string }
  | { as: 'pdf'; pages: number }
  /** 커서 아직 받지 않았다. 눌러야 받는다 */
  | { as: 'big' }
  /** 볼 수 없는 형식이거나 너무 크다. 내려받기만 된다 */
  | { as: 'none' }
)

export interface MacTermInfo {
  id: string
  agent: AgentKind
  /** 프로젝트 이름과 그 아래 경로 */
  folder: string
  projectId?: string
}
/** 최근 화면과 창 크기. mine: 크기를 이 맥이 정한다 */
export interface MacTermScreen {
  tail: string
  cols: number
  rows: number
  mine: boolean
}
/**
 * 상대 맥 터미널에서 온 것.
 * screen: 화면을 지우고 처음부터 그린다 (skipped: 출력이 많아 사이를 건너뛰었다), off: 떨어졌다 (다시 붙으면 screen이 온다),
 * late: 친 글자가 늦게 도착해 상대가 버렸다
 */
export type MacTermEvent =
  | { t: 'screen'; screen: MacTermScreen; skipped: boolean }
  | { t: 'data'; data: string }
  | { t: 'size'; cols: number; rows: number; mine: boolean }
  | { t: 'exit'; code: number }
  | { t: 'off'; why: 'lost' | 'grant' | 'gone' | 'flood' }
  | { t: 'late' }

/** server.info의 답 */
export interface ServerInfo {
  app: string
  version: string
  name: string
  proto: number
  /** 붙을 수 있는 가장 낮은 판 */
  min: number
  features: string[]
  /** 파일과 터미널을 아는 판만 알린다 */
  grants?: MacGrants
}

/**
 * 붙지 못한 이유.
 * tailscale-off: 이 맥에 테일스케일 주소가 없다, mac-off: 답이 없다, app-off: 맥은 켜져 있는데 받는 프로그램이 없다,
 * revoked: 상대가 연결을 끊었다, update-here: 이 맥의 마에로가 낮다, cert: 인증서가 맞지 않는다,
 * same-mac: 이 맥 자신이다, busy: 상대에 붙은 기기가 많다, refused: 상대가 받지 않는다, vault: 저장해 둔 연결 정보를 읽지 못했다
 */
export type MacIssue = 'tailscale-off' | 'mac-off' | 'app-off' | 'revoked' | 'update-here' | 'cert' | 'same-mac' | 'busy' | 'refused' | 'vault'

export interface MacView {
  id: string
  name: string
  state: 'connecting' | 'online' | 'offline'
  issue?: MacIssue
  /** 다음에 다시 붙어 볼 시각. 없으면 스스로 다시 붙지 않는다 */
  retryAt?: number
  /** 상대의 판. 옛 판이라 알려 주지 않으면 없다 */
  version?: string
  features: string[]
  /** 상대가 켜 준 것. 없으면 파일과 터미널을 모르는 옛 판이다 */
  grants?: MacGrants
  /** 이 맥의 사용자가 이 맥의 AI에게 이 상대에게 일을 맡겨도 된다고 켰다 */
  work?: true
  /** 이 맥에서 할 수 없어 상대 맥이나 폰에서 입력해야 하는 것의 수 */
  waiting: { secret: number; pin: number; show: number }
}

/** 상대 맥의 승인 요청. risky: 허용할 때 한 번 더 확인한다 (메인이 정하고 메인이 확인한다) */
export interface MacPerm extends PermissionRequest {
  risky: boolean
  /** 상대 맥이 위험하다고 봤다. 상대가 위험한 승인을 켜 주지 않았으면 여기서 허용할 수 없다 */
  held?: true
}

export interface MacSnapshot {
  chats: ChatInfo[]
  projects: PhoneProject[]
  perms: MacPerm[]
}

/** 닫힌 지난 대화 한 줄 */
export interface MacPast {
  kind: 'chat' | 'orchestrator'
  id: string
  title: string
  agent: ChatAgent
  updatedAt: number
  projectId?: string
}

export interface MacNewOptions {
  projects: PhoneProject[]
  profiles: PhoneProfiles
  agents: { agent: ChatAgent; label: string; ready: boolean }[]
}

export interface MacNewChat {
  projectId: string | null
  kind: 'chat' | 'orchestrator'
  agent: ChatAgent
  profile: string
}

export interface MacQueueItem {
  id: string
  text: string
  sending?: true
}

/** 메인 → 화면. chat의 n은 이 맥이 받은 차례다 (MacPage.seq와 견준다) */
export type MacEvent =
  | { k: 'views'; views: MacView[] }
  | { k: 'data'; id: string; data: MacSnapshot }
  | { k: 'chat'; id: string; chat: string; ev: ChatEvent; n: number }
  | { k: 'queue'; id: string; chat: string; items: MacQueueItem[] }
  /** 지난 대화 목록이 바뀌었다 */
  | { k: 'past'; id: string }
  | { k: 'term'; id: string; term: string; ev: MacTermEvent }
  /** 터미널 목록이 바뀌었다 */
  | { k: 'terms'; id: string }
  /** 상대 맥에 맡긴 일 */
  | { k: 'work'; work: MacWork[] }
  /** 내려받기가 나아갔다 */
  | { k: 'save'; job: string; done: number; total: number }

export interface MacPage {
  events: ChatEvent[]
  cursor: number | null
  seq: number
}

export type MacPairFail = 'bad-link' | 'expired' | 'tailscale-off' | 'mac-off' | 'app-off' | 'cert' | 'refused' | 'same-mac' | 'too-many' | 'no-vault' | 'unsafe-address' | 'limit' | 'update-here'
export type MacPairResult = { ok: true; id: string } | { ok: false; why: MacPairFail }

/** unsure: 들어갔는지 알 수 없다 (다시 보내지 않았다), offline: 보내지 못했다, error: 상대가 받지 않았다 */
export type MacSendResult = { ok: true } | { ok: false; why: 'unsure' | 'offline' | 'error'; message?: string }

export interface MacsApi {
  views(): Promise<MacView[]>
  data(id: string): Promise<MacSnapshot | null>
  /** 붙여 넣은 링크를 읽기만 한다 (접속하지 않는다) */
  preview(link: string): Promise<{ ok: true; name: string; host: string } | { ok: false; why: MacPairFail }>
  connect(link: string): Promise<MacPairResult>
  /** 이 맥에서 연결을 지운다 (토큰도 지운다). both: 상대의 기기 목록에서도 지웠다, here: 상대에 붙지 못해 이 맥에서만 지웠다 */
  remove(id: string): Promise<'both' | 'here'>
  retry(id: string): Promise<void>
  /** 이 맥의 AI가 이 상대에게 일을 맡겨도 되는지 켜고 끈다. 도구에는 이 길이 없다 */
  setWork(id: string, on: boolean): Promise<void>
  /** 이 맥의 지휘자들이 맡긴 일 */
  work(): Promise<MacWork[]>
  workStop(id: string): Promise<void>
  page(id: string, chat: string, before?: number): Promise<MacPage | null>
  /** 상대가 슬래시 명령 목록을 주지 않으면 null */
  slash(id: string, chat: string): Promise<SlashList | null>
  send(id: string, chat: string, text: string, files: AttachmentUpload[], queue: boolean): Promise<MacSendResult>
  stop(id: string, chat: string): Promise<void>
  close(id: string, chat: string): Promise<void>
  queue(id: string, chat: string): Promise<MacQueueItem[]>
  queueRemove(id: string, chat: string, item: string): Promise<void>
  past(id: string): Promise<MacPast[]>
  /** 지난 대화를 상대 맥에서 다시 연다. 열린 대화의 id를 준다 */
  open(id: string, kind: MacPast['kind'], record: string): Promise<string>
  newOptions(id: string): Promise<MacNewOptions>
  create(id: string, req: MacNewChat): Promise<string>
  /** 위험한 일의 허용은 메인이 Touch ID나 확인 창으로 한 번 더 묻는다. canceled: 거기서 그만두었다 */
  respond(id: string, perm: string, decision: 'once' | 'deny'): Promise<'done' | 'canceled'>
  /** 상대 맥의 그림을 data URL로 */
  image(id: string, url: string): Promise<string | null>
  /** 상대 맥의 파일을 저장 창으로 받는다 */
  saveFile(id: string, url: string, name: string): Promise<'saved' | 'canceled' | 'failed'>
  /** path는 프로젝트 폴더 기준. ''이면 프로젝트 폴더 */
  files(id: string, project: string, path: string): Promise<MacDir>
  /** big: 크다고 알린 파일도 받는다 */
  fileOpen(id: string, project: string, path: string, big: boolean): Promise<MacFileView>
  /** 연 PDF의 한 쪽(1부터)을 그림 data URL로 */
  pdfPage(id: string, project: string, path: string, page: number): Promise<string | null>
  /** 저장 창으로 곳을 고르고 나눠 받는다. job은 진행과 취소에 쓰는 이름 */
  fileSave(id: string, project: string, path: string, job: string): Promise<'saved' | 'canceled'>
  fileCancel(job: string): Promise<void>
  terms(id: string): Promise<MacTermInfo[]>
  /** 프로젝트 폴더에서 새 셸을 연다. 붙은 채로 열리지는 않는다: 칸이 termShow로 붙는다 */
  termOpen(id: string, project: string, cols: number, rows: number): Promise<string>
  /** 이 터미널을 본다. 끊겼다 붙어도 termHide까지 저절로 다시 붙는다. 내용은 이벤트로 온다 */
  termShow(id: string, term: string): Promise<void>
  termHide(id: string, term: string): Promise<void>
  /** 보내지 못했으면 false. 나중에 다시 보내지 않는다 */
  termWrite(id: string, term: string, data: string): Promise<boolean>
  /** 이만큼 그렸다. 알려야 다음 출력이 온다 */
  termDrawn(id: string, term: string, n: number): Promise<void>
  /** 창 크기를 이 맥이 정한다 */
  termSize(id: string, term: string, cols: number, rows: number): Promise<void>
  termEnd(id: string, term: string): Promise<void>
  onEvent(cb: (e: MacEvent) => void): () => void
}

/** window.api 전체 (types.ts가 이 파일을 다시 import하면 순환이 된다) */
export type AppApi = IdeApi & { macs: MacsApi }

/** 화면이 상대 맥 대화를 가리키는 열쇠 (칸·초안). 앱을 다시 켜면 대화 id가 바뀌므로 thread를 쓴다 */
export const macKey = (id: string, thread: string): string => `mac:${id}:${thread}`
export function parseMacKey(key: string): { id: string; thread: string } | null {
  const m = /^mac:([0-9a-f]{16}):(.+)$/.exec(key)
  return m ? { id: m[1], thread: m[2] } : null
}
/** 상대 맥의 터미널과 파일 칸. 대화와 같은 열쇠 모양에 종류를 붙인다 */
export const macTermKey = (id: string, term: string): string => macKey(id, `term:${term}`)
export const macFilesKey = (id: string, project: string): string => macKey(id, `files:${project}`)
export function parseMacPane(key: string): { id: string; kind: 'chat' | 'term' | 'files'; ref: string } | null {
  const k = parseMacKey(key)
  if (!k) return null
  const m = /^(term|files):(.+)$/.exec(k.thread)
  return m ? { id: k.id, kind: m[1] as 'term' | 'files', ref: m[2] } : { id: k.id, kind: 'chat', ref: k.thread }
}
export const threadOf = (c: Pick<ChatInfo, 'id' | 'thread'>): string => c.thread ?? c.id
