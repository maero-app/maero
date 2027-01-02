import { spawn } from 'node:child_process'

/**
 * 비밀값을 맥 클립보드에 넣는다. 클립보드 관리 앱이 기록하지 않게 ConcealedType 표시를 붙이고, 60초 뒤에도 그 값이 그대로면 비운다.
 * shared가 아니면 다른 기기로 넘어가지 않게 한다(prepareForNewContentsWithOptions 1). 값은 표준 입력으로 넘겨 명령줄에 보이지 않게 한다.
 */
const TEXT = "'public.utf8-plain-text'"
const HEAD = "ObjC.import('AppKit');function run(a){const d=$.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;const s=$.NSString.alloc.initWithDataEncoding(d,4);const pb=a[1]?$.NSPasteboard.pasteboardWithName(a[1]):$.NSPasteboard.generalPasteboard;"
const PUT = `${HEAD}if(a[0]==='1')pb.clearContents;else pb.prepareForNewContentsWithOptions(1);const ok=pb.setStringForType(s,${TEXT});pb.setStringForType($(''),'org.nspasteboard.ConcealedType');return ok?'ok':'no'}`
const WIPE = `${HEAD}const c=pb.stringForType(${TEXT});if(c.isNil()||!c.isEqualToString(s))return 'kept';pb.clearContents;return 'ok'}`

const CLEAR_MS = 60_000

function jxa(script: string, args: string[], input: string): Promise<boolean> {
  return new Promise((resolve) => {
    const p = spawn('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script, ...args], { stdio: ['pipe', 'pipe', 'ignore'], timeout: 10_000 })
    let out = ''
    p.stdout.on('data', (d) => (out += d))
    p.on('error', () => resolve(false))
    p.on('close', () => resolve(out.trim() === 'ok'))
    p.stdin.on('error', () => {})
    p.stdin.end(input)
  })
}

export class SecretClipboard {
  private timer: NodeJS.Timeout | null = null
  private last: string | null = null

  /** board: 시험용 클립보드 이름 */
  constructor(private board = '', private clearMs = CLEAR_MS) {}

  copy = async (text: string, o: { shared: boolean }): Promise<boolean> => {
    if (!(await jxa(PUT, [o.shared ? '1' : '0', this.board], text))) return false
    this.last = text
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.wipe(), this.clearMs)
    return true
  }

  /** 사용자가 다른 데서 복사해 온 값을, 아직 그대로면 비운다 */
  forget = (text: string): Promise<boolean> => jxa(WIPE, ['0', this.board], text)

  /** 그 값이 그대로일 때만 비운다 */
  async wipe(): Promise<void> {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const t = this.last
    this.last = null
    if (t !== null) await jxa(WIPE, ['0', this.board], t)
  }
}
