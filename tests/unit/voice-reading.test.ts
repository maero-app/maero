import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Chunker, type FirstChunk } from '../../src/main/voice/conversation/chunker'
import { digits, loadPronunciations, parsePronunciations, sino, toReading } from '../../src/main/voice/conversation/reading'
import { FRONT_SYSTEM, PRELOAD_PHRASES, SUMMARY_SYSTEM } from '../../src/main/voice/conversation/route'
import { TtsRouter, type PlayerPort, type SynthPort } from '../../src/main/voice/conversation/supertonic'

const tick = () => new Promise((r) => setImmediate(r))
/** [원문, 읽을 글] 표를 한꺼번에 본다 */
function table(rows: [string, string][]): void {
  assert.deepEqual(rows.map(([a]) => toReading(a)), rows.map(([, b]) => b))
}
function chunks(text: string, mode: FirstChunk, step: number): string[] {
  const out: string[] = []
  const c = new Chunker((t) => out.push(t), mode)
  for (let i = 0; i < text.length; i += step) c.push(text.slice(i, i + step))
  c.end()
  return out
}

test('읽기: 자릿수 읽기와 하나씩 읽기', () => {
  assert.deepEqual(['0', '1', '10', '11', '100', '1000', '4130', '10000', '11000', '12,000', '100000000', '110000000', '10010001'].map(sino), ['영', '일', '십', '십일', '백', '천', '사천백삼십', '만', '만 천', '만 이천', '일억', '일억 천만', '천일만 일'])
  assert.equal(digits('010-1234'), '공일공일이삼사')
})

test('읽기: 수량·금액·연도·일반 수·버스는 자릿수로', () => {
  table([
    ['4130이에요', '사천백삼십이에요'],
    ['4103번 버스를 타세요', '사천백삼 번 버스를 타세요'],
    ['버스는 4130번이에요', '버스는 사천백삼십 번이에요'],
    ['버스 번호는 4130이에요', '버스 번호는 사천백삼십이에요'],
    ['M4130번 버스', '엠 사천백삼십 번 버스'],
    ['10-1번 버스', '십 다시 일 번 버스'],
    ['3번 버스가 와요', '삼 번 버스가 와요'],
    ['12,000원이에요', '만 이천 원이에요'],
    ['1,234,567원', '백이십삼만 사천오백육십칠 원'],
    ['3만 5천원과 1억 2천만 원', '삼만 오천 원과 일억 이천만 원'],
    ['₩12,000 또는 $1,200, 5달러', '만 이천 원 또는 천이백 달러, 오 달러'],
    ['2026년에 1만 명', '이천이십육년에 만 명'],
    ['100여 명', '백여 명']
  ])
})

test('읽기: 전화·인증·끝자리·앞이 0·하이픈 번호는 하나씩', () => {
  table([
    ['010-1234-5678로 전화하세요', '공일공 일이삼사 오육칠팔로 전화하세요'],
    ['01012345678이에요', '공일공일이삼사오육칠팔이에요'],
    ['02-123-4567, 1588-1234', '공이 일이삼 사오육칠, 일오팔팔 일이삼사'],
    ['+82 10-1234-5678', '플러스 팔이 일공 일이삼사 오육칠팔'],
    ['인증번호는 4130입니다', '인증번호는 사일삼공입니다'],
    ['카드 끝자리는 4130, 5521이에요', '카드 끝자리는 사일삼공, 오오이일이에요'],
    ['4130으로 끝나는 카드', '사일삼공으로 끝나는 카드'],
    ['계좌번호 123-456-7890', '계좌번호 일이삼 사오육 칠팔구공'],
    ['1234 5678 9012 3456', '일이삼사 오육칠팔 구공일이 삼사오육'],
    ['0042번', '공공사이번'],
    ['오류 코드 404', '오류 코드 사공사']
  ])
  // 단위가 붙으면 문맥 단어가 있어도 수량이다
  table([
    ['코드 120줄을 고쳤어요', '코드 백이십 줄을 고쳤어요'],
    ['비밀번호 8자리', '비밀번호 여덟 자리'],
    ['계좌에서 12000원', '계좌에서 만 이천 원']
  ])
  // 앞 조각의 문맥
  assert.equal(toReading('4130입니다', { before: '인증번호는' }), '사일삼공입니다')
  assert.equal(toReading('4130입니다', { before: '버스 번호는' }), '사천백삼십입니다')
})

test('읽기: 시각·날짜', () => {
  table([
    ['9시 5분', '아홉 시 오 분'],
    ['오전 9시 05분', '오전 아홉 시 오 분'],
    ['14:30에 시작', '십사 시 삼십 분에 시작'],
    ['09:05, 0:30', '아홉 시 오 분, 영 시 삼십 분'],
    ['09:00~18:00', '아홉 시에서 십팔 시'],
    ['12시간, 24시간, 2시간 30분', '열두 시간, 이십사 시간, 두 시간 삼십 분'],
    ['6월 10일과 10월 6일', '유월 십일과 시월 육일'],
    ['2026-12-24', '이천이십육년 십이월 이십사일'],
    ['2026. 6. 3. 회의', '이천이십육년 유월 삼일. 회의'],
    ['12/24(목)', '십이월 이십사일(목)']
  ])
})

test('읽기: 고유어 단위와 횟수·층·호', () => {
  table([
    ['3개, 25개, 103개', '세 개, 스물다섯 개, 백세 개'],
    ['20살 2명', '스무 살 두 명'],
    ['1번째, 2번째', '첫 번째, 두 번째'],
    ['3번 시도했고 하루에 2번', '세 번 시도했고 하루에 두 번'],
    ['2번 출구', '이 번 출구'],
    ['3층 1203호', '삼 층 천이백삼 호'],
    ['B1층', '지하 일 층'],
    ['1개월, 3개국, 3단계', '일 개월, 삼개국, 삼단계'],
    ['30대, 제3장', '삼십대, 제삼장'],
    ['1.5배, 2배', '일 점 오 배, 두 배']
  ])
})

test('읽기: 소수·음수·퍼센트·범위·분수·버전·단위', () => {
  table([
    ['3.14와 0.05', '삼 점 일사와 영 점 영오'],
    ['기온은 -5도, 값은 -3', '기온은 영하 오 도, 값은 마이너스 삼'],
    ['20%에서 1.5%p', '이십 퍼센트에서 일 점 오 퍼센트포인트'],
    ['3~5분, 3-5분', '삼에서 오 분, 삼에서 오 분'],
    ['3~5개, 6~10월', '세 개에서 다섯 개, 유월에서 시월'],
    ['1/2과 3분의 1', '이분의 일과 삼분의 일'],
    ['버전 5.6과 v5.6.1', '버전 오 점 육과 버전 오 점 육 점 일'],
    ['Python 3.12로', '파이썬 삼 점 십이로'],
    ['5km를 16GB로 25℃에서', '오 킬로미터를 십육 기가바이트로 이십오 도에서'],
    ['5km 16GB 3m', '오 킬로미터 십육 기가바이트 삼 미터'],
    ['초당 2.5GB, 2.5GB/s', '초당 이 점 오 기가바이트, 초당 이 점 오 기가바이트'],
    ['D-3, $5.50', '디 마이너스 삼, 오 점 오 달러'],
    ['100km/h로', '시속 백 킬로미터로'],
    ['16:9 비율', '십육 대 구 비율']
  ])
})

test('읽기: 영어 약자와 숫자가 섞인 이름', () => {
  table([
    ['AI와 PC, VPN', '에이아이와 피시, 브이피엔'],
    ['GitHub에서 API를', '깃허브에서 에이피아이를'],
    ['M3, GPT-5, GPT-5.6', '엠쓰리, 지피티 파이브, 지피티 오 점 육'],
    ['iPhone 17과 S26', '아이폰 십칠과 에스 이십육'],
    ['5G와 MP3', '파이브지와 엠피쓰리'],
    ['모르는 이름 foobar는 그대로', '모르는 이름 foobar는 그대로']
  ])
})

test('읽기: 한글 문장·영어 문장·고정 문구는 그대로', () => {
  const same = ['안녕하세요. 오늘은 맑아요!', '이번 일은 삼천 원이에요, 두 번 확인했어요.', '네, 세션에 물어볼게요.', '좋아요~ 그럼 시작할까요?', 'The build finished in 3 minutes.', '', ...PRELOAD_PHRASES]
  for (const s of same) assert.equal(toReading(s), s)
  // 이미 변환한 글을 다시 넣어도 같다
  for (const s of ['4103번 버스 12,000원', '010-1234-5678', 'GPT-5와 5km']) assert.equal(toReading(toReading(s)), toReading(s))
})

test('읽기: 주소는 도메인만, 경로는 마지막 이름만, 커밋 해시는 앞 일곱 자리', () => {
  table([
    ['https://github.com/a/b/pull/42?x=1 을 보세요', '깃허브 점 컴 을 보세요'],
    ['주소는 https://github.com/a/b.', '주소는 깃허브 점 컴.'],
    ['src/main/a2/README.md를 고쳤어요', '리드미 점 엠디를 고쳤어요'],
    ['/Users/test/20261224/github 폴더', '깃허브 폴더'],
    ['TCP/IP와 1/2', '티씨피/아이피와 이분의 일'],
    ['커밋 58be0b9a1c2d3e4f', '커밋 오팔비이공비구']
  ])
})

test('조각 경계: 흘러 들어와 나뉘어도 통째로 변환한 것과 같다', () => {
  const texts = [
    '오늘 타야 할 버스는 4103 번이고 요금은 1,500 원이에요. 정류장은 3 번 출구 앞이에요.',
    '제가 찾은 고객센터 번호는 010 1234 5678 이에요. 한번 걸어 보세요.',
    '문자로 받은 인증번호는 4130입니다. 바로 입력해 주세요.',
    '회의 날짜는 2026. 12. 24. 오후 3시 30분이고 3 ~ 5분 늦어도 괜찮아요.',
    '결제하신 카드가 4130으로 끝나는 카드가 맞는지 확인해 주세요.',
    '지금까지 모두 합쳐서 3번 시도했고 성공률은 66.7 % 정도예요.',
    '새로 나온 노트북은 M5 칩에 메모리 16 GB, 가격은 1,890,000원이에요.'
  ]
  for (const t of texts)
    for (const mode of ['short', 'normal'] as const)
      for (const step of [1, 2, 3, 5]) {
        const cs = chunks(t, mode, step)
        const got = cs.map((c, i) => toReading(c, { before: cs.slice(Math.max(0, i - 2), i).join(' ') })).join(' ')
        assert.equal(got, toReading(t), `${mode}/${step} ${JSON.stringify(cs)}`)
        // 화면·기록에 쓰는 조각은 원문 그대로다
        assert.equal(cs.join(' '), t)
      }
})

test('발음 사전: 한 줄에 하나, 틀린 줄은 그 줄만 무시', () => {
  const d = parsePronunciations('# 설명\n마에로 = 마애로\nAcme = 애크미\nA100=에이백\n빈값 =\n= 없음\n그냥 글\n')
  assert.equal(d.size, 3)
  assert.equal(d.ignored, 3)
  assert.equal(toReading('마에로에서 acme와 A100을 써요', { dict: d }), '마애로에서 애크미와 에이백을 써요')
  assert.equal(toReading('꼬마에로, Acmes, A1000', { dict: d }), '꼬마에로, Acmes, 에이 천')
  const dir = mkdtempSync(join(tmpdir(), 'maero-dict-'))
  try {
    assert.equal(loadPronunciations(join(dir, '없음.txt')).size, 0)
    assert.equal(loadPronunciations(dir).size, 0)
    writeFileSync(join(dir, 'big.txt'), 'a = 나\n'.repeat(20000))
    assert.equal(loadPronunciations(join(dir, 'big.txt')).size, 0)
    writeFileSync(join(dir, 'ok.txt'), '\uFEFF회사 = 훼사\r\n')
    assert.equal(loadPronunciations(join(dir, 'ok.txt')).apply('회사가'), '훼사가')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('TtsRouter: 합성·미리 합성·문구 캐시가 모두 변환된 글을 쓴다', async () => {
  class Synth extends EventEmitter implements SynthPort {
    texts: string[] = []
    synth(text: string) {
      this.texts.push(text)
      return Promise.resolve({ path: `/${text}`, ms: 1 })
    }
    cancel() {}
    stop() {}
  }
  const cmds: string[] = []
  const out: PlayerPort = { skip: (id) => cmds.push(`skip ${id}`), play: (id, p) => cmds.push(`play ${p}`), stopSpeaking() {} }
  const st = new Synth()
  const r = new TtsRouter(out, st, { onSilent() {}, unlink() {}, dict: parsePronunciations('Acme = 애크미') })
  await r.preload(['3개예요.'])
  assert.ok(r.ready('3개예요.'))
  r.prefetch('4103번 버스', true)
  await tick()
  assert.ok(r.ready('4103번 버스'))
  r.speak('1-0', '4103번 버스', true, '네,')
  r.speak('1-1', '3개예요.')
  r.speak('1-2', '4130이에요', false, '인증번호는')
  await tick()
  assert.deepEqual(st.texts, ['세 개예요.', '사천백삼 번 버스', '사일삼공이에요'])
  assert.deepEqual(cmds.splice(0), ['play /사천백삼 번 버스', 'play /세 개예요.', 'play /사일삼공이에요'])
  r.speak('1-3', 'Acme 12,000원')
  await tick()
  assert.deepEqual(cmds, ['play /애크미 만 이천 원'])
})

test('프롬프트: 숫자는 모델이 풀지 않고 아라비아 숫자로 쓰게 한다', () => {
  for (const p of [FRONT_SYSTEM, SUMMARY_SYSTEM]) assert.match(p, /아라비아 숫자로 쓴다/)
})
