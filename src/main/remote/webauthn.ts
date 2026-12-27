// 폰 잠금(Face ID)의 WebAuthn 검증. node:crypto만 쓴다. 범위를 일부러 좁게 잡았다: ES256(P-256) 공개키 하나, attestation 없음(none), UV 필수.
// 절차는 W3C WebAuthn Level 2의 7.1(등록)·7.2(확인)를 따른다. 얼굴 정보는 폰 밖으로 나오지 않고, 여기로 오는 것은 공개키와 서명뿐이다.
import { createHash, createPublicKey, timingSafeEqual, verify } from 'node:crypto'

/** 저장하는 등록 정보: 공개키(좌표)와 카운터뿐이다 */
export interface LockCredential {
  id: string
  x: string
  y: string
  count: number
  rpId: string
}

export interface Expected {
  challenge: string
  origin: string
  rpId: string
}

export const b64u = (b: Uint8Array): string => Buffer.from(b).toString('base64url')
const sha256 = (b: string | Uint8Array): Buffer => createHash('sha256').update(b).digest()
const same = (a: Buffer, b: Buffer): boolean => a.length === b.length && timingSafeEqual(a, b)

export function unb64u(v: unknown, max = 4096): Buffer {
  if (typeof v !== 'string' || !v || v.length > max || !/^[A-Za-z0-9_-]+$/.test(v)) throw new Error('bad base64url')
  return Buffer.from(v, 'base64url')
}

/** 길이가 정해진 CBOR 항목 하나 (정수·바이트·글·배열·맵·참/거짓/널만). 읽은 값과 다음 위치를 돌려준다 */
export function cbor(b: Buffer, at = 0, depth = 0): { v: unknown; end: number } {
  if (depth > 6 || at >= b.length) throw new Error('bad cbor')
  const major = b[at] >> 5
  const info = b[at] & 31
  let n = info
  let p = at + 1
  if (major === 7) {
    if (info < 20 || info > 22) throw new Error('bad cbor')
    return { v: info === 20 ? false : info === 21 ? true : null, end: p }
  }
  if (info > 26) throw new Error('bad cbor')
  if (info >= 24) {
    const size = 1 << (info - 24)
    if (p + size > b.length) throw new Error('bad cbor')
    n = b.readUIntBE(p, size)
    p += size
  }
  if (major === 0) return { v: n, end: p }
  if (major === 1) return { v: -1 - n, end: p }
  if (major === 2 || major === 3) {
    if (p + n > b.length) throw new Error('bad cbor')
    const s = b.subarray(p, p + n)
    return { v: major === 2 ? s : s.toString('utf8'), end: p + n }
  }
  if ((major !== 4 && major !== 5) || n > 64) throw new Error('bad cbor')
  if (major === 4) {
    const out: unknown[] = []
    for (let i = 0; i < n; i++) {
      const r = cbor(b, p, depth + 1)
      out.push(r.v)
      p = r.end
    }
    return { v: out, end: p }
  }
  const m = new Map<unknown, unknown>()
  for (let i = 0; i < n; i++) {
    const k = cbor(b, p, depth + 1)
    if ((typeof k.v !== 'string' && typeof k.v !== 'number') || m.has(k.v)) throw new Error('bad cbor')
    const v = cbor(b, k.end, depth + 1)
    m.set(k.v, v.v)
    p = v.end
  }
  return { v: m, end: p }
}

function checkClient(raw: Buffer, type: string, e: Expected): void {
  let c: Record<string, unknown>
  try {
    c = JSON.parse(raw.toString('utf8')) as Record<string, unknown>
  } catch {
    throw new Error('bad client data')
  }
  if (!c || c.type !== type) throw new Error('bad type')
  if (typeof c.challenge !== 'string' || !same(Buffer.from(c.challenge), Buffer.from(e.challenge))) throw new Error('bad challenge')
  if (c.origin !== e.origin || c.crossOrigin === true) throw new Error('bad origin')
}

const UP = 1
const UV = 4
const AT = 64
const ED = 128

function checkAuth(a: Buffer, rpId: string): { flags: number; count: number } {
  if (a.length < 37) throw new Error('bad authenticator data')
  if (!same(a.subarray(0, 32), sha256(rpId))) throw new Error('bad rp id')
  const flags = a[32]
  if (!(flags & UP)) throw new Error('no user presence')
  if (!(flags & UV)) throw new Error('no user verification')
  return { flags, count: a.readUInt32BE(33) }
}

/** ES256 공개키 좌표로 키를 만든다. 곡선 위의 점이 아니면 node가 거부한다 */
const keyOf = (x: string, y: string) => createPublicKey({ key: { kty: 'EC', crv: 'P-256', x, y }, format: 'jwk' })

/** 등록 응답을 검사해 저장할 공개키를 돌려준다 */
export function verifyRegistration(r: { id: unknown; client: unknown; attestation: unknown }, e: Expected): LockCredential {
  checkClient(unb64u(r.client), 'webauthn.create', e)
  const raw = unb64u(r.attestation)
  const att = cbor(raw)
  if (att.end !== raw.length || !(att.v instanceof Map)) throw new Error('bad attestation')
  const auth = att.v.get('authData')
  // 만든 기기를 증명받을 필요가 없어 none만 받는다 (다른 형식은 검증하지 않은 채 받아들이지 않는다)
  if (att.v.get('fmt') !== 'none' || !Buffer.isBuffer(auth)) throw new Error('bad attestation')
  const { flags, count } = checkAuth(auth, e.rpId)
  if (!(flags & AT) || auth.length < 55) throw new Error('no credential')
  const len = auth.readUInt16BE(53)
  const id = auth.subarray(55, 55 + len)
  if (!len || len > 1023 || id.length !== len || !same(id, unb64u(r.id))) throw new Error('bad credential id')
  const key = cbor(auth, 55 + len)
  let end = key.end
  if (flags & ED) end = cbor(auth, end).end
  if (end !== auth.length || !(key.v instanceof Map)) throw new Error('bad credential key')
  const [x, y] = [key.v.get(-2), key.v.get(-3)]
  if (key.v.get(1) !== 2 || key.v.get(3) !== -7 || key.v.get(-1) !== 1 || !Buffer.isBuffer(x) || !Buffer.isBuffer(y) || x.length !== 32 || y.length !== 32) throw new Error('unsupported key')
  const out = { id: b64u(id), x: b64u(x), y: b64u(y), count, rpId: e.rpId }
  keyOf(out.x, out.y)
  return out
}

/** 확인 응답을 검사하고 새 카운터 값을 돌려준다. 애플 기기는 카운터가 늘 0이고, 0이 아닌 값이 쓰였으면 반드시 커져야 한다 */
export function verifyAssertion(r: { id: unknown; client: unknown; auth: unknown; sig: unknown }, e: Expected, cred: LockCredential): number {
  if (!same(unb64u(r.id), unb64u(cred.id))) throw new Error('unknown credential')
  if (cred.rpId !== e.rpId) throw new Error('bad rp id')
  const client = unb64u(r.client)
  checkClient(client, 'webauthn.get', e)
  const auth = unb64u(r.auth)
  const { count } = checkAuth(auth, cred.rpId)
  if (!verify('sha256', Buffer.concat([auth, sha256(client)]), { key: keyOf(cred.x, cred.y), dsaEncoding: 'der' }, unb64u(r.sig))) throw new Error('bad signature')
  if ((count || cred.count) && count <= cred.count) throw new Error('bad counter')
  return count
}
