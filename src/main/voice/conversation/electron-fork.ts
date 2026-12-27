/** 앱에서 합성 프로세스를 띄운다: Electron utilityProcess. app ready 뒤에만 부른다 */
import { utilityProcess } from 'electron'
import { synthEnv, type SynthFork } from './synth-host'

export const electronFork: SynthFork = (entry, args) => {
  // allowLoadingUnsignedLibraries는 켜지 않는다: 공개판은 우리 서명으로 묶은 라이브러리만 올린다
  const p = utilityProcess.fork(entry, args, { stdio: ['ignore', 'ignore', 'pipe'], env: synthEnv(), serviceName: 'Maero Voice' })
  return {
    get pid() {
      return p.pid
    },
    post: (m) => p.postMessage(m),
    onMessage: (fn) => p.on('message', fn),
    onExit: (fn) => p.on('exit', (code) => fn(code)),
    onError: (fn) => p.on('error', (type) => fn(String(type))),
    onStderr: (fn) => p.stderr?.on('data', (d) => fn(String(d))),
    kill: () => void p.kill()
  }
}
