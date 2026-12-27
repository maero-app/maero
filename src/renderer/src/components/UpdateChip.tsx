import { Download } from 'lucide-react'
import { tr } from '../lib/i18n'
import { openSettings } from '../lib/settingsNav'
import { useUpdate } from '../lib/update'
import { Button } from '../ui/button'

/** 머리줄의 작은 알림: 사용자가 할 일이 있을 때만(받을 새 버전, 다시 시작) 보이고, 누르면 설정 › 일반의 업데이트로 간다. 여기서 바로 받거나 설치하지 않는다 */
export default function UpdateChip() {
  const s = useUpdate()
  if (!s?.next || s.off || s.phase === 'downloading') return null
  return (
    <Button variant="ghost" size="sm" icon={Download} className="text-accent" onClick={() => openSettings('update')}>
      {s.phase === 'ready' ? tr('updateChipReady') : tr('updateChip', { next: s.next })}
    </Button>
  )
}
