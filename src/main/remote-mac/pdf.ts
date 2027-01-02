// 상대 맥의 PDF를 쪽 그림으로 바꾼다. 화면의 PDF 뷰어에 주지 않으므로 문서 속 스크립트와 링크가 살아나지 않는다.
// macOS의 PDFKit을 네트워크·파일 쓰기·홈 읽기를 막은 짧은 프로세스에서 쓴다. 내용은 표준 입력으로만 넘겨 디스크에 남기지 않는다.
import { spawn } from 'node:child_process'

const WIDTH = 1200
const TIMEOUT = 20_000
const MAX_OUT = 40 * 1024 * 1024

export const PDF_SCRIPT = `ObjC.import('Quartz'); ObjC.import('AppKit')
function run(argv) {
  const n = Number(argv[0]), w = Number(argv[1])
  const doc = $.PDFDocument.alloc.initWithData($.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile)
  if (doc.isNil() || doc.isLocked) return 'none'
  const count = Number(doc.pageCount)
  if (n < 1 || n > count) return String(count) + '\\n'
  const page = doc.pageAtIndex(n - 1), box = page.boundsForBox($.kPDFDisplayBoxCropBox)
  const turned = Number(page.rotation) % 180 !== 0
  const pw = turned ? box.size.height : box.size.width, ph = turned ? box.size.width : box.size.height
  const h = Math.min(w * 3, Math.max(1, Math.round((w * ph) / pw)))
  const img = page.thumbnailOfSizeForBox($.NSMakeSize(w, h), $.kPDFDisplayBoxCropBox)
  const png = $.NSBitmapImageRep.imageRepWithData(img.TIFFRepresentation).representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $({}))
  return String(count) + '\\n' + png.base64EncodedStringWithOptions(0).js
}`
export const PDF_PROFILE = '(version 1)(allow default)(deny network*)(deny file-write* (subpath "/"))(deny file-read* (subpath "/Users"))(deny process-fork)'

/** 앞에 붙일 명령. 시험은 샌드박스 안에서 또 샌드박스를 만들 수 없을 때 비운다 */
export const PDF_WRAP = ['/usr/bin/sandbox-exec', '-p', PDF_PROFILE]

let last: Promise<unknown> = Promise.resolve()
/** page가 0이면 쪽 수만. 열 수 없으면 null. 한 번에 하나씩만 돈다 */
export function pdfPage(pdf: Buffer, page: number, wrap: string[] = PDF_WRAP): Promise<{ pages: number; png?: string } | null> {
  const job = last.then(() => render(pdf, page, wrap))
  last = job.catch(() => {})
  return job
}

function render(pdf: Buffer, page: number, wrap: string[]): Promise<{ pages: number; png?: string } | null> {
  return new Promise((done) => {
    const [file, ...args] = [...wrap, '/usr/bin/osascript', '-l', 'JavaScript', '-e', PDF_SCRIPT, '--', String(page), String(WIDTH)]
    const p = spawn(file, args, { stdio: ['pipe', 'pipe', 'ignore'], timeout: TIMEOUT, killSignal: 'SIGKILL', env: { PATH: '/usr/bin:/bin' } })
    const out: Buffer[] = []
    let size = 0
    p.stdout.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_OUT) p.kill('SIGKILL')
      else out.push(c)
    })
    p.stdin.on('error', () => {})
    p.on('error', () => done(null))
    p.on('close', (code) => {
      const m = code === 0 && /^(\d{1,6})\n([A-Za-z0-9+/=]*)\s*$/.exec(Buffer.concat(out).toString('latin1'))
      done(m ? { pages: Number(m[1]), ...(m[2] ? { png: m[2] } : {}) } : null)
    })
    p.stdin.end(pdf)
  })
}
