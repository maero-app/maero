import { releaseUrl } from '@shared/update'
import { tr } from '../../lib/i18n'
import { UPDATE_ERROR, useUpdate } from '../../lib/update'
import { Button } from '../../ui/button'
import { Hint, useInlineConfirm } from './parts'

/** 지금 버전과 업데이트 단계. 단계마다 할 수 있는 일은 단추 하나다 */
export default function UpdateStatus() {
  const s = useUpdate()
  const [confirm, ask] = useInlineConfirm()
  if (!s) return null
  const { phase, next = '' } = s
  const restart = async () => {
    const r = await window.api.update.restart(false)
    if (!r.ok && r.working && (await ask(tr('updateWorking', { n: r.working }), tr('updateRestart')))) await window.api.update.restart(true)
  }
  const found = phase === 'available' || phase === 'ready'
  const status =
    phase === 'checking' ? tr('updateChecking')
    : phase === 'latest' ? tr('updateLatest')
    : phase === 'available' ? tr('updateFound', { next })
    : phase === 'downloading' ? tr('updateDownloading', { percent: s.percent ?? 0 })
    : phase === 'ready' ? tr('updateReady', { next })
    : phase === 'installing' ? tr('updateInstalling')
    : null
  return (
    <div className="space-y-2 pb-2">
      <p className="text-base">{tr('updateNow', { version: s.version })}</p>
      <div role="status" className="space-y-1 text-sm text-fg-muted empty:hidden">
        {status && <p>{status}</p>}
        {s.error && <p className="text-danger">{tr(UPDATE_ERROR[s.error])}</p>}
      </div>
      {s.off ? (
        <Hint>{tr(s.off === 'dev' ? 'updateOffDev' : 'updateOffUnsigned')}</Hint>
      ) : (
        <div className="flex items-center gap-3">
          {phase === 'available' ? (
            <Button variant="primary" onClick={() => void window.api.update.download()}>
              {tr('updateDownload')}
            </Button>
          ) : phase === 'ready' ? (
            <Button variant="primary" onClick={() => void restart()}>
              {tr('updateRestart')}
            </Button>
          ) : (
            <Button disabled={phase === 'checking' || phase === 'downloading' || phase === 'installing'} onClick={() => void window.api.update.check()}>
              {tr('updateCheck')}
            </Button>
          )}
          {found && (
            <a className="text-sm text-accent hover:underline" href={releaseUrl(next)} target="_blank" rel="noreferrer">
              {tr('updateNotes')}
            </a>
          )}
        </div>
      )}
      {phase === 'ready' && <Hint>{tr('updateReadyHint')}</Hint>}
      {confirm}
    </div>
  )
}
