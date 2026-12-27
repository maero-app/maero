// 설치 파일의 식별자. 값은 src/shared/identity.ts 한 곳에서 정한다.
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

const src = readFileSync(join(__dirname, '../src/shared/identity.ts'), 'utf8')
const read = (key) => {
  const v = new RegExp(`^export const ${key} = '([^']+)'$`, 'm').exec(src)?.[1]
  if (!v) throw new Error(`src/shared/identity.ts에서 ${key}를 찾지 못했습니다`)
  return v
}
module.exports = { appId: read('BUNDLE_ID'), name: read('APP_SLUG'), productName: 'Maero', repo: read('REPO') }
