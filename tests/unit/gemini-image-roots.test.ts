import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { ChatManager } from '../../src/main/chat'
import { addImageRoot, addWorkspaceRoot, agyBrainRoot, checkImage, defaultImageRoots, imagePathsInText, withTextImages } from '../../src/main/gen-images'
import { sanitizeEvent } from '../../src/main/remote/service'
import { MARKDOWN_JS } from '../../src/main/remote/markdown-client'
import type { ChatEvent } from '../../src/shared/types'

// Gemini(agy) 이미지가 폰·PC 채팅에 안 보이던 문제: agy는 brain/<대화>/ 와 작업 폴더 최상위에 저장하고
// 답 글에 [x.jpg](file://…)·![](/…jpg)로 적는데, 허용 폴더가 nanobanana-output·generated_images뿐이라 걸러졌다.

process.env.MAERO_GEMINI_BACKEND = 'gemini'
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 7)])
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 3)])

// 가짜 홈: <home>/.gemini/antigravity-cli/brain/<대화>/x.jpg, <home>/.gemini/oauth_creds.png(허용 밖), <home>/Documents/Maero/…
const home = realpathSync(mkdtempSync(join(tmpdir(), 'gimg-home-')))
const brain = agyBrainRoot(home)
const conv = join(brain, '8f45643a-cffe-4f35-8bed-65cebedc80e8')
mkdirSync(conv, { recursive: true })
const selfie = join(conv, 'cat_photo_1797764592183.jpg')
writeFileSync(selfie, JPG)
writeFileSync(join(home, '.gemini', 'oauth_creds.png'), PNG)
const outside = realpathSync(mkdtempSync(join(tmpdir(), 'gimg-out-')))
writeFileSync(join(outside, 'secret.png'), PNG)
mkdirSync(join(outside, 'deep'))
writeFileSync(join(outside, 'deep', 'x.png'), PNG)
symlinkSync(join(outside, 'secret.png'), join(conv, 'link.png'))
symlinkSync(join(outside, 'deep'), join(conv, 'dirlink'))
addImageRoot(brain)

test('기본 허용 폴더: ~/Documents/Maero·첨부·Codex·agy brain만, ~/.gemini 자체(인증 파일)는 넣지 않는다', () => {
  const r = defaultImageRoots(home)
  assert.ok(r.includes(join(home, 'Documents', 'Maero')))
  assert.ok(r.includes(join(home, '.gemini', 'antigravity-cli', 'brain')))
  assert.ok(!r.includes(join(home, '.gemini')) && !r.includes(join(home, '.gemini', 'antigravity-cli')))
  assert.ok(!r.includes(home))
  assert.equal(checkImage(join(home, '.gemini', 'oauth_creds.png')), null)
})

test('경로 인식: agy 답의 [x.jpg](file://…)·![](절대 경로)·"saved at: 경로"·퍼센트 인코딩 file:// 주소', () => {
  assert.deepEqual(imagePathsInText(`> **결과:** (사진 전송) [cat_photo_1797764592183.jpg](file://${selfie})  \n> 어때`, home), [selfie])
  assert.deepEqual(imagePathsInText(`![고양이 사진](${selfie})\n\n*(원본: \`${selfie}\`)*`), [selfie])
  assert.deepEqual(imagePathsInText(`Generated image saved at: ${selfie}\n\nWhat it shows`), [selfie])
  const spaced = join(conv, 'a b.png')
  writeFileSync(spaced, PNG)
  assert.deepEqual(imagePathsInText(`[a b](file://${spaced.replace(' ', '%20')})`), [spaced])
})

test('허용 폴더 밖 거부: 다른 폴더·~/.gemini 인증 파일·https 주소', () => {
  assert.deepEqual(imagePathsInText(`${join(outside, 'secret.png')} 그리고 file://${join(outside, 'secret.png')}`), [])
  assert.deepEqual(imagePathsInText(`${join(home, '.gemini', 'oauth_creds.png')}`), [])
  assert.deepEqual(imagePathsInText('https://example.com/a.png'), [])
})

test('경로 탈출 거부: ".."·%2e%2e·심볼릭 링크 파일·심볼릭 링크 폴더', () => {
  const rel = '../../../../' + outside.split('/').slice(1).join('/') + '/secret.png'
  assert.equal(checkImage(join(conv, rel)), null)
  assert.deepEqual(imagePathsInText(`${conv}/${rel}`), [])
  assert.deepEqual(imagePathsInText(`file://${conv}/%2e%2e/%2e%2e/%2e%2e/%2e%2e/${outside.split('/').slice(1).join('/')}/secret.png`), [])
  assert.deepEqual(imagePathsInText(`![x](${rel})`, conv), [])
  assert.equal(checkImage(join(conv, 'link.png')), null)
  assert.equal(checkImage(join(conv, 'dirlink', 'x.png')), null)
  assert.equal(checkImage(join(conv, 'x.png\0.png')), null)
})

test('작업 폴더 허용: 홈 아래 깊은 폴더만, 홈·홈 밖·숨김 폴더·Library는 거부', () => {
  assert.equal(addWorkspaceRoot(home, home), false)
  assert.equal(addWorkspaceRoot('/', home), false)
  assert.equal(addWorkspaceRoot(outside, home), false)
  assert.equal(addWorkspaceRoot(join(home, '.ssh'), home), false)
  assert.equal(addWorkspaceRoot(join(home, 'Library', 'Messages'), home), false)
  assert.equal(addWorkspaceRoot(join(home, 'proj', '..', '..'), home), false)
  assert.equal(addWorkspaceRoot('relative/dir', home), false)
  const ws = join(home, 'Work', 'proj')
  mkdirSync(ws, { recursive: true })
  writeFileSync(join(ws, 'outfit.jpg'), JPG)
  assert.equal(checkImage(join(ws, 'outfit.jpg')), null)
  assert.equal(addWorkspaceRoot(ws, home), true)
  assert.equal(checkImage(join(ws, 'outfit.jpg')), join(ws, 'outfit.jpg'))
})

test('저장된 채팅을 다시 열면 답 글의 이미지가 그 답 바로 뒤에 다시 나온다 (같은 파일은 한 번)', () => {
  const evs: ChatEvent[] = [
    { type: 'user', text: '사진 보내줘', prepended: false },
    { type: 'text', msgId: 'log-1', key: 'log-1', text: `[사진](file://${selfie})` },
    { type: 'user', text: '안 보여', prepended: false },
    { type: 'text', msgId: 'log-3', key: 'log-3', text: `![다시](${selfie}) ${join(outside, 'secret.png')}` }
  ]
  const out = withTextImages(evs, join(home, 'Work', 'proj'))
  assert.deepEqual(out.map((e) => e.type), ['user', 'text', 'image', 'user', 'text'])
  const img = out[2] as Extract<ChatEvent, { type: 'image' }>
  assert.equal(img.path, selfie)
  // 폰으로는 경로 없이 인증이 필요한 URL만 나간다
  const ph = sanitizeEvent(img, 'chat-1') as Extract<ChatEvent, { type: 'image' }>
  assert.equal(ph.path, '')
  assert.match(ph.url ?? '', /^\/api\/image\/chat-1\/[0-9a-f]{24}$/)
})

test('폰 마크다운: 로컬 이미지 링크·이미지는 이름만 글로, http 링크는 그대로', () => {
  const window: Record<string, unknown> = {}
  runInNewContext(MARKDOWN_JS, { window, document: {}, requestAnimationFrame: () => 0, setTimeout: () => 0 })
  const R = window.RideMarkdown as { inline(s: string): { t: string; v?: string; href?: string }[] }
  // vm 안에서 만든 객체라 프로토타입이 달라 JSON으로 옮겨 비교한다
  const MD = { inline: (s: string): { t: string; v?: string; href?: string }[] => JSON.parse(JSON.stringify(R.inline(s))) }
  assert.deepEqual(MD.inline(`(사진) [a.jpg](file://${selfie}) 끝`).map((k) => k.v ?? k.t).join(''), '(사진) a.jpg 끝')
  assert.deepEqual(MD.inline(`![사진](/Users/x/Documents/Maero/o.jpg)`), [{ t: 'text', v: '사진' }])
  assert.deepEqual(MD.inline(`![](/Users/x/o.png)`), [{ t: 'text', v: 'o.png' }])
  assert.equal(MD.inline('[a](https://e.com/a.png)')[0].t, 'link')
})

// agy처럼 스트리밍 도중 답 글에 경로가 완성되면, 턴이 끝나기 전에 바로 image 이벤트가 나온다
const FAKE_STREAM = `#!/usr/bin/env node
const out = (o) => console.log(JSON.stringify(o))
out({ type: 'init', session_id: 's3', model: 'x' })
out({ type: 'message', role: 'assistant', content: '사진 보낼게 [x](file://' + process.env.FAKE_IMG.slice(0, 20), delta: true })
out({ type: 'message', role: 'assistant', content: process.env.FAKE_IMG.slice(20) + ') 어때?', delta: true })
setTimeout(() => { out({ type: 'message', role: 'assistant', content: ' 끝', delta: true }); out({ type: 'result', status: 'success', stats: {} }) }, 400)
`

test('스트리밍 중 이미지: 경로가 조각 경계에 걸쳐도 완성되는 즉시, 턴 끝 전에 한 번', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'fake-gstream-')))
  const bin = join(dir, 'gemini')
  writeFileSync(bin, FAKE_STREAM)
  chmodSync(bin, 0o755)
  process.env.MAERO_GEMINI_BIN = bin
  process.env.FAKE_IMG = selfie
  const events: ChatEvent[] = []
  const cm = new ChatManager({ event: (_id, ev) => events.push(ev), info: () => {}, queue: () => {} })
  const info = cm.open({ agent: 'gemini', profile: 'default', cwd: dir, injectRules: false, role: 'worker' }, 'p')
  cm.send(info.id, '사진')
  const t = Date.now()
  while (!events.some((e) => e.type === 'image') && Date.now() - t < 5000) await new Promise((r) => setTimeout(r, 10))
  assert.ok(events.some((e) => e.type === 'image'), '스트리밍 중 이미지')
  assert.ok(!events.some((e) => e.type === 'turn-done'), '턴이 끝나기 전에 나왔다')
  while (!events.some((e) => e.type === 'turn-done') && Date.now() - t < 5000) await new Promise((r) => setTimeout(r, 20))
  const imgs = events.filter((e) => e.type === 'image') as Extract<ChatEvent, { type: 'image' }>[]
  assert.deepEqual(imgs.map((i) => i.path), [selfie])
  cm.disposeAll()
  rmSync(dir, { recursive: true, force: true })
})

test('실제 홈 기준 기본값: ~/.gemini 자체는 허용 밖', () => {
  assert.ok(!defaultImageRoots().includes(join(homedir(), '.gemini')))
})
