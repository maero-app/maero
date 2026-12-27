import { useState } from 'react'
import { Plus } from 'lucide-react'
import { ipcMessage } from '../../lib/ipcMessage'
import { tr, tw } from '../../lib/i18n'
import { useDrafts } from '../../lib/settingsDrafts'
import { Button } from '../../ui/button'
import { Input } from '../../ui/form'
import type { ProfileProps } from './parts'

/** 새 계정 이름을 받아 추가하고 로그인 창을 연다. 쓰다 만 이름은 분류를 옮겨도 남는다 */
export default function AddProfile({ agent, onChange, onLogin }: Pick<ProfileProps, 'onChange' | 'onLogin'> & { agent: 'claude' | 'codex' | 'gemini' }) {
  const name = useDrafts()(`profiles/${agent}`, '')
  const [err, setErr] = useState('')
  async function add() {
    const n = name.value.trim()
    if (!n) return
    setErr('')
    try {
      onChange(await window.api.profiles.add(agent, n))
      name.clear()
      onLogin(agent, n)
    } catch (e) {
      setErr(tw(ipcMessage(e)))
    }
  }
  return (
    <div className="max-w-md pt-2">
      <div className="flex gap-2">
        <Input aria-label={tr('newProfileName')} placeholder={tr('newProfileNameEG')} value={name.value} onChange={(e) => name.set(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void add()} />
        <Button size="lg" icon={Plus} disabled={!name.value.trim()} onClick={() => void add()}>
          {tr('add')}
        </Button>
      </div>
      {err && <p role="alert" className="pt-1 text-sm text-danger">{err}</p>}
    </div>
  )
}
