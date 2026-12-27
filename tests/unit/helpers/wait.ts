export const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
export async function until(cond: () => boolean, ms = 8000): Promise<void> {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error(`시간 초과: ${cond}`)
    await wait(10)
  }
}
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
