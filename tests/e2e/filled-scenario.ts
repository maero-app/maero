// browser_fill_secret으로 넣은 값이 이후 결과에 나오지 않는지 두 엔진에서 똑같이 본다 (가짜 값, 로컬 시험 페이지)
import { BASE, PORT, ok, test } from './browser-kit'

type Call = (id: string, m: string, p?: object, limit?: number) => Promise<{ text: string; err: boolean; ms: number }>
/** 가운데·끝 네 자리 중 하나라도 보이면 샌 것이다 */
const leak = (t: string) => /5550|1234|5501/.test(t)

export function filledTests(call: Call, done: (id: string) => void): void {
  const clean = async (id: string, m: string, p: object, why: string) => {
    const r = await call(id, m, p)
    ok(!leak(r.text), `${why}에서 샘: ${r.text.slice(0, 600)}`)
    return r
  }
  test('13 넣은 비밀값: 다시 그리기·모양 바꾸기·확인 화면·알림·주소에서 가린다', async () => {
    await call('s', 'navigate', { url: BASE + '/filled' })
    const f = await clean('s', 'fill_secret', { selector: '[name=number]', name: 'TEST_PHONE' }, '넣은 직후')
    ok(!f.err && /value="\[비밀값\]"/.test(f.text), '넣지 못함: ' + f.text.slice(0, 300))
    await call('s', 'type', { selector: '#memo', text: '일반 글 77' })
    for (const b of ['redraw', 'say', 'ask', 'off', 'confirm']) await clean('s', 'click', { selector: '#' + b }, b)
    const s = await clean('s', 'snapshot', {}, 'snapshot')
    ok(/일반 글 77/.test(s.text) && /입력한 번호: \[비밀값\]/.test(s.text), '일반 글까지 가림: ' + s.text.slice(-500))
    const shot = await call('s', 'screenshot')
    ok(!shot.err && /\[image \d{4,}\]/.test(shot.text), '캡처 실패: ' + shot.text.slice(0, 200))
    await clean('s', 'click', { selector: '#go' }, '주소로 넘기기')
    const l = await clean('s', 'tabs', {}, '탭 목록')
    ok(/phone=\[비밀값\]/.test(l.text), l.text.slice(-300))
    await clean('s', 'navigate', { url: BASE + '/filled' }, '다시 열기')
    await call('s', 'fill_secret', { selector: '[name=number]', name: 'TEST_PHONE' })
    await clean('s', 'click', { selector: '#pop' }, '새 창')
    done('s')
  })
  test('13 넣은 비밀값: iframe 안에서도 가린다', async () => {
    const n = await call('i', 'navigate', { url: `${BASE}/filled?child=${encodeURIComponent(`http://localhost:${PORT}/filled`)}` })
    const ref = /\[(f\d+:e\d+)\] input:text "number"/.exec(n.text)?.[1]
    ok(ref, 'iframe 칸 없음: ' + n.text.slice(0, 500))
    const f = await clean('i', 'fill_secret', { ref, name: 'TEST_PHONE' }, 'iframe')
    ok(!f.err && /value="\[비밀값\]"/.test(f.text), f.text.slice(0, 300))
    const frame = ref.split(':')[0]
    for (const b of ['redraw', 'confirm']) await clean('i', 'click', { selector: '#' + b, frame }, 'iframe ' + b)
    ok(!(await clean('i', 'screenshot', {}, 'iframe 캡처')).err, 'iframe 캡처 실패')
    done('i')
  })
}
