// browser_request_pin: 두 엔진에서 똑같이 본다. "사용자"는 IDE가 보낸 숫자판 그림에서 회색 밝기로 숫자를 찾아 누른다 (가짜 숫자판, 로컬 시험 페이지)
import { BASE, ok, sleep, test, type Kit } from './browser-kit'
import { decodePng } from '../../src/main/browser-pin'
import { PinHub } from '../../src/main/pin-input'
import type { PinFrame, PinInfo, PinOpened } from '../../src/shared/types'

/** 그림에서 그 숫자 칸의 색을 찾아 가운데 비율을 돌려준다 */
export function find(f: PinFrame, k: string): { x: number; y: number } {
  const p = decodePng(Buffer.from(f.image.split(',')[1], 'base64'))
  ok(p, '그림을 풀지 못함')
  // 색 프로파일 때문에 값은 조금 달라도 밝기 순서는 그대로다: 넓이가 2%를 넘는 회색을 어두운 것부터 0..9, 지움으로 본다
  const area = new Map<number, number>()
  for (let i = 0; i < p.data.length; i += p.n) if (p.data[i] === p.data[i + 1] && p.data[i] === p.data[i + 2]) area.set(p.data[i], (area.get(p.data[i]) ?? 0) + 1)
  const cells = [...area].filter(([g, n]) => g < 240 && n > p.w * p.h * 0.02).map(([g]) => g).sort((a, b) => a - b)
  ok(cells.length === 11, `그림에 칸이 ${cells.length}개`)
  const want = cells[k === 'del' ? 10 : Number(k)]
  let n = 0
  let sx = 0
  let sy = 0
  for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) if (p.data[(y * p.w + x) * p.n] === want) n++, (sx += x), (sy += y)
  return { x: sx / n / p.w, y: sy / n / p.h }
}

export function pinTests(k: Kit, page: (id: string, expr: string) => Promise<unknown>, done: (id: string) => void): void {
  const { ag, call } = k
  const events: unknown[][] = []
  let asked: ((i: PinInfo) => void) | null = null
  const hub = new PinHub({ emit: (ch, a) => (events.push([ch, ...a]), ch === 'pin:request' && asked?.(a[0] as PinInfo)) })
  ag.pin = hub
  const begin = async (id: string, args: object): Promise<{ o: PinOpened; end: Promise<{ text: string; err: boolean }> }> => {
    const got = new Promise<PinInfo>((r) => (asked = r))
    const end = call(id, 'request_pin', { purpose: '시험용 비밀번호', ...args }, 35000)
    const info = await Promise.race([got, end.then((r) => Promise.reject(new Error('카드가 뜨지 않음: ' + r.text.slice(0, 300))))])
    return { o: hub.open('mac', info.id), end }
  }
  const tap = async (o: PinOpened, f: PinFrame, d: string) => {
    const at = find(f, d)
    const r = await hub.press('mac', o.info.id, o.token, f.seq, at.x, at.y)
    ok(r.state !== 'ended' && r.frame ? r.state === 'pressed' : true, '누르지 못함: ' + r.state)
    return r
  }
  const type = async (o: PinOpened, code: string[]) => {
    let f = o.frame!
    const shots = [f.image]
    for (const d of code) {
      const r = await tap(o, f, d)
      if (!r.frame) return { last: r, shots }
      ok(r.frame.seq === f.seq + 1, '새 그림이 아님')
      f = r.frame
      shots.push(f.image)
    }
    return { last: null, shots }
  }
  const CODE = ['8', '0', 'del', '3', '9', '1', '7', '2']
  const FINAL = '839172'
  const clean = (t: string) => ok(!t.includes(FINAL) && !/83917|39172/.test(t), '숫자가 샘: ' + t.slice(0, 300))

  test('15 숫자판: 누를 때마다 다시 찍고 섞인 자리를 맞게 누른다', async () => {
    await call('n', 'navigate', { url: BASE + '/pin?hidden=1' })
    const { o, end } = await begin('n', { selector: '#pad', digits: 6 })
    ok(o.info.mode === 'pad' && o.info.origin === BASE, JSON.stringify(o.info))
    const busy = await call('n', 'snapshot')
    ok(busy.err && /직접 누르는 중/.test(busy.text), '누르는 동안 읽힘: ' + busy.text.slice(0, 200))
    const t = await type(o, CODE)
    ok(new Set(t.shots).size === t.shots.length, '그림이 바뀌지 않음')
    ok((await page('n', 'window.__got')) === FINAL, '다른 숫자가 눌림')
    await hub.done('mac', o.info.id, o.token)
    const r = await end
    ok(!r.err && /^입력 끝남/.test(r.text) && r.text.split('\n').length === 1, r.text)
    // 페이지가 다른 칸에 넣은 값도 칸 단위로 가린다
    for (const m of ['snapshot', 'find']) {
      const s = await call('n', m, m === 'find' ? { text: '값칸' } : {})
      clean(s.text)
    }
    ok(/\[비밀값\]/.test((await call('n', 'snapshot')).text), '칸을 가리지 않음: ' + (await call('n', 'snapshot')).text.slice(0, 600))
    clean(JSON.stringify(events))
    done('n')
  })
  test('15 숫자판: iframe 안, 스크롤된 화면, 늦게 섞이는 판', async () => {
    await call('v', 'navigate', { url: BASE + '/pinframe?slow=120' })
    const s = await call('v', 'snapshot')
    const frame = /\b(f\d+)\b/.exec(s.text)?.[1] ?? 'f1'
    const { o, end } = await begin('v', { selector: '#pad', frame })
    ok(/localhost/.test(o.info.frameOrigin ?? ''), JSON.stringify(o.info))
    // 늦게 섞이면 옛 그림을 누른 것은 누르지 않고 돌려준다: 다시 누른다
    let f = o.frame!
    let n = 0
    for (const d of ['4', '2', '6']) {
      for (;;) {
        ok(++n < 12, '계속 바뀜')
        const at = find(f, d)
        const r = await hub.press('mac', o.info.id, o.token, f.seq, at.x, at.y)
        ok(r.frame, '멈춤: ' + r.state)
        f = r.frame
        if (r.state === 'pressed') break
      }
    }
    const dots = await page('v', `document.querySelector('iframe').getBoundingClientRect().top < innerHeight`)
    ok(dots, 'iframe이 화면 밖')
    await hub.done('mac', o.info.id, o.token)
    ok(!(await end).err, '실패로 끝남')
    ok(/●{3}(?!●)/.test((await call('v', 'snapshot')).text), '세 번 눌리지 않음')
    done('v')
  })
  test('15 숫자판: 마지막 자리에서 넘어가면 끝, 다른 출처면 중단', async () => {
    for (const [auto, re, err] of [['1', /^입력 끝남.*넘어갔/, false], ['out', /^실패: 도중에 다른 사이트/, true]] as const) {
      await call('w', 'navigate', { url: `${BASE}/pin?auto=${auto}` })
      const { o, end } = await begin('w', { selector: '#pad', digits: 6 })
      await type(o, ['1', '2', '3', '4', '5', '6'])
      const r = await end
      ok(re.test(r.text) && r.err === err, `${auto}: ${r.text}`)
      await hub.press('mac', o.info.id, o.token, 9, 0.5, 0.5).then(() => ok(false, '끝난 요청을 받음'), (e) => ok(e.code === 'gone', String(e)))
    }
    done('w')
  })
  // 가려진 탭은 타이머가 1초에 한 번으로 늦춰져 그사이에 맞게 눌릴 수도 있다. 잇달아 바뀔 때의 실패는 단위 시험(pin-page.test.ts)이 본다
  test('15 숫자판: 저절로 섞이는 판은 그림이 달라졌으면 누르지 않는다', async () => {
    await call('x', 'navigate', { url: BASE + '/pin?spin=1' })
    const { o, end } = await begin('x', { selector: '#pad' })
    let f: PinFrame | null = o.frame
    let hit = 0
    let changed = 0
    for (let i = 0; f && i < 5; i++) {
      const at = find(f, '5')
      if (!i) await sleep(1100) // 가려진 탭의 타이머는 1초에 한 번이다: 본 뒤에 적어도 한 번은 섞이게
      const r = await hub.press('mac', o.info.id, o.token, f.seq, at.x, at.y)
      if (r.state === 'pressed') hit++
      else changed++
      f = r.frame
    }
    if (f) hub.cancel('mac', o.info.id, o.token)
    ok((await end).err, '성공으로 끝남')
    ok(changed > 0, '바뀐 것을 알아채지 못함')
    ok(String(await page('x', 'window.__got')).length <= hit, '알린 것보다 많이 눌림')
    done('x')
  })
  test('15 숫자판: 다시 찍은 뒤 누르기 직전에 섞이면 누름이 페이지에 닿지 않는다', async () => {
    await call('j', 'navigate', { url: BASE + '/pin?jump=1' })
    const { o, end } = await begin('j', { selector: '#pad' })
    let f: PinFrame | null = o.frame
    for (let i = 0; f && i < 4; i++) {
      const at = find(f, '5')
      const r = await hub.press('mac', o.info.id, o.token, f.seq, at.x, at.y)
      ok(r.state === (i < 3 ? 'changed' : 'ended'), `${i}: ${r.state}`)
      f = r.frame
    }
    ok(/계속 바뀌어/.test((await end).text), '다른 까닭으로 끝남')
    ok((await page('j', 'window.__got')) === '', '바뀐 배열이 눌림')
    done('j')
  })
  test('15 숫자판: 마우스를 올린 칸의 모양이 바뀌는 판도 눌린다', async () => {
    await call('h', 'navigate', { url: BASE + '/pin?hover=1' })
    const { o, end } = await begin('h', { selector: '#pad' })
    await type(o, ['3', '1', '4', '1', '5'])
    ok((await page('h', 'window.__got')) === '31415', '다른 숫자')
    hub.cancel('mac', o.info.id, o.token)
    await end
    done('h')
  })
  test('15 일반 칸: IDE가 넣고 값은 칸 단위로 가린다 (한 칸, 네 칸)', async () => {
    await call('y', 'navigate', { url: BASE + '/pinbox' })
    const a = await begin('y', { selector: '#one', digits: 6 })
    ok(a.o.info.mode === 'input' && !a.o.frame, '방식이 다름')
    ok((await hub.digits('mac', a.o.info.id, a.o.token, FINAL)).ok, '넣지 못함: ' + (await a.end).text + JSON.stringify(await page('y', '[one.value.length, document.activeElement.id]')))
    clean((await a.end).text)
    ok((await page('y', 'one.value')) === FINAL, '값이 다름')
    const s = await call('y', 'snapshot')
    ok(/LEN-6/.test(s.text), s.text.slice(0, 300))
    clean(s.text)
    ok(!(await call('y', 'screenshot')).err, '캡처 실패')
    const b = await begin('y', { selector: '#four input', digits: 4 })
    await hub.digits('mac', b.o.info.id, b.o.token, '5926')
    ok(!(await b.end).err, '네 칸 실패')
    ok((await page('y', `[...four.children].map(e=>e.value).join('')`)) === '5926', '네 칸 값')
    ok(!/value="[5926]"/.test((await call('y', 'snapshot')).text), '네 칸이 보임')
    done('y')
  })
  test('15 숫자판: 페이지 확대와 취소', async () => {
    await call('z', 'navigate', { url: BASE + '/pin' })
    await page('z', `document.documentElement.style.zoom='1.3'`)
    const { o, end } = await begin('z', { selector: '#pad' })
    await type(o, ['5', '0', '8'])
    ok((await page('z', 'window.__got')) === '508', '확대에서 다른 숫자')
    hub.cancel('mac', o.info.id, o.token)
    const r = await end
    ok(r.err && /^취소/.test(r.text), r.text)
    await sleep(50)
    done('z')
  })
}
