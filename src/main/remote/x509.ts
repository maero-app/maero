import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import type { KeyObject } from 'node:crypto'
import { isIPv4 } from 'node:net'
import { CERT_ORG } from '@shared/identity'

// 외부 도구 없이 X.509 인증서를 만든다 (ECDSA P-256 + SHA-256). 필요한 DER 인코딩만 직접 구현한다

function len(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n])
  const b: number[] = []
  for (let v = n; v > 0; v >>= 8) b.unshift(v & 0xff)
  return Buffer.from([0x80 | b.length, ...b])
}
const tlv = (tag: number, ...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts)
  return Buffer.concat([Buffer.from([tag]), len(body.length), body])
}
const seq = (...p: Buffer[]) => tlv(0x30, ...p)
const set = (...p: Buffer[]) => tlv(0x31, ...p)
const ctx = (n: number, ...p: Buffer[]) => tlv(0xa0 + n, ...p)
const octets = (b: Buffer) => tlv(0x04, b)
const bits = (b: Buffer) => tlv(0x03, Buffer.from([0]), b)
const bool = (v: boolean) => tlv(0x01, Buffer.from([v ? 0xff : 0]))
const utf8 = (s: string) => tlv(0x0c, Buffer.from(s, 'utf8'))

function int(b: Buffer): Buffer {
  let i = 0
  while (i < b.length - 1 && b[i] === 0) i++
  const v = b.subarray(i)
  return tlv(0x02, v[0] & 0x80 ? Buffer.concat([Buffer.from([0]), v]) : v)
}

function oid(s: string): Buffer {
  const n = s.split('.').map(Number)
  const out = [40 * n[0] + n[1]]
  for (const v of n.slice(2)) {
    const b: number[] = [v & 0x7f]
    for (let x = v >>> 7; x > 0; x >>>= 7) b.unshift((x & 0x7f) | 0x80)
    out.push(...b)
  }
  return tlv(0x06, Buffer.from(out))
}

function time(d: Date): Buffer {
  const p = (v: number) => String(v).padStart(2, '0')
  const y = d.getUTCFullYear()
  const rest = `${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`
  return y < 2050 ? tlv(0x17, Buffer.from(`${String(y).slice(2)}${rest}`)) : tlv(0x18, Buffer.from(`${y}${rest}`))
}

const OID = {
  cn: '2.5.4.3',
  o: '2.5.4.10',
  ecdsaSha256: '1.2.840.10045.4.3.2',
  basicConstraints: '2.5.29.19',
  keyUsage: '2.5.29.15',
  extKeyUsage: '2.5.29.37',
  serverAuth: '1.3.6.1.5.5.7.3.1',
  san: '2.5.29.17',
  ski: '2.5.29.14',
  aki: '2.5.29.35'
}

const name = (cn: string, o: string) => seq(set(seq(oid(OID.o), utf8(o))), set(seq(oid(OID.cn), utf8(cn))))
const ext = (id: string, critical: boolean, value: Buffer) => seq(oid(id), ...(critical ? [bool(true)] : []), octets(value))

/** 키 사용 비트: digitalSignature(0)=0x80, keyCertSign(5)=0x04, cRLSign(6)=0x02 */
function keyUsage(mask: number): Buffer {
  let unused = 0
  while (unused < 7 && !(mask & (1 << unused))) unused++
  return tlv(0x03, Buffer.from([unused, mask]))
}

const keyId = (spki: Buffer) => createHash('sha1').update(spki).digest()

export interface CertSpec {
  subjectCN: string
  /** 발급자. 없으면 자기 서명 (CA) */
  issuer?: { cn: string; key: KeyObject; spki: Buffer }
  publicKey: KeyObject
  signKey: KeyObject
  days: number
  ca: boolean
  /** 서버 인증서의 이름 (DNS 이름 또는 IPv4) */
  altNames?: string[]
  now?: Date
}

const ORG = CERT_ORG

/** DER 인증서 하나를 만든다 */
export function buildCert(s: CertSpec): Buffer {
  const spki = s.publicKey.export({ type: 'spki', format: 'der' }) as Buffer
  const now = s.now ?? new Date()
  const from = new Date(now.getTime() - 60 * 60 * 1000) // 시계 차이를 위해 한 시간 앞당긴다
  const to = new Date(now.getTime() + s.days * 86_400_000)
  const serial = randomBytes(16)
  serial[0] &= 0x7f
  const exts: Buffer[] = [ext(OID.basicConstraints, true, seq(...(s.ca ? [bool(true)] : []))), ext(OID.ski, false, octets(keyId(spki)))]
  if (s.ca) exts.push(ext(OID.keyUsage, true, keyUsage(0x04 | 0x02 | 0x80)))
  else {
    exts.push(ext(OID.keyUsage, true, keyUsage(0x80)))
    exts.push(ext(OID.extKeyUsage, false, seq(oid(OID.serverAuth))))
    const alts = (s.altNames ?? []).map((n) => (isIPv4(n) ? tlv(0x87, Buffer.from(n.split('.').map(Number))) : tlv(0x82, Buffer.from(n, 'ascii'))))
    if (alts.length) exts.push(ext(OID.san, false, seq(...alts)))
  }
  if (s.issuer) exts.push(ext(OID.aki, false, seq(tlv(0x80, keyId(s.issuer.spki)))))
  const alg = seq(oid(OID.ecdsaSha256))
  const tbs = seq(
    ctx(0, int(Buffer.from([2]))), // v3
    int(serial),
    alg,
    name(s.issuer?.cn ?? s.subjectCN, ORG),
    seq(time(from), time(to)),
    name(s.subjectCN, ORG),
    spki,
    ctx(3, seq(...exts))
  )
  const sig = sign('sha256', tbs, { key: s.signKey, dsaEncoding: 'der' })
  return seq(tbs, alg, bits(sig))
}

export const toPem = (der: Buffer): string => `-----BEGIN CERTIFICATE-----\n${der.toString('base64').replace(/(.{64})/g, '$1\n').replace(/\n$/, '')}\n-----END CERTIFICATE-----\n`

export const newKeyPair = () => generateKeyPairSync('ec', { namedCurve: 'P-256' })
