// 브라우저 엔진 e2e용 로컬 사이트 (127.0.0.1에만 바인딩)
import http from 'node:http'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const filled = readFileSync(resolve(import.meta.dirname, '../agent-site/filled-secret.html'), 'utf8')

const pin = readFileSync(resolve(import.meta.dirname, '../agent-site/pin-pad.html'), 'utf8')

const pages = (q, port) => ({
  '/page': `<title>쪽 ${q.get('i') ?? ''}</title><h1>WHO-${q.get('i')}</h1><button id=btn onclick="this.nextElementSibling.textContent='HIT-${q.get('i')}'">누르기</button><span></span><input id=t aria-label=이름칸><div style="height:3000px"></div>`,
  '/popup': `<title>부모</title><h1>PARENT</h1><p id=m></p><script>addEventListener('message',e=>m.textContent='MSG-'+e.data)</script>
    <a id=blank href="/kid?k=blank" target=_blank rel=opener>새 탭</a> <button id=self onclick="window.open('/kid?close=1&k=self')">로그인 창</button>
    <form method=post action=/echo target=_blank rel=opener><input type=hidden name=v value=POSTED><button id=post>보기</button></form>
    <button id=js onclick="window.open('javascript:alert(1)')">js</button><button id=data onclick="window.open('data:text/html,x')">data</button><button id=file onclick="window.open('file:///etc/hosts')">file</button>`,
  '/kid': `<title>자식</title><h1>KID-${q.get('k')}</h1><p id=o></p><script>o.textContent=opener?'OPENER-YES':'OPENER-NO';opener&&opener.postMessage('${q.get('k')}','*');${q.get('close') ? 'setTimeout(()=>close(),500)' : ''}</script>
    <button id=risky onclick="o.textContent='RISKY-DONE'">결제하기</button><input type=password id=pw aria-label=암호><button id=bad onclick="location='mailto:a@b.c'">b</button>`,
  '/dialog': `<title>대화</title><button id=al onclick="alert('안녕');o.textContent='AFTER-ALERT'">알림</button><button id=go onclick="o.textContent='C-'+confirm('계속할까요?')">진행</button>
    <button id=del onclick="o.textContent='D-'+confirm('파일을 삭제할까요?')">계속</button><button id=late onclick="setTimeout(()=>{o.textContent='L-'+confirm('늦은 창')},1500)">나중에</button><span id=o></span>`,
  '/draft': `<title>초안</title><h1>DRAFT</h1><button id=b onclick="dirty=1">쓰기</button><script>dirty=0;addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='x'}})</script>`,
  '/hang': `<title>멈춤</title><button id=b onclick="setTimeout(()=>{for(;;);},100)">멈추기</button>`,
  '/files': `<title>파일</title><a id=dl href="/dl?n=${encodeURIComponent('../../evil.command')}">받기</a> <a id=dlnew href="/dl?n=new.txt" target=_blank>새 탭으로 받기</a>
    <div><button id=pick>파일 선택</button><input type=file id=up style="display:none" onchange="Promise.all([...this.files].map(async f=>f.name+':'+await f.text())).then(t=>o.textContent='UP-'+t)"></div><span id=o></span>`,
  '/upframe': `<title>프레임</title><iframe src="http://localhost:${port}/files" width=500 height=200></iframe>`,
  '/env': `<title>환경</title><p id=o></p><script>(async()=>{const s=[];for(const n of ['geolocation','notifications','camera','microphone','clipboard-read']){try{s.push(n+'='+(await navigator.permissions.query({name:n})).state)}catch(e){s.push(n+'=x')}}o.textContent='UA['+navigator.userAgent+'] '+s.join(' ')+' webdriver='+navigator.webdriver})()</script>`,
  '/filled': filled,
  '/pin': pin,
  '/pinframe': `<title>결제창</title><h1>바깥</h1><div style="height:700px"></div><iframe id=pf src="http://localhost:${port}/pin?${q}" width=420 height=560></iframe><div style="height:900px"></div>`,
  '/pinbox': `<title>칸</title><input id=one maxlength=6 inputmode=numeric aria-label=비번><span id=n></span><div id=four><input maxlength=1><input maxlength=1><input maxlength=1><input maxlength=1></div><script>
    one.oninput=()=>{n.textContent='LEN-'+one.value.length};const f=[...four.children];f.forEach((e,i)=>e.oninput=()=>f[i+1]&&f[i+1].focus())</script>`,
  '/text': `<title>찾기</title><p>사과 바나나 사과</p><p>사과</p>`
})

export function serveEngineSite() {
  return new Promise((r) => {
    const s = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://x')
      if (u.pathname === '/echo') {
        let b = ''
        req.on('data', (d) => (b += d)).on('end', () => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<title>폼</title><h1>ECHO-${req.method}-${b}</h1>`))
        return
      }
      if (u.pathname === '/dl') return res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${u.searchParams.get('n')}"` }).end('echo hi')
      const p = pages(u.searchParams, s.address().port)[u.pathname]
      res.writeHead(p ? 200 : 404, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(p ? '<!doctype html><meta charset=utf-8>' + p : 'no')
    })
    s.listen(0, '127.0.0.1', () => r(s))
  })
}
