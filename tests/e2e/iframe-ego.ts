import { EgoBrowser } from '../../src/main/ego-browser'
import { runScenario } from './iframe-scenario'

const ego = new EgoBrowser()
const ok = await runScenario(ego, process.env.E2E_URL!, (s) => console.log(s))
const tab = await ego.tab({ id: 'e2e-iframe', title: 'iframe e2e' })
console.log(`OOPIF 대상 수: ${(await tab.frames!.list()).length}`)
await ego.dispose()
process.exit(ok ? 0 : 1)
