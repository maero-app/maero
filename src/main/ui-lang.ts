import { app } from 'electron'
import { resolveLang } from '@shared/i18n/core'
import type { Lang } from '@shared/i18n/core'
import { wire } from '@shared/i18n/wire'
import { loadState } from './state'

/** PC 화면 언어. 부를 때마다 설정을 읽으므로 바꾸면 다음 대화상자부터 바로 따른다 */
export const pcLang = (): Lang => resolveLang(loadState().settings.language, app.getPreferredSystemLanguages())
/** 메인이 직접 띄우는 창(대화 상자·창 제목)의 글. 판정이나 기록에는 쓰지 않는다 */
export const mt = (ko: string): string => wire(pcLang(), ko)
