// 음성으로 한 지시에도 승인 규칙 한 줄이 정확히 한 번 붙는다: 말 → 대화 엔진 → 실제 채팅 → 에이전트 CLI가 받은 글 (맥·폰)
import './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ChatManager } from '../../src/main/chat'
import { ConversationHub, type ConvClient } from '../../src/main/remote/conversation'
import { chatSessionPort } from '../../src/main/voice/conversation/ide-ports'
import { ConversationService } from '../../src/main/voice/conversation/service'
import { approvalLine, withApprovalLine } from '../../src/shared/approval-mode'
import { fakeTts } from './helpers/fake-synth'
import { until, wait } from './helpers/wait'

/** 앞단이면 늘 세션으로 넘기고, 채팅이면 받은 글을 inbox에 적고 답한다 */
const FAKE_CLAUDE = `
const { appendFileSync } = require('node:fs')
const args = process.argv.slice(2)
const sys = args[args.indexOf('--system-prompt') + 1] || ''
const front = args.includes('--system-prompt') && sys.includes('앞단이다')
const summary = args.includes('--system-prompt') && !front
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
let n = 0
require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l)
  if (m.type !== 'user') return
  const c = m.message.content
  const text = typeof c === 'string' ? c : c.filter((x) => x.type === 'text').map((x) => x.text).join('')
  if (front || summary) {
    const reply = summary || text.includes('연결 확인') ? '네.' : 'R: task\\nS: 네, 세션에 물어볼게요.\\nU: 요청'
    out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: reply } } })
    return out({ type: 'result', result: reply, is_error: false })
  }
  appendFileSync(process.env.INBOX, JSON.stringify(text) + '\\n')
  out({ type: 'system', subtype: 'init', session_id: 'fake-session' })
  out({ type: 'assistant', message: { id: 'm' + ++n, content: [{ type: 'text', text: '했어요.' }] } })
  out({ type: 'result', session_id: 'fake-session', is_error: false, usage: {} })
})
`
const FAKE_AUDIO = `
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
let talk = 0
const pcm = (v) => { const b = Buffer.alloc(1024); for (let i = 0; i < 512; i++) b.writeInt16LE(v, i * 2); return b.toString('base64') }
out({ t: 'ready', voice: 'fake', rate: 16000 })
setInterval(() => out({ t: 'pcm', ts: Date.now(), d: pcm(talk-- > 0 ? 29000 : 0) }), 32)
require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l)
  if (m.cmd === 'inject') talk = 15
  if (m.cmd === 'play' || m.cmd === 'skip') out({ t: 'tts_done', id: m.id, ts: Date.now() })
  if (m.cmd === 'stop') out({ t: 'tts_stopped', ts: Date.now() })
  if (m.cmd === 'quit') process.exit(0)
})
`
const count = (s: string, x: string): number => s.split(x).length - 1

for (const where of ['mac', 'phone'] as const) {
  test(`승인 규칙(${where}): 음성 지시마다 에이전트가 받는 글에 한 줄이 정확히 한 번 있다`, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'voice-approval-'))
    const inbox = join(dir, 'inbox.jsonl')
    const bin = (name: string, src: string): string => {
      writeFileSync(join(dir, name), `#!${process.execPath}\n${src}`)
      chmodSync(join(dir, name), 0o755)
      return join(dir, name)
    }
    bin('rvaudio', FAKE_AUDIO)
    const claude = bin('claude', FAKE_CLAUDE)
    process.env.MAERO_CLAUDE_BIN = claude
    process.env.INBOX = inbox
    const chats = new ChatManager({ event: () => {}, info: () => {}, queue: () => {} })
    const chat = chats.open({ agent: 'claude', profile: 'default', cwd: dir, injectRules: false })
    let heard = ''
    let hub: ConversationHub | undefined
    const svc = new ConversationService({
      emit: (ev) => hub?.onEvent(ev),
      paths: { helperDir: dir, vadModel: '' },
      claudeBin: claude,
      claudeEnv: () => ({ PATH: process.env.PATH ?? '' }),
      models: () => ({ front: 'fake-front' }),
      handsFree: null,
      session: chatSessionPort(chats),
      log: () => {},
      tts: fakeTts(),
      makeRecognizer: () => ({ start: async () => {}, transcribe: async () => heard, stop: () => {} }),
      makeDetector: () => ({ feed: (f: Float32Array) => ({ voiced: f[0] > 0.5, db: 0 }) })
    })
    const got = (): string[] => (existsSync(inbox) ? readFileSync(inbox, 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l) as string) : [])
    let timer: ReturnType<typeof setInterval> | undefined
    let talk = 0
    try {
      if (where === 'phone') {
        const client: ConvClient = { send: () => {}, buffered: () => 0 }
        hub = new ConversationHub({ service: svc, ready: () => true, chat: (id) => (id === chat.id ? { title: '채팅' } : null), log: () => {} })
        assert.equal((hub.handle(client, 'conv.start', [chat.id, false]) as { ok: boolean }).ok, true)
        const frame = (v: number): Buffer => {
          const b = Buffer.alloc(4 + 1024)
          b.write('RM')
          for (let i = 0; i < 512; i++) b.writeInt16LE(v, 4 + i * 2)
          return b
        }
        timer = setInterval(() => hub!.audio(client, frame(talk-- > 0 ? 29000 : 0)), 32)
        await until(() => svc.state().phase === 'listening')
      } else assert.deepEqual(await svc.start({ mic: false, mute: true, target: chat.id }), { ok: true })
      const words = ['README 요약해서 정리해 줘', '그 결과를 파일로 저장해 줘']
      for (const [i, w] of words.entries()) {
        heard = w
        if (where === 'phone') talk = 15
        else svc.inject(`u${i}`, '/dev/null')
        await until(() => got().length === i + 1, 15_000)
        await until(() => svc.state().running === 0 && svc.state().phase === 'listening', 15_000)
        await wait(500)
      }
      const texts = got()
      assert.equal(texts.length, 2)
      for (const [i, t] of texts.entries()) {
        assert.equal(count(t, approvalLine()), 1, t)
        assert.equal(count(t, withApprovalLine('', approvalLine()).trim()), 1, t)
        assert.ok(t.includes(`"${words[i]}"`), t)
      }
    } finally {
      clearInterval(timer)
      svc.stop()
      chats.disposeAll()
    }
  })
}
