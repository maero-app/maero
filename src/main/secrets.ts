import { execFile, execFileSync } from 'node:child_process'
import { SECRETS_SERVICE } from '@shared/identity'

/**
 * browser_fill_secret·computer_fill_secret·computer_fill_auth가 쓰는 비밀값 저장소 (macOS 키체인, 서비스 SECRETS_SERVICE, 계정=이름).
 * 사용자가 키체인에 넣어 둔 이름만 쓸 수 있다: 항목이 있으면 등록된 것이다. 에이전트가 이름을 새로 만들 수는 없다.
 * 값은 이 모듈에서 읽어 입력칸에 바로 넣고, 모델·로그·오류 메시지로는 내보내지 않는다.
 */
export interface SecretStore {
  /** 키체인에 등록된 이름이면 true */
  allowed(name: string): boolean
  /** 등록할 때 적은 메모 (결제용 값인지 가리는 데 쓴다) */
  note?(name: string): string
  /** 키체인에서 값을 읽는다. 오류 메시지에 값이 들어가지 않는다 */
  read(name: string): Promise<string>
}

/** 아이폰 앱 알림(애플 푸시)의 인증 키, 키 ID, 팀 ID. 같은 저장소에 두지만 앱만 쓴다 (설정 › 고급에서 넣는다, apns-key.ts) */
export const APNS_SECRETS = { key: 'MAERO_APNS_KEY', keyId: 'MAERO_APNS_KEY_ID', team: 'MAERO_APNS_TEAM_ID' } as const
/** 에이전트가 이름을 불러도 등록되지 않은 것으로 보는 값: 입력칸이나 카드로 나가지 않는다 */
const APP_ONLY = new Set<string>(Object.values(APNS_SECRETS))

const NAME = /^[A-Z0-9_]{1,64}$/
const find = (name: string) => ['find-generic-password', '-s', SECRETS_SERVICE, '-a', name]

/** 등록 방법 안내. 값은 명령에 적지 않고 security가 물어볼 때 넣는다 */
export const registerHint = (name: string): string =>
  `터미널에서 security add-generic-password -U -s ${SECRETS_SERVICE} -a ${NAME.test(name) ? name : 'NAME'} -j "메모" -w 를 실행해 등록하세요 (값은 실행한 뒤 물어봅니다)`

/** 항목의 메모(icmt). security는 ASCII가 아닌 글을 0x… 로 적는다. */
export function parseNote(out: string): string {
  const m = /"icmt"<blob>=(?:0x([0-9A-F]+)|"(.*)")/i.exec(out)
  return m ? (m[1] ? Buffer.from(m[1], 'hex').toString('utf8') : m[2]) : ''
}

/** 항목의 정보만 읽는다 (값을 뜻하는 -w·-g를 쓰지 않는다). 시험은 가짜로 바꿔 넣는다 */
type Attrs = (args: string[]) => string
const readAttrs: Attrs = (args) => execFileSync('security', args, { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'] })

/** 키체인에 항목이 있는지만 본다 (값은 읽지 않는다) */
export function keychainHas(name: string): Promise<boolean> {
  return new Promise((res) => execFile('security', find(name), { timeout: 10_000 }, (err) => res(!err)))
}

/** bin은 시험이 가짜 키체인으로 바꿀 때만 준다 */
export function keychainStore(attrs: Attrs = readAttrs, bin = 'security'): SecretStore {
  const look = (name: string): string | null => {
    if (!NAME.test(name) || APP_ONLY.has(name)) return null
    try {
      return attrs(find(name))
    } catch {
      return null
    }
  }
  return {
    allowed: (name) => look(name) !== null,
    note: (name) => parseNote(look(name) ?? ''),
    async read(name) {
      if (!NAME.test(name)) throw new Error('비밀값 이름이 잘못됐습니다')
      // stderr에는 -g의 값이 섞일 수 있고 오류 글에는 명령이 있다: 어느 쪽도 밖으로 넘기지 않는다
      const fail = () => new Error(`키체인에서 ${name} 값을 읽지 못했습니다. ${registerHint(name)}`)
      const run = (flag: '-w' | '-g') =>
        new Promise<{ out: string; err: string }>((res, rej) => execFile(bin, [...find(name), flag], { timeout: 10_000 }, (e, out, err) => (e ? rej(fail()) : res({ out, err }))))
      const v = (await run('-w')).out.replace(/\r?\n$/, '')
      if (!v) throw new Error(`키체인의 ${name} 값이 비어 있습니다`)
      // security -w는 한글이나 줄바꿈이 든 값을 16진수로 바꿔 준다. 진짜 16진수 값(API 키 등)과 가르려고 -g의 표시(0x)를 본다
      if (!/^(?:[0-9a-f]{2})+$/.test(v)) return v
      if (!/^password: 0x/m.test((await run('-g')).err)) return v
      const raw = Buffer.from(v, 'hex')
      const s = raw.toString('utf8')
      // 글자가 아닌 값은 16진수 글을 대신 넣지 않고 실패로 알린다
      if (!Buffer.from(s, 'utf8').equals(raw)) throw fail()
      return s
    }
  }
}
