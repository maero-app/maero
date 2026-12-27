import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { clipboardFiles, pastedName } from '../../src/renderer/src/lib/clipboardFiles'
import { ATTACH_JS } from '../../src/main/remote/attach-client'

const NOW = new Date(2026, 11, 20, 9, 5, 7)
const png = (name = 'image.png') => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], name, { type: 'image/png' })

test('PC 붙여넣기: 스크린샷(image.png)은 시각 이름으로, 여러 장은 순번을 붙인다', () => {
  const out = clipboardFiles({ files: [png(), png()] }, NOW)
  assert.deepEqual(out.map((f) => f.name), ['붙여넣은 이미지 20261220-090507.png', '붙여넣은 이미지 20261220-090507-2.png'])
  assert.equal(out[0].type, 'image/png')
  assert.equal(out[0].size, 4)
})

test('PC 붙여넣기: Finder에서 복사한 파일은 원래 이름을 유지한다', () => {
  const f = png('스크린샷 2026.png')
  assert.equal(clipboardFiles({ files: [f] }, NOW)[0], f)
})

test('PC 붙여넣기: files가 비면 items(kind=file)에서 꺼내고, 글자만 있으면 빈 배열', () => {
  const items = [{ kind: 'string', getAsFile: () => null }, { kind: 'file', getAsFile: () => new File([new Uint8Array(3)], '', { type: 'image/jpeg' }) }]
  assert.deepEqual(clipboardFiles({ files: [], items }, NOW).map((f) => f.name), ['붙여넣은 이미지 20261220-090507.jpg'])
  assert.deepEqual(clipboardFiles({ files: [], items: [{ kind: 'string', getAsFile: () => null }] }, NOW), [])
  assert.deepEqual(clipboardFiles(null), [])
  assert.equal(pastedName({ name: '', type: 'application/octet-stream' }, 0, NOW), '붙여넣은 이미지 20261220-090507.png')
})

// 폰 attach.js를 작은 가짜 DOM에서 돌려 붙여넣기 → 업로드 요청까지 확인한다
function phoneHarness() {
  const listeners: Record<string, ((e: unknown) => void)[]> = {}
  const mk = (): Record<string, any> => {
    const e: Record<string, any> = {
      children: [] as unknown[], hidden: false, attrs: {} as Record<string, string>,
      appendChild(c: unknown) { this.children.push(c); return c },
      insertBefore(c: unknown) { this.children.push(c); return c },
      setAttribute(k: string, v: string) { this.attrs[k] = v },
      addEventListener(t: string, fn: (e: unknown) => void) { (e.own ??= {})[t] = fn },
      querySelector: () => null, contains: () => false, focus() {}, click() {}
    }
    Object.defineProperty(e, 'textContent', { set() { e.children = [] }, get: () => '' })
    return e
  }
  const form = mk()
  form.parentNode = mk()
  const btn = mk()
  const opened: string[] = []
  class XHR {
    upload: Record<string, unknown> = {}
    open(_m: string, url: string) { opened.push(url) }
    setRequestHeader() {}
    send() {}
  }
  const ctx: Record<string, any> = {
    document: { createElement: mk, body: mk(), addEventListener: (t: string, fn: (e: unknown) => void) => (listeners[t] ??= []).push(fn) },
    XMLHttpRequest: XHR, File, Promise, Date, JSON, Math, Array, setTimeout, fetch: () => Promise.resolve()
  }
  ctx.window = ctx
  vm.runInNewContext(ATTACH_JS, ctx)
  ctx.RideAttach.attach({ btn, form, chat: () => 'c1', toast: () => {}, onChange: () => {} })
  const paste = (clipboardData: unknown) => {
    let prevented = false
    form.own.paste({ clipboardData, preventDefault: () => (prevented = true) })
    return prevented
  }
  return { paste, opened }
}

test('폰 붙여넣기: 파일이 있으면 기본 동작을 막고 /api/attach로 올린다', async () => {
  const h = phoneHarness()
  const doc = new File(['hello'], 'notes.txt', { type: 'text/plain' })
  assert.equal(h.paste({ files: [doc], items: [] }), true)
  await new Promise((r) => setTimeout(r, 10))
  assert.equal(h.opened.length, 1)
  assert.match(h.opened[0], /^\/api\/attach\?chat=c1&name=notes\.txt$/)
})

test('폰 붙여넣기: 글자만 있으면 그대로 둔다', () => {
  const h = phoneHarness()
  assert.equal(h.paste({ files: [], items: [{ kind: 'string', getAsFile: () => null }] }), false)
  assert.equal(h.paste(null), false)
  assert.equal(h.opened.length, 0)
})
