// 홈 폴더 자체를 임시 폴더로 바꾼다: 기본 위치(데이터 폴더, 작업 폴더)를 실제 홈을 건드리지 않고 본다 (이 파일을 테스트의 첫 import로 둔다)
import { mkdtempSync, realpathSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

export const FAKE_HOME = realpathSync(mkdtempSync(join(tmpdir(), 'maero-user-')))
process.env.HOME = FAKE_HOME
delete process.env.MAERO_HOME
if (homedir() !== FAKE_HOME) throw new Error('홈 폴더를 바꾸지 못해 시험을 멈춥니다')
