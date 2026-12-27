import { clsx, type ClassValue } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

// 글자 크기 토큰(text-md 등)을 색 클래스로 오인하지 않도록 알려 준다
const merge = extendTailwindMerge({
  extend: { theme: { text: ['xs', 'sm', 'base', 'md', 'lg', 'xl'] } }
})

/** 조건부 클래스를 합치고 충돌하는 Tailwind 클래스는 뒤의 것을 남긴다 */
export function cn(...inputs: ClassValue[]): string {
  return merge(clsx(inputs))
}

/** 홈 폴더를 ~로 줄인다 */
export function tildify(p: string): string {
  return p.replace(/^\/Users\/[^/]+/, '~')
}
