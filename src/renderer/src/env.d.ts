import type { AppApi } from '@shared/mac-remote'
declare global {
  interface Window {
    api: AppApi
  }
  /** vite가 채우는 값 중 쓰는 것만 선언 */
  interface ImportMeta {
    readonly env?: { readonly DEV?: boolean }
  }
}
export {}
