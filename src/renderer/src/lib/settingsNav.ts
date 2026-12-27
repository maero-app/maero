import type { Provider } from '@shared/provider-switch'
import type { SettingId } from '@shared/settings-map'

/** 설정 화면을 여는 길 하나. App이 받는다. back은 설정을 닫은 뒤 부른다 (열려 있던 창으로 돌아갈 때). agent는 계정 항목에서 바로 펼칠 AI */
type Open = (at?: SettingId, back?: () => void, agent?: Provider) => void
let handler: Open = () => {}
export const onOpenSettings = (f: Open) => void (handler = f)
export const openSettings: Open = (at, back, agent) => handler(at, back, agent)
