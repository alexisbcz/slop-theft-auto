// Bakes printable ASCII into a distance-field atlas: 16 x 6 cells of 48 x 64 pixels, one byte each.
// Run: swift engine/assets/bake_font.swift FONT.otf engine/assets/font.r8
import CoreGraphics
import CoreText
import Foundation

let (cellW, cellH, columns, rows, up, reach) = (48, 64, 16, 6, 8, 6.0)
let url = URL(fileURLWithPath: CommandLine.arguments[1]) as CFURL
let descriptor = (CTFontManagerCreateFontDescriptorsFromURL(url) as! [CTFontDescriptor])[0]
let font = CTFontCreateWithFontDescriptor(descriptor, CGFloat(cellW * up), nil)
var atlas = [UInt8](repeating: 0, count: cellW * columns * cellH * rows)

for code in 33...126 {
  let (w, h) = (cellW * up, cellH * up)
  var pixels = [UInt8](repeating: 0, count: w * h)
  let context = CGContext(data: &pixels, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
    space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)!
  var char = UniChar(code)
  var glyph = CGGlyph()
  CTFontGetGlyphsForCharacters(font, &char, &glyph, 1)
  // The baseline sits one text size below the top of the cell.
  var origin = CGPoint(x: 0.2 * Double(w), y: Double(h) - Double(w))
  context.setFillColor(gray: 1, alpha: 1)
  CTFontDrawGlyphs(font, &glyph, &origin, 1, context)

  let radius = Int(reach) * up
  for y in 0..<cellH {
    for x in 0..<cellW {
      let (cx, cy) = (x * up + up / 2, y * up + up / 2)
      let inside = pixels[cy * w + cx] > 127
      var best = radius * radius
      for dy in stride(from: -radius, through: radius, by: 1) {
        let py = cy + dy
        if py < 0 || py >= h || dy * dy >= best { continue }
        for dx in stride(from: -radius, through: radius, by: 1) {
          let px = cx + dx
          if px < 0 || px >= w { continue }
          let d = dx * dx + dy * dy
          if d < best && (pixels[py * w + px] > 127) != inside { best = d }
        }
      }
      let signed = Double(best).squareRoot() / Double(up) / reach * (inside ? 0.5 : -0.5) + 0.5
      let cell = code - 32
      let at = ((cell / columns) * cellH + y) * cellW * columns + (cell % columns) * cellW + x
      atlas[at] = UInt8(max(0, min(255, signed * 255)))
    }
  }
}
try! Data(atlas).write(to: URL(fileURLWithPath: CommandLine.arguments[2]))
