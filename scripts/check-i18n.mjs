// 영어 설정에서 화면에 남는 한글을 화면별로 센다.
//   node scripts/check-i18n.mjs            화면별 표
//   node scripts/check-i18n.mjs --list     남은 글을 파일:줄로
//   node scripts/check-i18n.mjs --strict   남은 글이 있으면 실패. 제외 목록에 적힌 글이 소스에서 없어져도 실패
//   node scripts/check-i18n.mjs --accept   지금 모르는 메인 글을 전부 "화면에 안 나감"으로 등록하고, 소스에서 없어진 글은 뺀다 (하나씩 확인한 뒤에만)
//   node scripts/check-i18n.mjs --unused   소스 어디에서도 쓰지 않는 사전 열쇠 (wire는 같은 모양의 글이 없는 것: 이어 붙인 글일 수 있으니 확인한다)
// 렌더러는 tr/tw를 거치지 않은 한글, 폰은 영어로 풀어 낸 자산의 한글, 메인은 wire 사전이 모르는 글을 센다.
// 메인 글 중 에이전트·기록·저장용이라 화면에 안 나가는 것은 scripts/i18n-exclude.json에 이유별로 적는다.
// 그 파일에서만 뺄 글은 같은 파일의 "파일별"에 이유와 함께 적는다. "네", "구독"처럼 짧은 글이 다른 화면에서까지 빠지지 않게 한다. texts가 "*"면 그 파일 전체다.
import { globSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { rolldown } from 'rolldown'
import { scanCode, scanFile, lineAt } from './i18n-scan.mjs'

const root = resolve(import.meta.dirname, '..')
const EXCLUDE = join(root, 'scripts/i18n-exclude.json')
const args = new Set(process.argv.slice(2))
let seq = 0

async function load(entry) {
  const b = await rolldown({ input: join(root, entry), platform: 'node', resolve: { alias: { '@shared': join(root, 'src/shared') } }, external: ['electron'], logLevel: 'silent' })
  const { output } = await b.generate({ format: 'esm', codeSplitting: false })
  const f = join(root, `scripts/.tmp-i18n-${process.pid}-${seq++}.mjs`)
  writeFileSync(f, output[0].code)
  try {
    return await import(pathToFileURL(f).href)
  } finally {
    rmSync(f)
  }
}
const { wireKnows } = await load('src/shared/i18n/wire.ts')
const { compilePhone } = await load('src/main/remote/phone-i18n.ts')
const { phoneKo } = await load('src/shared/i18n/phone.ko.ts')
const { uiKo } = await load('src/shared/i18n/ui.ko.ts')
const { wireKo } = await load('src/shared/i18n/wire.ko.ts')

const shape = (ko) => ko.replace(/\{\w+\}/g, '{}')
const exclude = JSON.parse(readFileSync(EXCLUDE, 'utf8'))
const { 파일별: byFile, ...common } = exclude
const excluded = new Map(Object.entries(common).flatMap(([why, l]) => l.map((t) => [t, why])))
const inFile = (file, t) => byFile.some((x) => x.file === file && (x.texts === '*' || x.texts.includes(shape(t))))
/** 판정에 쓰거나 언어 이름처럼 일부러 남긴 글 */
const keep = (t) => excluded.has(shape(t))
const knows = (ko) => ['1', '가나', 'a.ts'].some((v) => wireKnows(ko.replace(/\{\w+\}/g, v)))

/** 파일 → 화면 이름. 위에서부터 먼저 맞는 것 */
const SCREENS = [
  ['음성 (voice/)', /src\/main\/voice\//],
  ['PC 승인·보안', /renderer.*(PermissionPrompts|approval)/i],
  ['PC 원격 접속', /renderer.*Remote/],
  ['PC 설정', /renderer.*(settings|Profiles|Rules|DefaultPrompt|Language|Snippets|Usage)/],
  ['PC 새로 만들기·프로젝트', /renderer.*(Project|ChatList|SessionHistory|Rename|History)/],
  ['PC 브라우저', /renderer.*Browser/],
  ['PC 메인 화면', /src\/renderer\//],
  ['폰 승인·잠금·비밀값', /remote\/(push|lock|secret|permsum)-client/],
  ['폰 받아쓰기', /remote\/voice-client/],
  ['폰 파일', /remote\/(artifact|attach|viewer)-client/],
  ['폰 나머지', /remote\/(.*-client|mobile-ui|ca-page)\.ts/],
  ['메인: 승인·보안 글', /src\/main\/(.*approval|permission|perm-|computer-|secret|sensitive|trash|.*guard|sealed|auth-)/],
  ['메인: 폰 서버·알림', /src\/main\/remote\//],
  ['공용 글', /src\/(shared|mcp)\//],
  ['메인: 대화 상자·오류·상태', /src\/main\//]
]
const screenOf = (f) => SCREENS.find(([, re]) => re.test(f))[0]
const rows = new Map(SCREENS.map(([n]) => [n, { done: 0, left: [] }]))
const put = (file, line, ko, ok) => {
  const r = rows.get(screenOf(file))
  if (ok) r.done++
  else r.left.push({ file, line, ko })
}

const unknown = []
const seen = new Set()
const seenIn = new Map()
let sources = ''
for (const file of globSync('src/**/*.{ts,tsx}', { cwd: root }).sort()) {
  if (/i18n\/|phone-i18n|ca-page|\.d\.ts$/.test(file)) continue
  const phone = /src\/main\/remote\/(.*-client|mobile-ui)\.ts$/.test(file)
  const pc = file.startsWith('src/renderer/')
  const { src, units } = scanFile(join(root, file))
  const line = lineAt(src)
  sources += src
  for (const u of units) seen.add(shape(u.ko))
  seenIn.set(file, new Set(units.map((u) => shape(u.ko))))
  if (pc) for (const m of src.matchAll(/\btr\('(\w+)'/g)) if (Object.hasOwn(uiKo, m[1])) put(file, line(m.index), '', true)
  if (phone) {
    for (const m of src.matchAll(/\bT\('(ui\.)?(\w+)'|\{\{(\w+)\}\}/g)) if (Object.hasOwn(m[1] ? uiKo : phoneKo, m[2] ?? m[3])) put(file, line(m.index), '', true)
  }
  for (const u of units) {
    if (u.ctx.compare || keep(u.ko) || inFile(file, u.ko)) continue
    if (pc) {
      put(file, u.line, u.ko, /\b(tw|mt|localize\w+)\([^()]*$/.test(src.slice(0, u.start)) && knows(u.ko))
      continue
    }
    if (phone && (u.client || u.kind === 'html')) {
      put(file, u.line, u.ko, false)
      continue
    }
    const ok = knows(u.ko)
    if (!ok) unknown.push({ file, ko: u.ko })
    put(file, u.line, u.ko, ok)
  }
}

if (args.has('--accept')) {
  const old = exclude['에이전트·기록·저장용'] ?? []
  const live = old.filter((t) => seen.has(t))
  exclude['에이전트·기록·저장용'] = [...new Set([...live, ...unknown.map((u) => shape(u.ko))])].sort()
  writeFileSync(EXCLUDE, JSON.stringify(exclude, null, 1) + '\n')
  console.log(`등록 ${unknown.length}개, 뺌 ${old.length - live.length}개`)
}

if (args.has('--unused')) {
  const words = new Set(sources.match(/\w+/g))
  for (const [name, d] of [['ui', uiKo], ['phone', phoneKo]]) for (const k of Object.keys(d)) if (!words.has(k)) console.log(`${name}\t${k}\t${d[k].slice(0, 70)}`)
  for (const [k, ko] of Object.entries(wireKo)) if (!seen.has(shape(ko))) console.log(`wire\t${k}\t${ko.slice(0, 70)}`)
  process.exit()
}

// 폰 문구를 영어로 풀 수 있는지도 본다 (열쇠·자리표시자가 틀리면 여기서 멈춘다)
for (const file of globSync('src/main/remote/{*-client,mobile-ui}.ts', { cwd: root })) {
  const src = readFileSync(join(root, file), 'utf8')
  for (const m of src.matchAll(/String\.raw`([\s\S]*?)`/g)) compilePhone(m[1].replace(/\$\{[^}]*\}/g, '0'), 'en')
}

let done = 0
let left = 0
console.log('화면\t번역됨\t남음\t완료율')
for (const [name, r] of rows) {
  const all = r.done + r.left.length
  if (!all) continue
  done += r.done
  left += r.left.length
  console.log(`${name}\t${r.done}\t${r.left.length}\t${Math.floor((r.done / all) * 1000) / 10}%`)
}
console.log(`합계\t${done}\t${left}\t${Math.floor((done / (done + left)) * 1000) / 10}%`)
if (args.has('--list')) for (const [name, r] of rows) if (r.left.length) console.log(`\n## ${name}\n` + r.left.map((x) => `${relative(root, join(root, x.file))}:${x.line}  ${JSON.stringify(x.ko).slice(0, 160)}`).join('\n'))
const stale = byFile.flatMap((x) => (x.texts === '*' ? (seenIn.has(x.file) ? [] : [x.file]) : x.texts.filter((t) => !seenIn.get(x.file)?.has(t)).map((t) => `${x.file}: ${t}`)))
if (stale.length) console.log('\n## 소스에 없는 파일별 제외\n' + stale.join('\n'))
if (args.has('--strict') && (left || stale.length)) process.exitCode = 1
