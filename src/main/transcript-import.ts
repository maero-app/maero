import { existsSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { CLAUDE_NOISE, agyHome, blocks, cleanUserText, iso, parseAgySession, parseCodexSession, sessionFiles } from './chat-import'
import { readAgyConversation } from './agy-history'
import { logText } from './chat-log'
import { claudeSessionFile } from './session-restore'
import { importedUserMessage } from '@shared/message-source'
import type { TranscriptLine } from './transcript-store'
import type { ChatAgent, ChatLogMessage } from '@shared/types'

// 본문을 저장하기 전에 있던 오케스트레이션 대화를 CLI 자체 기록에서 한 번 가져온다 (화면 표시용, 원본은 읽기만 한다).
// 담는 것은 사람이 쓴 말(자동·음성 전달 포함)과 답 글뿐이다. 도구 호출·결과, 생각, 압축 요약, 시스템 안내, 서브에이전트 대화는 뺀다.
// 기록이 수백 MB일 수 있어 조각으로 읽고, 필요한 줄만 JSON으로 푼다 (조각 사이에 다른 일이 끼어들 수 있다).

const CHUNK = 1024 * 1024

export interface ImportTarget {
  agent: ChatAgent
  cwd: string
  sessionId?: string
  /** 프로필 폴더 (기본 프로필은 null) */
  home: string | null
}

/** 줄마다 부른다. 줄은 Buffer 그대로 주어 필요 없는 큰 줄을 글자로 바꾸지 않는다 */
async function eachLine(file: string, fn: (line: Buffer) => void): Promise<void> {
  const fh = await open(file, 'r')
  try {
    let rest: Buffer[] = []
    for (;;) {
      const buf = Buffer.allocUnsafe(CHUNK)
      const { bytesRead } = await fh.read(buf, 0, CHUNK, null)
      if (!bytesRead) break
      let from = 0
      for (let nl = buf.indexOf(10); nl >= 0 && nl < bytesRead; nl = buf.indexOf(10, from)) {
        const part = buf.subarray(from, nl)
        fn(rest.length ? Buffer.concat([...rest, part]) : part)
        rest = []
        from = nl + 1
      }
      if (from < bytesRead) rest.push(buf.subarray(from, bytesRead))
    }
    if (rest.length) fn(Buffer.concat(rest))
  } finally {
    await fh.close()
  }
}

/** 가져온 메시지를 저장할 줄로 */
function toLine(role: 'user' | 'assistant', text: string, at: number): TranscriptLine | null {
  if (role === 'assistant') return text.trim() ? { t: 'a', at, text: logText(text.trim()) } : null
  const clean = cleanUserText(text)
  if (!clean) return null
  const m = importedUserMessage(clean)
  return { t: 'u', at, text: logText(m.text), ...(m.source ? { src: m.source } : {}) }
}

const joinText = (content: unknown): string => blocks(content).filter((b) => b.type === 'text' && typeof b.text === 'string').map((b) => b.text!).join('\n')

/** Claude 세션 기록(jsonl). before가 있으면 그 시각부터의 대화는 뺀다 (이미 앱에 저장되고 있다) */
export async function importClaude(file: string, max: number, before = 0): Promise<TranscriptLine[]> {
  let out: TranscriptLine[] = []
  const seen = new Set<string>()
  /** 마지막 턴이 답을 끝내지 못했는가 */
  let unfinished = false
  await eachLine(file, (b) => {
    const assistant = b.includes('"type":"assistant"')
    const queued = !assistant && b.includes('"queued_command"')
    if (!assistant && !queued && (!b.includes('"type":"user"') || b.includes('"tool_use_id":"'))) return
    // 도구 호출만 든 줄은 풀지 않는다 (턴이 아직 끝나지 않았다는 것만 기억한다)
    if (assistant && !b.includes('"type":"text"')) {
      if (!before && !b.includes('"isSidechain":true')) unfinished = !/"stop_reason":"(end_turn|stop_sequence|max_tokens|refusal)"/.test(b.subarray(-4000).toString('latin1') + b.subarray(0, 4000).toString('latin1'))
      return
    }
    let o: Record<string, any>
    try {
      o = JSON.parse(b.toString('utf8'))
    } catch {
      return
    }
    if (o.isSidechain === true || o.isMeta === true || o.isCompactSummary === true || o.isVisibleInTranscriptOnly === true || o.toolUseResult) return
    if (o.origin && o.origin.kind !== 'human') return
    const at = iso(o.timestamp)
    if (before && at >= before) return
    if (o.type === 'assistant') {
      const m = o.message ?? {}
      if (o.isApiErrorMessage === true || String(m.model ?? '').startsWith('<')) return
      unfinished = m.stop_reason === 'tool_use' || m.stop_reason == null
      for (const c of blocks(m.content)) {
        const l = c.type === 'text' && c.text ? toLine('assistant', c.text, at) : null
        if (l) out.push(l)
      }
    } else if (o.type === 'user' || o.type === 'attachment') {
      const a = o.attachment
      if (o.type === 'attachment' && (a?.type !== 'queued_command' || a.commandMode !== 'prompt' || a.origin || a.isMeta)) return
      const id = o.type === 'user' ? o.uuid : a.source_uuid
      if (typeof id === 'string') {
        if (seen.has(id)) return
        seen.add(id)
      }
      const text = joinText(o.type === 'user' ? o.message?.content : a.prompt)
      const raw = text.trim()
      if (/^\[Request interrupted by user/.test(raw)) unfinished = false // 사용자가 멈춘 것은 끊긴 것이 아니다
      if (!raw || CLAUDE_NOISE.test(raw) || raw.startsWith('<task-notification')) return
      const l = toLine('user', text, at)
      if (!l) return
      out.push(l)
      unfinished = true
    }
    if (out.length > max * 2) out = out.slice(-max)
  })
  out = out.slice(-max)
  if (unfinished && out.length) out.push({ t: 'cut', at: Date.now() })
  return out
}

const fromMessages = (list: ChatLogMessage[], max: number, before: number): TranscriptLine[] =>
  list.filter((m) => !before || m.at < before).map((m) => toLine(m.role, m.text, m.at)).filter((l): l is TranscriptLine => !!l).slice(-max)

async function importCodex(file: string, max: number, before: number): Promise<TranscriptLine[]> {
  const keep: string[] = []
  await eachLine(file, (b) => {
    if (b.includes('"session_meta"') || (b.includes('"response_item"') && (b.includes('"input_text"') || b.includes('"output_text"')))) keep.push(b.toString('utf8'))
  })
  return fromMessages(parseCodexSession(keep.join('\n'))?.messages ?? [], max, before)
}

/** CLI 기록에서 옛 대화를 가져온다. 기록을 찾을 수 없으면 빈 목록 */
export async function importTranscript(t: ImportTarget, max: number, before = 0): Promise<TranscriptLine[]> {
  if (!t.sessionId || !/^[\w-]{1,200}$/.test(t.sessionId)) return []
  if (t.agent === 'claude') {
    const { file } = claudeSessionFile(t.home, t.cwd, t.sessionId)
    return existsSync(file) ? importClaude(file, max, before) : []
  }
  if (t.agent === 'codex') {
    const file = sessionFiles({ agent: 'codex', profile: '', home: t.home ?? join(homedir(), '.codex') }).find((f) => f.endsWith(`-${t.sessionId}.jsonl`))
    return file ? importCodex(file, max, before) : []
  }
  if (t.agent !== 'gemini') return [] // ACP 에이전트는 처음부터 본문을 저장한다: 가져올 옛 기록이 없다
  const db = join(agyHome(homedir()), 'conversations', `${t.sessionId}.db`)
  const c = existsSync(db) ? readAgyConversation(db) : null
  return c ? fromMessages(parseAgySession(c).messages, max, before) : []
}
