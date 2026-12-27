import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { attachmentNote, saveUploads, sniffImage, validateUploads, attachDir } from '../../src/main/attachments'
import { MAX_ATTACHMENTS, formatSize, safeName } from '../../src/shared/attachments'

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)])
const up = (name: string, buf: Buffer, mime = '') => ({ name, mime, data: buf.toString('base64') })

test('safeName: 경로·제어문자를 없애고 확장자를 지킨다', () => {
  assert.equal(safeName('../../etc/passwd'), 'passwd')
  assert.equal(safeName('a/b\\c<d>.txt'), 'c_d_.txt')
  assert.equal(safeName('.hidden'), 'hidden')
  assert.equal(safeName(''), 'file')
  const long = safeName('x'.repeat(200) + '.csv')
  assert.ok(long.length <= 80 && long.endsWith('.csv'))
})

test('formatSize', () => {
  assert.equal(formatSize(500), '500 B')
  assert.equal(formatSize(2048), '2.0 KB')
  assert.equal(formatSize(5 * 1024 * 1024), '5.0 MB')
})

test('validateUploads: 형식·개수 검사, 없으면 빈 배열', () => {
  assert.deepEqual(validateUploads(undefined), [])
  assert.throws(() => validateUploads('x'))
  assert.throws(() => validateUploads([{ name: 1, data: 'a' }]))
  assert.throws(() => validateUploads(Array.from({ length: MAX_ATTACHMENTS + 1 }, () => up('a.txt', Buffer.from('a')))))
  const [v] = validateUploads([{ ...up('a.png', PNG), thumb: 'javascript:alert(1)' }])
  assert.equal(v.thumb, undefined)
})

test('sniffImage: 머리 바이트로 판별', () => {
  assert.equal(sniffImage(PNG), 'image/png')
  assert.equal(sniffImage(Buffer.from('hello world, not image')), null)
})

test('saveUploads: 대화별 폴더에 0600으로 저장, 이름은 안전하게, 이미지는 내용으로 판별', () => {
  const refs = saveUploads('chat-1', [up('../evil.png', PNG, 'image/png'), up('fake.png', Buffer.from('텍스트인데 png 이름'), 'image/png'), up('data.csv', Buffer.from('a,b\n1,2'))])
  assert.equal(refs.length, 3)
  for (const r of refs) {
    assert.ok(r.path.startsWith(attachDir('chat-1')))
    assert.ok(existsSync(r.path))
    assert.equal(statSync(r.path).mode & 0o777, 0o600)
  }
  assert.equal(refs[0].name, 'evil.png')
  assert.equal(refs[0].kind, 'image')
  assert.equal(refs[1].kind, 'file') // 이름·mime이 이미지여도 내용이 아니면 파일
  assert.equal(refs[2].kind, 'file')
  assert.equal(readFileSync(refs[2].path, 'utf8'), 'a,b\n1,2')
})

test('attachmentNote: 신뢰할 수 없는 데이터 표시와 경로', () => {
  assert.equal(attachmentNote([]), '')
  const n = attachmentNote([{ name: 'a.csv', mime: 'text/csv', size: 7, kind: 'file', path: '/tmp/x/a.csv' }])
  assert.match(n, /신뢰할 수 없는 데이터/)
  assert.match(n, /\/tmp\/x\/a\.csv/)
})
