// 앱에 함께 묶이는 npm 패키지의 저작권 표시와 라이선스 글을 한 파일로 모은다. 사용: node scripts/collect-licenses.mjs <저장할 파일> [arch]
// 화면 쪽 패키지는 묶이면서 LICENSE 파일이 빠지므로 설치 파일에 따로 넣는다 (package-mac.mjs). 목록은 package-lock.json의 실행용 패키지다.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const [out, arch = process.arch] = process.argv.slice(2)
if (!out) throw new Error('저장할 파일을 적어 주세요')
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')).packages
// tailwindcss는 개발용이지만 그 기본 스타일이 화면 CSS에 들어간다. 타입 정의는 앱에 없다
const paths = Object.keys(lock).filter((p) => p && (p === 'node_modules/tailwindcss' || (!lock[p].dev && !p.includes('/@types/'))))
const MIT = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`

const parts = []
const bare = []
for (const p of paths.sort()) {
  const dir = join(root, p)
  if (!existsSync(join(dir, 'package.json'))) {
    // 다른 운영 체제용처럼 설치되지 않은 선택 패키지는 앱에도 없다
    if (lock[p].optional && !p.endsWith(`darwin-${arch}`)) continue
    throw new Error(`설치되지 않은 패키지: ${p}`)
  }
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  const texts = readdirSync(dir).filter((n) => /^(licen[cs]e|copying|notice)([.-].*)?$/i.test(n) && !/\.(js|ts|json)$/i.test(n)).sort()
  let text = texts.map((n) => readFileSync(join(dir, n), 'utf8').trim()).join('\n\n')
  if (!text) {
    const by = typeof pkg.author === 'string' ? pkg.author : pkg.author?.name
    const who = `Copyright (c) ${(by ?? `the ${pkg.name} authors`).replace(/\s*[<(].*$/, '')}`
    if (pkg.license === 'MIT') text = `${who}\n\n${MIT}`
    else if (pkg.license === 'Apache-2.0') text = `${who}\n\nLicensed under the Apache License, Version 2.0. The full text is in LICENSE-APACHE-2.0.txt.`
    else throw new Error(`라이선스 글을 찾지 못했습니다: ${p} (${pkg.license})`)
    bare.push(pkg.name)
  }
  parts.push(`${pkg.name} ${pkg.version} (${typeof pkg.license === 'string' ? pkg.license : 'see below'})\n\n${text}`)
}
writeFileSync(out, `Licenses of the npm packages included in Maero.\n\n${parts.map((t) => `${'='.repeat(78)}\n${t}\n`).join('\n')}`)
console.log(`라이선스 글 ${parts.length}개. 패키지에 LICENSE 파일이 없어 package.json으로 적은 것: ${bare.join(', ') || '없음'}`)
