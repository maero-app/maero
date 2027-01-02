import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { statfs } from 'node:fs/promises'
import { cpus, homedir, totalmem } from 'node:os'
import { parseTop, type TopRow } from './parse'
import { OPEN_MS, type ResourceDeps } from './service'

// 자원 측정에 쓰는 맥 명령. 인자는 모두 여기 적힌 상수이고 바깥 입력이 섞이지 않는다. 관리자 권한이 필요한 것은 부르지 않는다.
const ENV = { LC_ALL: 'C', PATH: '/usr/bin:/bin:/usr/sbin:/sbin' }

/** 모르는 이름이 하나 있으면 sysctl은 나머지를 적고도 실패로 끝난다: 적은 것은 쓴다 */
const run = (bin: string, args: string[]): Promise<string> => new Promise((ok) => execFile(bin, args, { env: ENV, timeout: 3000, maxBuffer: 4 << 20 }, (_e, out) => ok(String(out ?? ''))))

/**
 * top의 출력을 한 번 분량씩 넘긴다. 맥이 바쁘면 한 분량이 여러 조각으로 띄엄띄엄 온다: 조용한 시간으로 끝을 짐작하지 않고,
 * 머리줄이 말한 프로세스 수를 채웠거나 다음 분량이 시작됐을 때만 다 온 것으로 본다.
 */
export function topReader(rows: (r: Map<number, TopRow>) => void): (d: string) => void {
  let buf = ''
  let told = false
  const give = (block: string, whole: boolean) => {
    const r = told ? null : parseTop(block)
    if (!r || !(whole || r.size >= Number(block.match(/^Processes: (\d+) total/m)?.[1] ?? Infinity))) return
    told = true
    rows(r)
  }
  return (d) => {
    buf = (buf + d).slice(-(4 << 20))
    for (let at; (at = buf.indexOf('\nProcesses: ', 1)) >= 0; told = false) {
      give(buf.slice(0, at + 1), true)
      buf = buf.slice(at + 1)
    }
    // 줄이 끊긴 채면 마지막 값이 잘렸을 수 있다
    if (buf.endsWith('\n')) give(buf, false)
  }
}

/** top은 켤 때마다 0.3초를 쓴다. 자세한 칸이 열린 동안 하나를 계속 돌리면 한 번에 0.1초다 */
const top: ResourceDeps['top'] = (rows, gone) => {
  const p = spawn('/usr/bin/top', ['-l', '0', '-s', String(OPEN_MS / 1000), '-F', '-R', '-stats', 'pid,mem,command'], { env: ENV, stdio: ['ignore', 'pipe', 'ignore'] })
  p.stdout.setEncoding('utf8')
  p.stdout.on('data', topReader(rows))
  p.on('error', gone)
  p.on('exit', gone)
  return () => p.kill()
}

export const macProbe = (): Omit<ResourceDeps, 'shown' | 'self' | 'chats' | 'chatPids' | 'tags' | 'emit'> => ({
  now: () => Date.now(),
  cpus,
  totalMem: totalmem(),
  vmStat: () => run('/usr/bin/vm_stat', []),
  sysctl: () => run('/usr/sbin/sysctl', ['kern.memorystatus_vm_pressure_level', 'vm.swapusage', 'hw.memsize', 'hw.memsize_usable']),
  ps: () => run('/bin/ps', ['-axo', 'pid=,ppid=,time=,comm=']),
  top,
  disk: async () => {
    const s = await statfs(homedir())
    return { free: s.bavail * s.bsize, total: s.blocks * s.bsize }
  },
  exists: existsSync
})
