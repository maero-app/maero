import { execFileSync } from 'node:child_process'
import { hostname } from 'node:os'
import { cleanName } from './clean'

let cached = ''
/** 시스템 설정에 적힌 이 맥의 이름 (예: 거실 맥미니). 상대 맥의 목록에 보인다 */
export function macName(): string {
  if (cached) return cached
  try {
    cached = cleanName(execFileSync('/usr/sbin/scutil', ['--get', 'ComputerName'], { timeout: 3000, encoding: 'utf8' }), 40)
  } catch {
    /* 아래 이름을 쓴다 */
  }
  return (cached ||= cleanName(hostname().replace(/\.local$/i, ''), 40) || 'Mac')
}
