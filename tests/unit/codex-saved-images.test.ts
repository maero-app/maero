import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { codexSessionExists } from '../../src/main/chat-import'
import { withSavedImages } from '../../src/main/gen-images'
import type { ChatEvent } from '../../src/shared/types'

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 7)])
const SID = '01a2a378-ef3a-7732-9a22-fd483fb48210'

test('Codex 채팅을 다시 열면 글에 경로가 없는 그림도 만든 때 자리에 나온다', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'cximg-')))
  const dir = join(root, SID)
  mkdirSync(dir)
  const img = (n: string, at: number) => {
    writeFileSync(join(dir, n), PNG)
    utimesSync(join(dir, n), at, at)
    return join(dir, n)
  }
  const early = img('early.png', 50)
  const one = img('one.png', 150)
  const shown = img('shown.png', 160)
  const last = img('last.png', 400)
  writeFileSync(join(dir, 'not-image.png'), 'hello')
  writeFileSync(join(root, 'other.png'), PNG)
  const outside = join(realpathSync(mkdtempSync(join(tmpdir(), 'cxout-'))), 's.png')
  writeFileSync(outside, PNG)
  symlinkSync(outside, join(dir, 'link.png'))
  const evs: ChatEvent[] = [
    { type: 'user', text: '그려줘', prepended: false, at: 100_000 },
    { type: 'text', msgId: 'a', key: 'a', text: '완성', at: 200_000 },
    { type: 'image', id: 'log-1:shown.png', name: 'shown.png', path: shown },
    { type: 'user', text: '하나 더', prepended: false, at: 300_000 }
  ]
  const out = withSavedImages(evs, root, SID)
  assert.deepEqual(out.map((e) => (e.type === 'image' ? e.path : e.type)), ['user', early, one, 'text', shown, 'user', last])
  assert.deepEqual(withSavedImages(out, root, SID), out) // 두 번 해도 늘지 않는다
  assert.equal(withSavedImages(evs, root, '../' + SID), evs)
  assert.equal(withSavedImages(evs, root, undefined), evs)
  assert.equal(withSavedImages(evs, root, 'no-such'), evs)
})

test('Codex가 압축한 세션 기록(.jsonl.zst)도 있는 것으로 본다', () => {
  const home = mkdtempSync(join(tmpdir(), 'cxses-'))
  assert.equal(codexSessionExists(home, SID), false)
  const d = join(home, 'sessions', '2026', '10', '04')
  mkdirSync(d, { recursive: true })
  writeFileSync(join(d, `rollout-2026-10-04T16-50-50-${SID}.jsonl.zst`), '')
  assert.equal(codexSessionExists(home, SID), true)
  assert.equal(codexSessionExists(home, SID.replace('01', '02')), false)
})
