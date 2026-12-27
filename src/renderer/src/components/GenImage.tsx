import { useEffect, useState } from 'react'
import { Copy, Download, ImageOff } from 'lucide-react'
import { toast } from '../lib/toast'
import { Button } from '../ui/button'
import { tr } from '../lib/i18n'

/** 에이전트가 만든 이미지. 파일은 main이 허용 폴더 검사 후 data URL로 읽어 준다 */
export default function GenImage({ path, name }: { path: string; name: string }) {
  const [src, setSrc] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let alive = true
    void window.api.chat.imageData(path).then((u) => alive && setSrc(u))
    return () => {
      alive = false
    }
  }, [path])
  if (src === undefined) return <div className="h-16 text-center text-xs text-fg-faint">{tr('loadingImage')}</div>
  if (!src)
    return (
      <div className="flex items-center justify-center gap-1 text-xs text-fg-faint">
        <ImageOff size={16} strokeWidth={1.5} />{tr('cantOpenTheImage', { name })}
      </div>
    )
  return (
    <div className="px-1">
      <img src={src} alt={name} className="max-h-96 max-w-full rounded-md border border-line-subtle object-contain" />
      <div className="mt-1 flex items-center gap-1 text-xs text-fg-faint">
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <Button size="sm" variant="ghost" icon={Copy} onClick={() => void window.api.chat.copyImage(path).then((ok) => (ok ? toast.success(tr('imageCopied')) : toast.error(tr('couldntCopyTheImage'))))}>
          {tr('copy')}
        </Button>
        <Button size="sm" variant="ghost" icon={Download} onClick={() => void window.api.chat.saveFile(path)}>
          {tr('saveAsFile')}
        </Button>
      </div>
    </div>
  )
}
