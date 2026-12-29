import type { MemPressure } from '@shared/resource'

// 맥 자원 측정 명령의 출력 해석 (순수 함수). 모르는 모양이면 0이 아니라 null을 준다.
// 프로세스의 인자와 환경 변수는 읽지 않는다. ps의 comm도 프로세스가 제 이름을 바꾸면 인자가 섞이므로("npm exec ... --token ...")
// 그대로 내보내지 않고, 디스크에 정말 있는 .app의 이름을 알아낼 때만 쓴다. 그 밖의 이름은 커널이 가진 짧은 실행 파일 이름(top의 COMMAND)이다.

export interface CpuTimes {
  busy: number
  total: number
}

/** 코어마다의 누적 시간(os.cpus)을 합친다 */
export function cpuTimes(cpus: { times: { user: number; nice: number; sys: number; idle: number; irq: number } }[]): CpuTimes | null {
  let busy = 0
  let total = 0
  for (const { times: t } of cpus) {
    const b = t.user + t.nice + t.sys + t.irq
    busy += b
    total += b + t.idle
  }
  return total > 0 ? { busy, total } : null
}

const clamp = (n: number) => Math.min(100, Math.max(0, n))

/** 두 시점 사이의 CPU % (전체 코어가 100). 시간이 흐르지 않았거나 거꾸로면 null */
export function cpuPercent(a: CpuTimes | null, b: CpuTimes | null): number | null {
  if (!a || !b || b.total <= a.total || b.busy < a.busy) return null
  return clamp(((b.busy - a.busy) / (b.total - a.total)) * 100)
}

/** vm_stat → 앱 메모리(익명 - 비울 수 있는 것) + 와이어드 + 압축된 것이 차지한 바이트 */
export function parseVmStat(out: string): number | null {
  const size = Number(/page size of (\d+) bytes/.exec(out)?.[1])
  const pages = (name: string): number => Number(new RegExp(`^"?${name}"?:\\s+(\\d+)\\.?\\s*$`, 'm').exec(out)?.[1] ?? NaN)
  const n = pages('Anonymous pages') - pages('Pages purgeable') + pages('Pages wired down') + pages('Pages occupied by compressor')
  return size > 0 && Number.isFinite(n) && n >= 0 ? n * size : null
}

export interface SysInfo {
  pressure: MemPressure | null
  swap: { used: number; total: number } | null
  /** 시스템이 처음부터 떼어 둔 메모리. 활성 상태 보기의 "사용된 메모리"에는 들어 있다 */
  reserved: number
}

const SCALE: Record<string, number> = { B: 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 }
const PRESSURE: Record<string, MemPressure> = { 1: 'normal', 2: 'warn', 4: 'critical' }

/** sysctl kern.memorystatus_vm_pressure_level vm.swapusage hw.memsize hw.memsize_usable */
export function parseSysctl(out: string): SysInfo {
  const val = (name: string) => new RegExp(`^${name.replace(/\./g, '\\.')}: (.*)$`, 'm').exec(out)?.[1].trim() ?? ''
  const sw = /total = ([\d.]+)([BKMGT])\s+used = ([\d.]+)([BKMGT])/.exec(val('vm.swapusage'))
  const gap = Number(val('hw.memsize') || NaN) - Number(val('hw.memsize_usable') || NaN)
  return {
    pressure: PRESSURE[val('kern.memorystatus_vm_pressure_level')] ?? null,
    swap: sw ? { total: Number(sw[1]) * SCALE[sw[2]], used: Number(sw[3]) * SCALE[sw[4]] } : null,
    reserved: gap > 0 ? gap : 0
  }
}

/** 누적 CPU 시간 → 초. "분:초.00", "시:분:초", "일-시:분:초" */
export function parseTime(s: string): number | null {
  const m = /^(?:(\d+)-)?(\d+(?::\d+){1,2}(?:\.\d+)?)$/.exec(s)
  if (!m) return null
  return m[2].split(':').reduce((n, x) => n * 60 + Number(x), 0) + Number(m[1] ?? 0) * 86400
}

export interface PsRow {
  pid: number
  ppid: number
  /** 누적 CPU 초 */
  time: number
  /** 믿을 수 없는 글: appPath에만 넘긴다 */
  comm: string
}

/** ps -axo pid=,ppid=,time=,comm= */
export function parsePs(out: string): PsRow[] | null {
  const rows = out.split('\n').flatMap((l) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(l)
    const time = m && parseTime(m[3])
    return m && time !== null ? [{ pid: Number(m[1]), ppid: Number(m[2]), time: time as number, comm: m[4] }] : []
  })
  return rows.length ? rows : null
}

/** 실행 파일 경로의 가장 바깥 .app 폴더. 정말 있는지는 부르는 쪽이 본다 */
export const appPath = (comm: string): string | null => /^(\/(?:[^/]+\/)*?[^/]+\.app)\/Contents\//.exec(comm)?.[1] ?? null

/** 화면에 낼 이름: 제어 문자를 빼고 짧게 */
export const cleanName = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 40)

export interface TopRow {
  mem: number | null
  /** 커널이 가진 실행 파일 이름 (최대 16자, 인자 없음) */
  name: string
}

/** top 한 번 분량 (-stats pid,mem,command). mem은 활성 상태 보기의 "메모리"와 같은 값이다 */
export function parseTop(block: string): Map<number, TopRow> | null {
  const at = /^PID\s+MEM\s+COMMAND\s*$/m.exec(block)
  if (!at) return null
  const rows = new Map<number, TopRow>()
  for (const l of block.slice(at.index + at[0].length).split('\n')) {
    const m = /^\s*(\d+)[*+-]?\s+(\S+)\s+(.+?)\s*$/.exec(l)
    if (!m) continue
    const v = /^([\d.]+)([BKMGT])[+-]?$/.exec(m[2])
    rows.set(Number(m[1]), { mem: v ? Number(v[1]) * SCALE[v[2]] : null, name: cleanName(m[3]) })
  }
  return rows.size ? rows : null
}

/** 프로세스마다 두 시점 사이의 CPU % (전체 코어가 100). 그사이 생긴 프로세스는 쓴 시간이 모두 이 구간의 것이다 */
export function procCpu(prev: ReadonlyMap<number, number>, rows: PsRow[], seconds: number, cores: number): Map<number, number> {
  const out = new Map<number, number>()
  if (!(seconds > 0) || !(cores > 0)) return out
  for (const r of rows) {
    const was = prev.get(r.pid) ?? 0
    // 번호를 다시 쓴 새 프로세스면 누적 시간이 줄어 있다
    out.set(r.pid, clamp(((r.time >= was ? r.time - was : r.time) / seconds / cores) * 100))
  }
  return out
}
