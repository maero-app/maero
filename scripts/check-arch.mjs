// .dependency-cruiser.cjs의 아키텍처 규칙(계층, 순환 금지)을 검사한다. 위반이 있으면 exit 1.
import { spawnSync } from 'node:child_process'

const r = spawnSync('node_modules/.bin/depcruise', ['src', '--config', '.dependency-cruiser.cjs', '--output-type', 'err'], { stdio: 'inherit' })
process.exit(r.status ?? 1)
