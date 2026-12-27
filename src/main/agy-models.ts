import { execFile } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DATA_DIR } from './paths'
import { AGY_STATIC_MODELS, configureModels, parseAgyModels, type GeminiBackendKind, type ModelOption } from '@shared/models'

/** `agy models` 결과 캐시. 하루 지나면 다시 읽는다 */
export const AGY_MODELS_CACHE = join(DATA_DIR, 'models', 'agy.json')
const MAX_AGE = 24 * 60 * 60 * 1000

interface Cache {
  fetchedAt: number
  models: ModelOption[]
}

/** 캐시 파일에서 목록을 읽는다. 없거나 형식이 틀리면 null, stale=하루 지남 */
export function readAgyCache(file = AGY_MODELS_CACHE, now = Date.now()): { models: ModelOption[]; stale: boolean } | null {
  try {
    const j = JSON.parse(readFileSync(file, 'utf8')) as Partial<Cache>
    if (typeof j.fetchedAt !== 'number' || !Array.isArray(j.models)) return null
    const models = j.models.filter((o): o is ModelOption => !!o && typeof o.value === 'string' && typeof o.label === 'string' && /^[a-z0-9][a-z0-9._-]*$/.test(o.value))
    if (!models.length) return null
    return { models, stale: now - j.fetchedAt > MAX_AGE }
  } catch {
    return null
  }
}

export function writeAgyCache(models: ModelOption[], file = AGY_MODELS_CACHE, now = Date.now()): void {
  try {
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, JSON.stringify({ fetchedAt: now, models } satisfies Cache, null, 2))
  } catch {
    /* 캐시를 못 써도 이번 실행 목록은 그대로 쓴다 */
  }
}

/** `agy models`를 실행해 목록을 읽는다 (로그인 필요, 작업 폴더와 무관하게 임시 폴더에서). 실패하거나 빈 목록이면 null */
export function fetchAgyModels(bin: string, timeout = 20000): Promise<ModelOption[] | null> {
  return new Promise((resolve) => {
    execFile(bin, ['models'], { timeout, cwd: tmpdir() }, (err, stdout) => {
      if (err) return resolve(null)
      const list = parseAgyModels(String(stdout))
      resolve(list.length ? list : null)
    })
  })
}

/**
 * 모델 목록을 정한다. 우선 캐시(없으면 정적 기본값)로 바로 설정하고, agy 백엔드인데 캐시가 없거나 하루 지났으면
 * 뒤에서 `agy models`를 읽어 캐시를 갱신한 뒤 onChange로 알린다. 실패하면 기존 목록(캐시나 정적 기본값)을 유지한다.
 */
export async function loadAgentModels(backend: GeminiBackendKind, bin: string, onChange?: () => void, file = AGY_MODELS_CACHE): Promise<void> {
  const cached = readAgyCache(file)
  configureModels(backend, cached?.models ?? AGY_STATIC_MODELS)
  if (backend !== 'agy' || (cached && !cached.stale)) return
  const fresh = await fetchAgyModels(bin)
  if (!fresh) return
  writeAgyCache(fresh, file)
  configureModels(backend, fresh)
  onChange?.()
}
