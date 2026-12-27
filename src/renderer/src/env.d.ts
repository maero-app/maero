import type { IdeApi } from '@shared/types'
declare global {
  interface Window {
    api: IdeApi
  }
  /** vite가 채우는 값 중 쓰는 것만 선언 */
  interface ImportMeta {
    readonly env?: { readonly DEV?: boolean }
  }
}
export {}
