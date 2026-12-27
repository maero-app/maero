// 앱 아이콘 만들기: 정사각 원본(05b 뫼비우스 1024)을 macOS 아이콘 틀(1024 안의 824, 둥근 모서리, 옅은 그림자)에 넣는다.
// 사용: swift build/make-icon.swift <원본.png> <결과.iconset>   그다음 iconutil -c icns
import AppKit

let a = CommandLine.arguments
let src = NSImage(contentsOfFile: a[1])!.cgImage(forProposedRect: nil, context: nil, hints: nil)!
try! FileManager.default.createDirectory(atPath: a[2], withIntermediateDirectories: true)
for (name, px) in [("16x16", 16), ("16x16@2x", 32), ("32x32", 32), ("32x32@2x", 64), ("128x128", 128), ("128x128@2x", 256), ("256x256", 256), ("256x256@2x", 512), ("512x512", 512), ("512x512@2x", 1024)] {
  let k = CGFloat(px) / 1024
  let c = CGContext(data: nil, width: px, height: px, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
  c.interpolationQuality = .high
  let r = CGRect(x: 100 * k, y: 100 * k, width: 824 * k, height: 824 * k)
  let path = CGPath(roundedRect: r, cornerWidth: 185 * k, cornerHeight: 185 * k, transform: nil)
  c.saveGState()
  c.setShadow(offset: CGSize(width: 0, height: -10 * k), blur: 20 * k, color: CGColor(gray: 0, alpha: 0.3))
  c.setFillColor(CGColor(gray: 1, alpha: 1))
  c.addPath(path)
  c.fillPath()
  c.restoreGState()
  c.addPath(path)
  c.clip()
  c.draw(src, in: r)
  try! NSBitmapImageRep(cgImage: c.makeImage()!).representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: "\(a[2])/icon_\(name).png"))
}
