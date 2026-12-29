import { nativeImage } from 'electron'
import type { PinFrame } from '@shared/types'

/** 이보다 작은 그림은 그대로 보낸다 (base64 글자 수) */
const SMALL = 12_000
/** 글자 둘레가 뭉개지지 않는 화질 */
const QUALITY = 82

/**
 * 폰으로 보내는 숫자판 그림을 가볍게 한다: 같은 크기의 JPEG가 더 작으면 그것으로 바꾼다. 무늬가 있는 숫자판은 PNG가 수백 KB다.
 * 누르기 전 비교는 browser-pin.ts가 원래 픽셀로 하므로 여기서 바뀌는 것은 보이는 그림뿐이다. 그림은 메모리에만 있다
 */
export function lightFrame<T extends PinFrame | null>(f: T): T {
  if (!f || f.image.length < SMALL) return f
  const src = nativeImage.createFromBuffer(Buffer.from(f.image.slice(f.image.indexOf(',') + 1), 'base64'))
  if (src.isEmpty()) return f
  const image = 'data:image/jpeg;base64,' + src.toJPEG(QUALITY).toString('base64')
  return image.length < f.image.length ? { ...f, image } : f
}
