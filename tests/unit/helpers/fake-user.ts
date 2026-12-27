// 홈 폴더를 저장소 안의 빈 폴더로 바꾼다. 임시 폴더(/tmp 등)는 늘 묻지 않는 곳이라 "폴더 밖"을 시험할 수 없다. 앱 모듈보다 먼저 import한다
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { after } from 'node:test'

export const HOME = realpathSync(mkdtempSync(join(process.cwd(), 'tests', 'tmp-user-')))
process.env.HOME = HOME
after(() => rmSync(HOME, { recursive: true }))
