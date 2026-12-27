import { tr } from './i18n'
// 붙여넣기(clipboardData)에서 첨부할 파일을 꺼낸다. 스크린샷 복사, Finder에서 복사한 파일 모두 files/items로 들어온다.

interface ClipboardLike {
  files?: ArrayLike<File> | null
  items?: ArrayLike<{ kind: string; getAsFile(): File | null }> | null
}

const pad = (n: number) => String(n).padStart(2, '0')

/** 스크린샷 붙여넣기는 이름이 비었거나 image.png로 온다. 여러 장이 겹치지 않게 시각과 순번을 붙인다 */
export function pastedName(f: { name: string; type: string }, i: number, now = new Date()): string {
  if (f.name && !/^image\.\w+$/i.test(f.name)) return f.name
  const ext = /^image\/(png|jpeg|gif|webp)$/.exec(f.type)?.[1]?.replace('jpeg', 'jpg') ?? (/\.(\w+)$/.exec(f.name)?.[1] || 'png')
  const t = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  return tr('pastedImage2', { v: t, v2: i ? `-${i + 1}` : '', ext })
}

/** clipboardData의 파일 목록. files가 비어 있으면 items(kind=file)에서 꺼낸다. 글자만 있으면 빈 배열 */
export function clipboardFiles(dt: ClipboardLike | null | undefined, now = new Date()): File[] {
  if (!dt) return []
  let files = Array.from(dt.files ?? [])
  if (!files.length) files = Array.from(dt.items ?? []).flatMap((it) => (it.kind === 'file' ? [it.getAsFile()].filter((f): f is File => !!f) : []))
  return files.map((f, i) => {
    const name = pastedName(f, i, now)
    return name === f.name ? f : new File([f], name, { type: f.type, lastModified: f.lastModified })
  })
}
