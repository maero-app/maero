import { DICTATION_NAME, type DictationEngine } from '@shared/dictation'
import { tr } from './i18n'

/** 화면에 쓰는 엔진 이름 (설정, 마이크 단추, 상태 막대, 명령 팔레트가 같이 쓴다) */
export const engineName = (e: DictationEngine): string => (e === 'whisper' ? tr('localWhisper') : e === 'apple' ? tr('appleOnDevice') : DICTATION_NAME[e])

/** 한 줄 특징. 숫자의 근거는 받아쓰기 실측(시험 음성)이라 크게 다른 것만 적는다 */
export const ENGINE_ABOUT = { whisper: 'dictAboutWhisper', koasr: 'dictAboutKoasr', tinyasr: 'dictAboutTinyasr', apple: 'dictAboutApple' } as const satisfies Record<DictationEngine, string>
