// paths.ts가 읽기 전에 데이터 폴더를 임시 폴더로 돌린다 (이 파일을 테스트의 첫 import로 둔다)
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const TMP_HOME = mkdtempSync(join(tmpdir(), 'maero-home-'))
process.env.MAERO_HOME = TMP_HOME
