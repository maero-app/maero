#!/usr/bin/env node
// 작업 폴더의 feed 파일에 덧붙은 줄을 그대로 뱉는 가짜 CLI (모델 호출 없음). {"exit":n}이면 끝난다.
const fs = require('node:fs')
process.on('SIGINT', () => process.exit(0))
process.stdin.resume()
let at
// 앞 프로세스가 이미 읽은 줄은 건너뛰되, 띄우는 사이에 쓴 줄은 놓치지 않게 읽은 자리를 파일에 남긴다
try { at = Number(fs.readFileSync('feed.at', 'utf8')) } catch { at = 0 }
setInterval(() => {
  const all = fs.readFileSync('feed')
  const end = all.lastIndexOf(10) + 1
  if (end <= at) return
  const lines = all.subarray(at, end).toString().trim().split('\n')
  at = end
  fs.writeFileSync('feed.at', String(at))
  for (const l of lines) {
    const o = JSON.parse(l)
    if ('exit' in o) process.exit(o.exit)
    process.stdout.write(l + '\n')
  }
}, 10)
