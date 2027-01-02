// 연결 정보 보관. 토큰·주소·CA를 한 덩어리로 safeStorage에 맡겨 암호화하고 키체인에 넣는다.
// 주소도 암호문 안에 있어, 파일이나 키체인 값을 바꿔 토큰을 다른 곳으로 보내게 할 수 없다. 목록 파일에는 id와 이름뿐이다.
import { existsSync } from 'node:fs'
import { isUntrusted, readSealed, writeSealed } from '../sealed'
import { canWrite } from '../write-guard'
import { deleteKeychainItem, keychainItem } from '../remote/auth'
import { cleanName } from './clean'
import { cleanUrl } from './link'

export interface MacSecret {
  /** 상대 맥 이름 */
  name: string
  urls: string[]
  token: string
  ca?: string
}

export interface Vault {
  ready(): boolean
  read(id: string): Promise<MacSecret | null>
  write(id: string, s: MacSecret): Promise<void>
  remove(id: string): Promise<void>
}

export interface Box {
  available(): boolean
  encrypt(text: string): Buffer
  decrypt(b: Buffer): string
}

const TOKEN = /^d1\.[0-9a-f]{16}\.[0-9a-f]{64}$/
export const isDeviceToken = (v: unknown): v is string => typeof v === 'string' && TOKEN.test(v)

function parse(id: string, text: string): MacSecret | null {
  const j = JSON.parse(text)
  const urls = Array.isArray(j?.urls) ? j.urls.map(cleanUrl).filter((x: string | null): x is string => !!x) : []
  if (j?.id !== id || !isDeviceToken(j.token) || !urls.length) return null
  return { name: cleanName(j.name), urls, token: j.token, ...(typeof j.ca === 'string' ? { ca: j.ca } : {}) }
}

/** 값이 길 수 있어(CA) 조각으로 나눠 넣는다: `security -i`는 한 줄이 4096자까지다 */
const PART = 3000
const MAX_PARTS = 8

export function keychainVault(box: Box): Vault {
  const account = (id: string, n: number) => `remote-mac-${id}-${n}`
  return {
    ready: () => box.available(),
    async read(id) {
      try {
        let all = ''
        for (let n = 0; n < MAX_PARTS; n++) {
          const v = await keychainItem(account(id, n)).read()
          if (!v) return null
          // 조각마다 맨 앞 한 글자는 "뒤에 더 있음"(1) 표시다
          all += v.slice(1)
          if (v[0] === '0') return parse(id, box.decrypt(Buffer.from(all, 'base64')))
        }
        return null
      } catch {
        return null
      }
    },
    async write(id, s) {
      if (!box.available()) throw new Error('no vault')
      const v = box.encrypt(JSON.stringify({ id, ...s })).toString('base64')
      const parts: string[] = v.match(new RegExp(`.{1,${PART}}`, 'gs')) ?? []
      // 마지막 조각이 너무 짧으면 키체인 도우미가 받지 않는다 (16자부터)
      if (parts.length > 1 && parts[parts.length - 1].length < 20) {
        const joined = parts.splice(-2).join('')
        parts.push(joined.slice(0, 1500), joined.slice(1500))
      }
      if (!parts.length || parts.length > MAX_PARTS) throw new Error('too long')
      for (const [n, p] of parts.entries()) await keychainItem(account(id, n)).write((n < parts.length - 1 ? '1' : '0') + p)
    },
    async remove(id) {
      for (let n = 0; n < MAX_PARTS; n++) if (!(await deleteKeychainItem(account(id, n)))) return
    }
  }
}

export interface MacEntry {
  id: string
  name: string
  /** 이 맥의 AI가 일을 맡겨도 된다고 사용자가 켰다 */
  work?: true
}

/** 연결 목록 파일: id, 이름, 맡겨도 되는지. 앱 밖에서 고치면 되돌리고, 꺼진 사이 바뀌었으면 맡기기를 끈 것으로 본다 (sealed.ts) */
export class MacList {
  constructor(private file: string) {}
  read(): MacEntry[] {
    try {
      if (!existsSync(this.file)) return []
      const j = readSealed(this.file)
      const sure = !isUntrusted(this.file)
      return (Array.isArray(j?.macs) ? j.macs : []).filter((m: MacEntry) => m && /^[0-9a-f]{16}$/.test(m.id)).map((m: MacEntry) => ({ id: m.id, name: cleanName(m.name), ...(sure && m.work === true ? { work: true as const } : {}) }))
    } catch {
      return []
    }
  }
  write(macs: MacEntry[]): void {
    if (!canWrite()) return
    writeSealed(this.file, { macs }, true)
  }
}
