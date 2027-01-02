import { join } from 'node:path'
import { app } from 'electron'

/**
 * 앱과 함께 배포하는 네이티브 도우미의 위치.
 * - 개발: <앱 폴더>/native/… (scripts/build-dictation.mjs가 만든 자리)
 * - 설치 파일로 포장한 앱: <앱>.app/Contents/Resources/helpers/… (asar 안의 파일은 실행할 수 없어 밖에 둔다. electron-builder.config.cjs)
 */
const at = (packed: string[], dev: string[]): string => (app.isPackaged ? join(process.resourcesPath, 'helpers', ...packed) : join(app.getAppPath(), 'native', ...dev))

export const dictationBin = (): string => at(['Dictation.app', 'Contents', 'MacOS', 'dictation'], ['dictation', 'build', 'Dictation.app', 'Contents', 'MacOS', 'dictation'])

/** 받아쓰기 엔진 도우미 (scripts/build-dictation-engines.mjs). 시험할 때는 MAERO_DICTATION_ENGINES로 폴더를 바꿀 수 있다 */
export const engineBin = (name: 'koasr' | 'tinyasr'): string => (process.env.MAERO_DICTATION_ENGINES ? join(process.env.MAERO_DICTATION_ENGINES, name) : at([name], ['dictation-engines', 'build', name]))

/** 음성 대화 헬퍼(rvaudio·appleasr)가 있는 폴더 */
export const voiceDir = (): string => at(['Voice.app', 'Contents', 'MacOS'], ['voice', 'build', 'Voice.app', 'Contents', 'MacOS'])

/** 말소리 감지 모델. sherpa가 파일로 직접 열므로 asar 밖에 둔다 */
export const vadModel = (): string => at(['silero_vad.onnx'], ['voice', 'silero_vad.onnx'])

/** 음성 모델 사용 조건 전문 */
export const modelLicense = (file: string): string => (app.isPackaged ? join(process.resourcesPath, 'licenses', file) : join(app.getAppPath(), 'licenses', file))

/** 포장한 앱의 .app 폴더 */
export const appBundle = (): string => join(process.execPath, '../../..')
