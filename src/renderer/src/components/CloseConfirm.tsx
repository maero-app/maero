import { closingText, type ClosingWork } from '../lib/paneCollapse'
import { tr } from '../lib/i18n'
import { Button } from '../ui/button'
import { Dialog } from '../ui/dialog'

/** 도는 일이 있는 대화나 터미널을 끝내기 전에 한 번 묻는다. work는 물어볼 때의 모습 그대로 두고, 그사이 끝나도 저절로 끝내지 않는다 */
export default function CloseConfirm({ work, action, onConfirm, onCancel }: { work: ClosingWork; action: string; onConfirm(): void; onCancel(): void }) {
  const { title, lines } = closingText(work)
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onCancel()}
      title={title}
      footer={
        <>
          <Button variant="danger" onClick={onConfirm}>{action}</Button>
          <Button data-autofocus onClick={onCancel}>{tr('cancel')}</Button>
        </>
      }
    >
      <ul className="list-disc space-y-1 pl-4 text-base text-fg-muted">
        {lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </Dialog>
  )
}
