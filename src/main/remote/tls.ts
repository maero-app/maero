import { createHash, createPrivateKey, createPublicKey, X509Certificate } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildCert, newKeyPair, toPem } from './x509'
import type { TokenStore } from './auth'
import { APP_SLUG, CA_NAME, CERT_ORG } from '@shared/identity'

// 자체 HTTPS: 로컬 루트 CA(10년)와 서버 인증서(397일, iOS 상한 안)를 만들고 보관한다.
// CA 개인키는 키체인(가능하면)이나 권한 600 파일에만 두고, 화면·로그·폰으로 보내지 않는다. 폰에는 CA 공개 인증서만 준다

const CA_CN = CA_NAME
const CA_DAYS = 3650
const SERVER_DAYS = 397
const RENEW_BEFORE_DAYS = 30

/** CA 개인키 보관소. 키체인이면 base64(PEM), 파일이면 PEM */
export interface CaKeyStore {
  kind: 'keychain' | 'file'
  read(): Promise<string | null>
  write(pem: string): Promise<void>
}

function writePrivate(path: string, data: string): void {
  writeFileSync(path, data, { mode: 0o600 })
  chmodSync(path, 0o600)
}

export function fileCaKeyStore(dir: string): CaKeyStore {
  const p = join(dir, 'ca-key.pem')
  return {
    kind: 'file',
    read: async () => (existsSync(p) ? readFileSync(p, 'utf8') : null),
    write: async (pem) => writePrivate(p, pem)
  }
}

/** 키체인(계정 remote-ca-key)에 두고, 키체인을 못 쓰면 파일로 */
export function keychainCaKeyStore(item: TokenStore, fallback: CaKeyStore): CaKeyStore {
  let kind: 'keychain' | 'file' = 'keychain'
  return {
    get kind() {
      return kind
    },
    async read() {
      const v = await item.read()
      if (v) return Buffer.from(v, 'base64').toString('utf8')
      const f = await fallback.read()
      if (f) kind = 'file'
      return f
    },
    async write(pem) {
      try {
        await item.write(Buffer.from(pem, 'utf8').toString('base64'))
        kind = 'keychain'
      } catch {
        kind = 'file'
        await fallback.write(pem)
      }
    }
  }
}

export interface TlsMaterial {
  key: string
  /** 서버 인증서 + CA (체인) */
  cert: string
  names: string[]
  notAfter: number
}

export interface CaInfo {
  pem: string
  der: Buffer
  /** SHA-256 지문 (AA:BB:...) — 폰 프로파일 상세의 지문과 비교한다 */
  fingerprint: string
  notAfter: number
}

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x))

export class TlsManager {
  private ca: { pem: string; der: Buffer; spki: Buffer; notAfter: number } | null = null
  private server: TlsMaterial | null = null

  constructor(private dir: string, private keyStore: CaKeyStore = fileCaKeyStore(dir), private now = () => Date.now()) {}

  private ensureDir(): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    chmodSync(this.dir, 0o700)
  }

  /** CA가 없거나 개인키를 잃었으면 새로 만든다. 새로 만들면 폰에 CA를 다시 설치해야 한다 */
  async ensureCa(): Promise<CaInfo> {
    if (!this.ca) {
      this.ensureDir()
      const certPath = join(this.dir, 'ca.pem')
      const keyPem = await this.keyStore.read()
      if (existsSync(certPath) && keyPem) {
        const pem = readFileSync(certPath, 'utf8')
        const x = new X509Certificate(pem)
        if (x.ca && x.verify(createPublicKey(createPrivateKey(keyPem))) && Date.parse(x.validTo) > this.now() + RENEW_BEFORE_DAYS * 86_400_000) this.ca = { pem, der: x.raw, spki: x.publicKey.export({ type: 'spki', format: 'der' }) as Buffer, notAfter: Date.parse(x.validTo) }
      }
      if (!this.ca) {
        const kp = newKeyPair()
        const der = buildCert({ subjectCN: CA_CN, publicKey: kp.publicKey, signKey: kp.privateKey, days: CA_DAYS, ca: true, now: new Date(this.now()) })
        await this.keyStore.write(kp.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string)
        const pem = toPem(der)
        writeFileSync(certPath, pem, { mode: 0o644 })
        this.ca = { pem, der, spki: kp.publicKey.export({ type: 'spki', format: 'der' }) as Buffer, notAfter: Date.parse(new X509Certificate(der).validTo) }
        this.server = null
      }
    }
    return this.caInfo()!
  }

  /** CA 개인키 보관 위치 (키체인을 못 쓰면 권한 600 파일) */
  get keyStoreKind(): 'keychain' | 'file' {
    return this.keyStore.kind
  }

  caInfo(): CaInfo | null {
    if (!this.ca) return null
    const h = createHash('sha256').update(this.ca.der).digest('hex').toUpperCase()
    return { pem: this.ca.pem, der: this.ca.der, fingerprint: h.match(/../g)!.join(':'), notAfter: this.ca.notAfter }
  }

  /** 이름(DNS·IPv4) 목록에 맞는 서버 인증서. 이름이 바뀌었거나 만료 30일 전이면 새로 발급한다 */
  async serverFor(names: string[]): Promise<TlsMaterial> {
    const want = [...new Set(names.map((n) => n.toLowerCase()))].sort()
    await this.ensureCa()
    if (!this.server) this.server = this.loadServer()
    const fresh = this.server && this.server.notAfter > this.now() + RENEW_BEFORE_DAYS * 86_400_000
    if (this.server && fresh && sameSet(this.server.names, want)) return this.server
    const caKey = await this.keyStore.read()
    if (!caKey) throw new Error('CA 키를 읽지 못했습니다')
    const kp = newKeyPair()
    const der = buildCert({
      subjectCN: want.find((n) => !/^\d/.test(n)) ?? want[0] ?? APP_SLUG,
      issuer: { cn: CA_CN, key: createPrivateKey(caKey), spki: this.ca!.spki },
      publicKey: kp.publicKey,
      signKey: createPrivateKey(caKey),
      days: SERVER_DAYS,
      ca: false,
      altNames: want,
      now: new Date(this.now())
    })
    const key = kp.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
    const cert = toPem(der) + this.ca!.pem
    writePrivate(join(this.dir, 'server-key.pem'), key)
    writeFileSync(join(this.dir, 'server.pem'), cert, { mode: 0o644 })
    writeFileSync(join(this.dir, 'server-names.json'), JSON.stringify(want))
    this.server = { key, cert, names: want, notAfter: Date.parse(new X509Certificate(der).validTo) }
    return this.server
  }

  private loadServer(): TlsMaterial | null {
    try {
      const key = readFileSync(join(this.dir, 'server-key.pem'), 'utf8')
      const cert = readFileSync(join(this.dir, 'server.pem'), 'utf8')
      const names = JSON.parse(readFileSync(join(this.dir, 'server-names.json'), 'utf8')) as string[]
      const x = new X509Certificate(cert)
      if (!this.ca || !x.verify(createPublicKey(this.ca.pem))) return null
      return { key, cert, names, notAfter: Date.parse(x.validTo) }
    } catch {
      return null
    }
  }
}

/** UUID 모양 문자열 (같은 CA면 같은 값: 다시 받아도 프로파일이 하나로 유지된다) */
function stableUuid(seed: string): string {
  const h = createHash('sha256').update(seed).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`.toUpperCase()
}

/** iOS 구성 프로파일(.mobileconfig): CA 인증서 하나만 담는다 (서명 안 됨 → 설치 화면에 "확인되지 않음"으로 보인다) */
export function mobileConfig(ca: CaInfo, hostLabel: string): string {
  const fp = ca.fingerprint.replace(/:/g, '')
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const b64 = ca.der.toString('base64').replace(/(.{52})/g, '$1\n\t\t\t')
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>PayloadContent</key>
	<array>
		<dict>
			<key>PayloadCertificateFileName</key>
			<string>${APP_SLUG}-ca.cer</string>
			<key>PayloadContent</key>
			<data>
			${b64}
			</data>
			<key>PayloadDescription</key>
			<string>${CERT_ORG} 로컬 루트 인증서</string>
			<key>PayloadDisplayName</key>
			<string>${esc(CA_CN)}</string>
			<key>PayloadIdentifier</key>
			<string>local.${APP_SLUG}.ca.${fp.slice(0, 16)}.cert</string>
			<key>PayloadType</key>
			<string>com.apple.security.root</string>
			<key>PayloadUUID</key>
			<string>${stableUuid('cert' + fp)}</string>
			<key>PayloadVersion</key>
			<integer>1</integer>
		</dict>
	</array>
	<key>PayloadDescription</key>
	<string>${esc(hostLabel)}의 ${CERT_ORG}에 HTTPS로 접속하기 위한 인증서입니다. 지문: ${ca.fingerprint}</string>
	<key>PayloadDisplayName</key>
	<string>${CERT_ORG} (${esc(hostLabel)})</string>
	<key>PayloadIdentifier</key>
	<string>local.${APP_SLUG}.ca.${fp.slice(0, 16)}</string>
	<key>PayloadRemovalDisallowed</key>
	<false/>
	<key>PayloadType</key>
	<string>Configuration</string>
	<key>PayloadUUID</key>
	<string>${stableUuid('profile' + fp)}</string>
	<key>PayloadVersion</key>
	<integer>1</integer>
</dict>
</plist>
`
}
