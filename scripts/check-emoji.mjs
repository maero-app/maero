#!/usr/bin/env node
// UI에 이모지와 아이콘 대용 기호 문자를 쓰지 못하게 막는다. 아이콘은 lucide-react SVG만 쓴다.
// 사용: node scripts/check-emoji.mjs [폴더...]  (기본 src/renderer)
// 걸리는 문자: 이모지(Extended_Pictographic), 이모지 변형 선택자, 화살표·기술 기호·도형·딩뱃 블록, 전각 더하기.
// 문장 부호(— … ·)와 한글은 허용한다.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const roots = process.argv.slice(2).length ? process.argv.slice(2) : ['src/renderer']
const BAD = /[\p{Extended_Pictographic}\u{FE0F}\u{2190}-\u{21FF}\u{2300}-\u{23FF}\u{25A0}-\u{25FF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FF0B}]/gu
const EXT = /\.(tsx?|jsx?|css|html)$/

const hits = []
function walk(p) {
  const st = statSync(p)
  if (st.isDirectory()) return readdirSync(p).forEach((f) => walk(join(p, f)))
  if (!EXT.test(p)) return
  readFileSync(p, 'utf8')
    .split('\n')
    .forEach((line, i) => {
      for (const m of line.matchAll(BAD)) {
        const cp = m[0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0')
        hits.push(`${relative(process.cwd(), p)}:${i + 1}: U+${cp} "${m[0]}"  ${line.trim().slice(0, 80)}`)
      }
    })
}
roots.forEach(walk)
if (hits.length) {
  console.error(`[emoji] UI에 이모지나 기호 문자가 ${hits.length}개 있습니다. lucide-react 아이콘으로 바꾸세요:`)
  hits.forEach((h) => console.error('  ' + h))
  process.exit(1)
}
console.log('[emoji] 이모지 없음')
