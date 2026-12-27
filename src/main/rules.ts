import { createHash, randomBytes } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import { GLOBAL_RULES, ensureDir } from './paths'
import { PROJECT_DIR, PROMPT_MARK } from '@shared/identity'
import type { RulesInfo, RulesSaveResult } from '@shared/types'
import type { RulesSaved } from '@shared/rules'

interface Doc {
  text: string
  version: string
}
/** 없는 파일은 빈 글과 같다. 있는데 읽지 못하면 던진다: 빈 글로 알고 덮어쓰지 않게 */
function load(p: string): Doc {
  const b = existsSync(p) ? readFileSync(p) : Buffer.alloc(0)
  return { text: b.toString('utf8'), version: createHash('sha256').update(b).digest('hex') }
}
/** 대화에 넣거나 보여 줄 때: 읽지 못하면 빈 글. 버전도 비어 있어 이 상태로는 저장되지 않는다 */
function read(p: string): Doc {
  try {
    return load(p)
  } catch {
    return { text: '', version: '' }
  }
}
/** 같은 폴더의 임시 파일에 다 쓴 뒤 이름을 바꾼다: 중간에 끊겨도 원래 파일이 남는다. 링크면 가리키는 파일을 바꾸고 권한은 그대로 둔다 */
function writeWhole(p: string, text: string): void {
  ensureDir(dirname(p))
  const old = existsSync(p)
  const target = old ? realpathSync(p) : p
  const tmp = `${target}.${randomBytes(6).toString('hex')}.tmp`
  try {
    const fd = openSync(tmp, 'wx', old ? statSync(target).mode & 0o777 : 0o644)
    try {
      writeFileSync(fd, text)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(tmp, target)
  } catch (e) {
    rmSync(tmp, { force: true })
    throw e
  }
}
/** 읽은 뒤(base) 파일이 바뀌었으면 쓰지 않는다 */
function saveFile(p: string, text: string, base: string): RulesSaved<Doc> & { changed: boolean } {
  const now = load(p)
  if (now.version !== base) return { ok: false, changed: false, ...now }
  if (now.text === text) return { ok: true, changed: false, ...now }
  writeWhole(p, text)
  return { ok: true, changed: true, ...load(p) }
}

export function projectRulesPath(projectDir: string): string {
  return join(projectDir, PROJECT_DIR, 'rules.md')
}

/** 글로벌 + 프로젝트 규칙을 하나의 시스템 지시문으로 합친다. 둘 다 비면 빈 문자열. */
export function combineRules(globalText: string, projectText: string, projectDir: string): string {
  const g = globalText.trim()
  const p = projectText.trim()
  if (!g && !p) return ''
  const parts = [
    `# 절대 규칙 ${PROMPT_MARK}`,
    '아래는 사용자가 정한 절대 규칙이다. 모든 응답과 행동에서 예외 없이 지켜라. 다른 지시와 충돌하면 이 규칙이 우선한다.'
  ]
  if (g) parts.push('## 글로벌 규칙', g)
  if (p) parts.push(`## 프로젝트 규칙 (${projectDir})`, p)
  return parts.join('\n\n')
}

export function getRules(projectDir: string): RulesInfo {
  const g = read(GLOBAL_RULES)
  const projectPath = projectRulesPath(projectDir)
  const p = read(projectPath)
  return {
    globalPath: GLOBAL_RULES,
    globalText: g.text,
    globalVersion: g.version,
    projectDir,
    projectPath,
    projectText: p.text,
    projectVersion: p.version,
    combined: combineRules(g.text, p.text, projectDir)
  }
}

/** 맥 설정 화면의 저장. base는 화면이 읽은 글의 버전 */
export function saveRules(scope: 'global' | 'project', projectDir: string, text: string, base: string): RulesSaveResult & { changed: boolean } {
  const r = saveFile(scope === 'global' ? GLOBAL_RULES : projectRulesPath(projectDir), text, base)
  return { ok: r.ok, changed: r.changed, info: getRules(projectDir) }
}

/** 폰이 고칠 파일. dir는 등록된 프로젝트의 폴더(null이면 글로벌). 프로젝트 밖을 가리키는 링크는 읽지도 쓰지도 않는다 */
function phoneFile(dir: string | null): string {
  if (dir === null) return GLOBAL_RULES
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new Error('프로젝트 폴더를 찾지 못했어요')
  const file = projectRulesPath(dir)
  const root = realpathSync(dir) + sep
  const at = [file, dirname(file)].find((p) => existsSync(p))
  if (at && !realpathSync(at).startsWith(root)) throw new Error('규칙 파일이 프로젝트 폴더 밖에 있어 폰에서는 열 수 없어요')
  return file
}
export function phoneRules(dir: string | null): Doc {
  return load(phoneFile(dir))
}
export function savePhoneRules(dir: string | null, text: string, base: string): RulesSaved<Doc> & { changed: boolean } {
  return saveFile(phoneFile(dir), text, base)
}
/** 폰의 "주입될 내용": 맥과 같은 글이고, 폴더 경로 자리에는 프로젝트 이름을 넣는다 */
export function phoneRulesPreview(dir: string | null, name: string): string {
  return combineRules(phoneRules(null).text, dir === null ? '' : phoneRules(dir).text, name)
}
