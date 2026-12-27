import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ChatManager } from '../../src/main/chat'
import { attachDir } from '../../src/main/attachments'
import { geminiAttachParts } from '../../src/main/agents/gemini'
import { addImageRoot, geminiImageRoots, imageGenInstruction, imagePathsInText, newImagesSince, readImageDataUrl } from '../../src/main/gen-images'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import { sanitizeEvent } from '../../src/main/remote/service'
import { AGENT_IMAGE_GEN, AGENT_IMAGE_INPUT } from '../../src/shared/attachments'
import type { ChatEvent } from '../../src/shared/types'

// 이 파일은 기존 gemini CLI 경로를 검증한다 (agy 설치 여부와 무관하게)
process.env.MAERO_GEMINI_BACKEND = 'gemini'

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 7)])

test('Gemini 첨부: 이미지는 @경로, 첨부 폴더는 --include-directories 대상', () => {
  const a = { name: 'a b.png', mime: 'image/png', size: 1, kind: 'image', path: '/x/att/c1/1-0-a b.png' } as const
  const f = { name: 'n.txt', mime: 'text/plain', size: 1, kind: 'file', path: '/x/att/c1/1-1-n.txt' } as const
  const p = geminiAttachParts([a, f])
  assert.equal(p.refs, '@/x/att/c1/1-0-a\\ b.png ')
  assert.deepEqual(p.dirs, ['/x/att/c1'])
  assert.deepEqual(geminiAttachParts([]), { refs: '', dirs: [] })
  assert.equal(AGENT_IMAGE_INPUT.gemini, 'direct')
})

test('imagePathsInText: 허용 폴더 안의 절대·상대·file:// 경로만, https와 폴더 밖은 거부', () => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'gimg-cwd-')))
  const out = join(cwd, 'nanobanana-output')
  mkdirSync(out)
  writeFileSync(join(out, 'cat.png'), PNG)
  writeFileSync(join(cwd, 'outside.png'), PNG)
  for (const r of geminiImageRoots(cwd)) addImageRoot(r)
  const abs = join(out, 'cat.png')
  assert.deepEqual(imagePathsInText(`저장: ${abs}`, cwd), [abs])
  assert.deepEqual(imagePathsInText('![고양이](nanobanana-output/cat.png)', cwd), [abs])
  assert.deepEqual(imagePathsInText('./nanobanana-output/cat.png 와 `nanobanana-output/cat.png`', cwd), [abs])
  assert.deepEqual(imagePathsInText(`file://${abs}`, cwd), [abs])
  assert.deepEqual(imagePathsInText('https://example.com/nanobanana-output/cat.png', cwd), [])
  assert.deepEqual(imagePathsInText(join(cwd, 'outside.png'), cwd), [])
  assert.deepEqual(imagePathsInText('nanobanana-output/../outside.png', cwd), [])
  assert.deepEqual(imagePathsInText('nanobanana-output/cat.png'), [])
  assert.ok(readImageDataUrl(abs)?.startsWith('data:image/png;base64,'))
  assert.equal(readImageDataUrl(join(cwd, 'outside.png')), null)
  rmSync(cwd, { recursive: true, force: true })
})

const FAKE = `#!/usr/bin/env node
const fs = require('node:fs')
const a = process.argv.slice(2)
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ args: a }) + '\\n')
const out = (o) => console.log(JSON.stringify(o))
const dir = process.cwd() + '/nanobanana-output'
fs.mkdirSync(dir, { recursive: true })
fs.writeFileSync(dir + '/cat.png', Buffer.from(process.env.FAKE_PNG, 'base64'))
out({ type: 'init', session_id: 's1', model: 'x' })
out({ type: 'tool_use', tool_name: 'generate_image', tool_id: 't1', parameters: {} })
out({ type: 'tool_result', tool_id: 't1', status: 'success', output: 'Saved ' + dir + '/cat.png' })
out({ type: 'message', role: 'assistant', content: '만들었어요: nanobanana-output/cat.png', delta: true })
out({ type: 'result', status: 'success', stats: {} })
`

test('GeminiSession: 첨부는 @경로+--include-directories로, 만든 이미지는 image 이벤트 한 번', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'fake-gimg-')))
  const bin = join(dir, 'gemini')
  writeFileSync(bin, FAKE)
  chmodSync(bin, 0o755)
  process.env.MAERO_GEMINI_BIN = bin
  process.env.FAKE_LOG = join(dir, 'log.jsonl')
  process.env.FAKE_PNG = PNG.toString('base64')
  const events: ChatEvent[] = []
  const cm = new ChatManager({ event: (_id, ev) => events.push(ev), info: () => {}, queue: () => {} })
  const info = cm.open({ agent: 'gemini', profile: 'default', cwd: dir, injectRules: false, role: 'worker' }, 'p')
  cm.send(info.id, '고양이 그려줘', [{ name: 'in.png', mime: 'image/png', data: PNG.toString('base64') }])
  const t = Date.now()
  while (!events.some((e) => e.type === 'turn-done') && Date.now() - t < 5000) await new Promise((r) => setTimeout(r, 20))
  const args: string[] = JSON.parse(readFileSync(process.env.FAKE_LOG, 'utf8').trim().split('\n')[0]).args
  const prompt = args[args.indexOf('-p') + 1]
  assert.match(prompt, new RegExp(`\\n@${attachDir(info.id).replace(/[/.]/g, '\\$&')}/\\d+-0-in\\.png 고양이`))
  assert.ok(args.includes(`--include-directories=${attachDir(info.id)}`))
  const imgs = events.filter((e) => e.type === 'image') as Extract<ChatEvent, { type: 'image' }>[]
  assert.equal(imgs.length, 1)
  assert.equal(imgs[0].name, 'cat.png')
  assert.equal(imgs[0].path, join(dir, 'nanobanana-output', 'cat.png'))
  cm.disposeAll()
  rmSync(attachDir(info.id), { recursive: true, force: true })
})

// 스트림에 경로가 전혀 없어도, 턴 시작 이후 이미지 폴더에 생긴 새 파일은 턴 끝에 그림으로 나온다
const FAKE_SILENT = `#!/usr/bin/env node
const fs = require('node:fs')
const a = process.argv.slice(2)
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ args: a }) + '\\n')
const out = (o) => console.log(JSON.stringify(o))
const dir = process.cwd() + '/nanobanana-output'
fs.mkdirSync(dir, { recursive: true })
fs.writeFileSync(dir + '/new.png', Buffer.from(process.env.FAKE_PNG, 'base64'))
out({ type: 'init', session_id: 's2', model: 'x' })
out({ type: 'message', role: 'assistant', content: '완료했어요', delta: true })
out({ type: 'result', status: 'success', stats: {} })
`

test('이미지 생성 옵션: 지시문은 에이전트에만 붙고 화면 글은 그대로, 새 파일은 경로 없이도 자동 표시·중복 없음', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'fake-gimg2-')))
  const old = join(dir, 'nanobanana-output')
  mkdirSync(old)
  writeFileSync(join(old, 'old.png'), PNG)
  const past = new Date(Date.now() - 3600_000)
  utimesSync(join(old, 'old.png'), past, past)
  const bin = join(dir, 'gemini')
  writeFileSync(bin, FAKE_SILENT)
  chmodSync(bin, 0o755)
  process.env.MAERO_GEMINI_BIN = bin
  process.env.FAKE_LOG = join(dir, 'log.jsonl')
  process.env.FAKE_PNG = PNG.toString('base64')
  const events: ChatEvent[] = []
  const cm = new ChatManager({ event: (_id, ev) => events.push(ev), info: () => {}, queue: () => {} })
  const info = cm.open({ agent: 'gemini', profile: 'default', cwd: dir, injectRules: false, role: 'worker' }, 'p')
  cm.send(info.id, '로고 그려줘', [], 'image')
  const t = Date.now()
  while (!events.some((e) => e.type === 'turn-done') && Date.now() - t < 5000) await new Promise((r) => setTimeout(r, 20))
  const args: string[] = JSON.parse(readFileSync(process.env.FAKE_LOG, 'utf8').trim().split('\n')[0]).args
  assert.match(args[args.indexOf('-p') + 1], /\[이미지 생성 요청\]/)
  const user = events.find((e) => e.type === 'user') as Extract<ChatEvent, { type: 'user' }>
  assert.equal(user.text, '로고 그려줘')
  const imgs = events.filter((e) => e.type === 'image') as Extract<ChatEvent, { type: 'image' }>[]
  assert.deepEqual(imgs.map((i) => i.name), ['new.png'])
  assert.ok(events.findIndex((e) => e.type === 'image') < events.findIndex((e) => e.type === 'turn-done'))
  assert.deepEqual(newImagesSince(geminiImageRoots(dir), Date.now() - 600_000).map((p) => p.endsWith('new.png')), [true])
  cm.disposeAll()
  rmSync(dir, { recursive: true, force: true })
})

test('이미지 생성 지원 범위와 폰 버튼', () => {
  assert.ok(imageGenInstruction('codex')?.includes('image_gen'))
  assert.ok(imageGenInstruction('gemini')?.includes('nanobanana-output'))
  assert.equal(imageGenInstruction('claude'), null)
  assert.deepEqual(AGENT_IMAGE_GEN, { claude: false, codex: true, gemini: true, muse: false, grok: false })
  const js = String(ASSETS['/app.js'].body)
  assert.match(js, /label: '이미지 만들기'[^\n]+canGen\(c\.agent\)[^\n]+setMode\('image'\)/) // 첨부 메뉴 안
  assert.ok(!js.includes('genBtn'))
  assert.match(js, /GEN_AGENTS/)
  assert.ok(sanitizeEvent({ type: 'image', id: 'x', name: 'x.png', path: '/etc/passwd' }, 'c1'))
})
