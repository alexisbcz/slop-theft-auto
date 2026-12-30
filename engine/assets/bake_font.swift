// Bakes letters into a distance-field atlas: 16 x 16 cells of 48 x 64 pixels, one byte each.
//   rows 0 to 5     printable ASCII of the first font, which is monospaced
//   rows 6 to 11    printable ASCII of the second font, which is proportional
//   rows 12 to 15   U+00C0 to U+00FF of the second font: accented letters
// Prints how far each letter of the second font moves the next one, for `engine/stage/letters.blood`.
// Run: swift engine/assets/bake_font.swift MONO.otf SANS.ttf engine/assets/font.r8 [OLD.r8]
// With OLD.r8, the first six rows are copied from it instead of drawn again.
import CoreGraphics
import CoreText
import Foundation

let (cellW, cellH, columns, rows, up, reach) = (48, 64, 16, 16, 8, 6.0)
let arguments = CommandLine.arguments
func load(_ path: String) -> CTFont {
  let url = URL(fileURLWithPath: path) as CFURL
  let descriptor = (CTFontManagerCreateFontDescriptorsFromURL(url) as! [CTFontDescriptor])[0]
  return CTFontCreateWithFontDescriptor(descriptor, CGFloat(cellW * up), nil)
}
var atlas = [UInt8](repeating: 0, count: cellW * columns * cellH * rows)

func draw(_ font: CTFont, _ code: Int, _ cell: Int, _ start: Double) {
  let (w, h) = (cellW * up, cellH * up)
  var pixels = [UInt8](repeating: 0, count: w * h)
  let context = CGContext(data: &pixels, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
    space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)!
  var char = UniChar(code)
  var glyph = CGGlyph()
  CTFontGetGlyphsForCharacters(font, &char, &glyph, 1)
  // The baseline sits one text size below the top of the cell.
  var origin = CGPoint(x: start * Double(w), y: Double(h) - Double(w))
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
      let at = ((cell / columns) * cellH + y) * cellW * columns + (cell % columns) * cellW + x
      atlas[at] = UInt8(max(0, min(255, signed * 255)))
    }
  }
}

if arguments.count > 4 {
  let old = [UInt8](try! Data(contentsOf: URL(fileURLWithPath: arguments[4])))
  atlas.replaceSubrange(0..<cellW * columns * cellH * 6, with: old[0..<cellW * columns * cellH * 6])
} else {
  let mono = load(arguments[1])
  for code in 33...126 { draw(mono, code, code - 32, 0.2) }
}
let sans = load(arguments[2])
var steps: [String] = []
for (code, cell) in (32...127).map({ ($0, $0 + 64) }) + (0xC0...0xFF).map({ ($0, $0) }) {
  var char = UniChar(code)
  var glyph = CGGlyph()
  var advance = CGSize()
  CTFontGetGlyphsForCharacters(sans, &char, &glyph, 1)
  CTFontGetAdvancesForGlyphs(sans, .horizontal, &glyph, &advance, 1)
  steps.append(code == 127 ? "0" : String(Int((advance.width / Double(cellW * up) * 1000).rounded())))
  // A wide letter such as W needs the whole cell, so letters start near its left side.
  if code != 32 && code != 127 { draw(sans, code, cell, 0.06) }
}
print(steps.joined(separator: ", "))
try! Data(atlas).write(to: URL(fileURLWithPath: arguments[3]))
