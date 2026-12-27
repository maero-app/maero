import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { canWrite } from './write-guard'

/**
 * 승인 관련 JSON 파일을 앱 밖에서 고쳤는지 알아차린다.
 * - 켜져 있는 동안: 메모리에 둔 마지막 값이 기준이다. 디스크가 다르면 무시하고 되돌린다.
 * - 다시 켤 때: 파일 안의 서명(_seal)을 본다. 맞지 않으면 "믿을 수 없음"으로 두고 부르는 쪽이 허용을 무시한다.
 * 서명 키는 Electron safeStorage로 암호화해 둔다. `security` 명령으로 꺼내려 하면 macOS가 사용자에게 묻는다.
 * 한계: 샌드박스를 벗어난 같은 사용자의 프로세스가 이 앱과 같은 Electron을 직접 띄우면 키를 풀 수 있다. 막는 것이 아니라 들키게 하는 장치다.
 * sealInit을 부르지 않으면(시험, safeStorage를 못 쓰는 환경) 서명 없이 평소처럼 읽고 쓴다.
 */
export interface KeyBox {
  available(): boolean
  encrypt(text: string): Buffer
  decrypt(b: Buffer): string
}

interface Known {
  body: string
  seq: number
}

let key: Buffer | null = null
let known = new Map<string, Known>()
let bad = new Set<string>()
let onTamper: (file: string) => void = () => {}
let dir = ''
let watched: string[] = []

const mac = (file: string, seq: number, body: string) => createHmac('sha256', key!).update(`${basename(file)}\0${seq}\0${body}`).digest('hex')

function parse(file: string): { rest: Record<string, unknown>; body: string; seq: number; ok: boolean } | null {
  try {
    const { _seal: s, ...rest } = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown> & { _seal?: { seq: number; mac: string } }
    const body = JSON.stringify(rest)
    const ok = !!key && !!s && Number.isFinite(s.seq) && typeof s.mac === 'string' && s.mac.length === 64 && timingSafeEqual(Buffer.from(s.mac), Buffer.from(mac(file, s.seq, body)))
    return { rest, body, seq: ok ? s!.seq : 0, ok }
  } catch {
    return null
  }
}

function put(file: string, text: string): void {
  const tmp = file + '.tmp'
  writeFileSync(tmp, text, { mode: 0o600 })
  chmodSync(tmp, 0o600)
  renameSync(tmp, file)
}

/** 읽는다. 없거나 깨졌으면 null */
export function readSealed(file: string): Record<string, unknown> | null {
  const d = parse(file)
  if (!key) return d?.rest ?? null
  const k = known.get(file)
  // 서명이 맞고 더 새 것이면 받아들인다 (재시작 때 이전 인스턴스가 마지막으로 저장한 것)
  if (d?.ok && (!k || d.seq >= k.seq)) {
    known.set(file, { body: d.body, seq: d.seq })
    return d.rest
  }
  if (!k) {
    if (d) bad.add(file)
    return d?.rest ?? null
  }
  onTamper(file)
  const rest = JSON.parse(k.body) as Record<string, unknown>
  if (canWrite()) writeSealed(file, rest)
  return rest
}

/** 저장한다. sticky: 믿을 수 없는 상태를 저장만으로 풀지 않는다 (기기 목록처럼 저절로 저장되는 파일) */
export function writeSealed(file: string, data: object, sticky = false): void {
  const body = JSON.stringify(data)
  if (!key || (sticky && bad.has(file))) return put(file, JSON.stringify(data, null, 2))
  const seq = Math.max((known.get(file)?.seq ?? 0) + 1, Date.now())
  put(file, JSON.stringify({ ...data, _seal: { seq, mac: mac(file, seq, body) } }, null, 2))
  const isNew = !known.has(file)
  known.set(file, { body, seq })
  bad.delete(file)
  if (isNew && watched.includes(file)) saveIndex()
}

/** 앱 밖에서 바뀌어 믿을 수 없는 파일인가 */
export const isUntrusted = (file: string): boolean => bad.has(file)
export const untrusted = (): string[] => [...bad]

/**
 * 시작할 때 한 번. 처음이면(키도 목록도 없음) 지금 파일을 믿고 서명한다.
 * 목록(seals.json)은 서명했던 파일이 통째로 사라진 것을 알아차리는 데 쓴다: 폰 잠금 파일을 지우면 잠금이 풀리기 때문이다.
 */
export function sealInit(o: { dir: string; files: string[]; box: KeyBox; onTamper?: (file: string) => void }): void {
  known = new Map()
  bad = new Set()
  key = null
  onTamper = o.onTamper ?? (() => {})
  dir = o.dir
  watched = []
  if (!o.box.available()) return
  const keyFile = join(o.dir, 'seal.key')
  const index = join(o.dir, 'seals.json')
  const first = !existsSync(keyFile) && !existsSync(index)
  try {
    if (existsSync(keyFile)) key = Buffer.from(o.box.decrypt(readFileSync(keyFile)), 'base64')
  } catch {
    key = null
  }
  if (key?.length !== 32) {
    key = randomBytes(32)
    writeFileSync(keyFile, o.box.encrypt(key.toString('base64')), { mode: 0o600 })
  }
  const old = first ? null : readSealed(index)
  const lost = !first && (!old || bad.has(index))
  const list = Array.isArray(old?.files) ? (old.files as string[]) : []
  for (const f of o.files) {
    const d = parse(f)
    if (first) {
      if (d) writeSealed(f, d.rest)
    } else if (d) readSealed(f)
    else if (existsSync(f) || lost || list.includes(basename(f))) bad.add(f)
  }
  bad.delete(index)
  watched = o.files
  saveIndex()
}

/** 믿을 수 없는 상태가 남아 있으면 목록을 그대로 둔다 (다음 시작에도 다시 묻게) */
function saveIndex(): void {
  if (!bad.size) writeSealed(join(dir, 'seals.json'), { files: watched.filter((f) => existsSync(f)).map((f) => basename(f)) })
}

/** 사용자가 데스크톱 창에서 "그대로 사용"을 골랐다: 지금 내용을 믿는다 */
export function trustAll(): void {
  for (const f of [...bad]) {
    bad.delete(f)
    const d = parse(f)
    if (d) writeSealed(f, d.rest)
  }
  saveIndex()
}
