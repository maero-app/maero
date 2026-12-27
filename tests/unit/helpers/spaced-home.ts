// tmp-home.ts와 같지만 실제 데이터 폴더처럼 경로에 빈칸이 있다 (이 파일을 테스트의 첫 import로 둔다)
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const SPACED_HOME = join(mkdtempSync(join(tmpdir(), 'maero-home-')), 'Library', 'Application Support', 'Maero')
mkdirSync(SPACED_HOME, { recursive: true })
process.env.MAERO_HOME = SPACED_HOME
