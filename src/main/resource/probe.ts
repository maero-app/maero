import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { statfs } from 'node:fs/promises'
import { cpus, homedir, totalmem } from 'node:os'
import { parseTop } from './parse'
import { OPEN_MS, type ResourceDeps } from './service'

// 자원 측정에 쓰는 맥 명령. 인자는 모두 여기 적힌 상수이고 바깥 입력이 섞이지 않는다. 관리자 권한이 필요한 것은 부르지 않는다.
const ENV = { LC_ALL: 'C', PATH: '/usr/bin:/bin:/usr/sbin:/sbin' }

/** 모르는 이름이 하나 있으면 sysctl은 나머지를 적고도 실패로 끝난다: 적은 것은 쓴다 */
const run = (bin: string, args: string[]): Promise<string> => new Promise((ok) => execFile(bin, args, { env: ENV, timeout: 3000, maxBuffer: 4 << 20 }, (_e, out) => ok(String(out ?? ''))))

/** top은 켤 때마다 0.3초를 쓴다. 자세한 칸이 열린 동안 하나를 계속 돌리면 한 번에 0.1초다 */
const top: ResourceDeps['top'] = (rows, gone) => {
  const p = spawn('/usr/bin/top', ['-l', '0', '-s', String(OPEN_MS / 1000), '-F', '-R', '-stats', 'pid,mem,command'], { env: ENV, stdio: ['ignore', 'pipe', 'ignore'] })
  let buf = ''
  let quiet: NodeJS.Timeout | null = null
  const flush = () => {
    const r = parseTop(buf)
    buf = ''
    if (r) rows(r)
  }
  p.stdout.setEncoding('utf8')
  p.stdout.on('data', (d: string) => {
    buf = (buf + d).slice(-(4 << 20))
    // 한 번 분량은 한꺼번에 나온다: 잠깐 조용해지면 다 온 것이다
    if (quiet) clearTimeout(quiet)
    quiet = setTimeout(flush, 100)
  })
  const end = () => {
    if (quiet) clearTimeout(quiet)
    gone()
  }
  p.on('error', end)
  p.on('exit', end)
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
