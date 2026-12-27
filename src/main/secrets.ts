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

export function keychainStore(attrs: Attrs = readAttrs): SecretStore {
  const look = (name: string): string | null => {
    if (!NAME.test(name)) return null
    try {
      return attrs(find(name))
    } catch {
      return null
    }
  }
  return {
    allowed: (name) => look(name) !== null,
    note: (name) => parseNote(look(name) ?? ''),
    read(name) {
      return new Promise((resolve, reject) => {
        if (!NAME.test(name)) return reject(new Error('비밀값 이름이 잘못됐습니다'))
        execFile('security', [...find(name), '-w'], { timeout: 10000 }, (err, stdout) => {
          // stderr·err.message에는 값이 없지만, 그래도 원문을 넘기지 않는다
          if (err) return reject(new Error(`키체인에서 ${name} 값을 읽지 못했습니다. ${registerHint(name)}`))
          const v = stdout.replace(/\r?\n$/, '')
          if (!v) return reject(new Error(`키체인의 ${name} 값이 비어 있습니다`))
          resolve(v)
        })
      })
    }
  }
}
