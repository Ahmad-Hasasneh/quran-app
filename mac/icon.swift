// Draws the 1024px app icon (same idea as the TV icon: open book on mushaf green, gold star). Run by build.sh.
import Cocoa

let S: CGFloat = 1024
let img = NSImage(size: NSSize(width: S, height: S))
img.lockFocus()
let green = NSColor(red: 0.06, green: 0.24, blue: 0.18, alpha: 1), gold = NSColor(red: 0.79, green: 0.64, blue: 0.15, alpha: 1)
NSBezierPath(roundedRect: NSRect(x: 100, y: 100, width: 824, height: 824), xRadius: 185, yRadius: 185).addClip()
NSGradient(starting: NSColor(red: 0.09, green: 0.33, blue: 0.25, alpha: 1), ending: green)!.draw(in: NSRect(x: 0, y: 0, width: S, height: S), angle: -90)
// Two pages
for side: CGFloat in [-1, 1] {
    let p = NSBezierPath()
    p.move(to: NSPoint(x: 512, y: 300))
    p.curve(to: NSPoint(x: 512 + side * 300, y: 330), controlPoint1: NSPoint(x: 512 + side * 100, y: 350), controlPoint2: NSPoint(x: 512 + side * 200, y: 330))
    p.line(to: NSPoint(x: 512 + side * 300, y: 640))
    p.curve(to: NSPoint(x: 512, y: 610), controlPoint1: NSPoint(x: 512 + side * 200, y: 640), controlPoint2: NSPoint(x: 512 + side * 100, y: 660))
    p.close()
    NSColor(white: 0.97, alpha: 1).setFill(); p.fill()
    green.withAlphaComponent(0.55).setStroke()
    for k in 0..<4 { // text lines
        let y = CGFloat(560 - k * 55), l = NSBezierPath()
        l.move(to: NSPoint(x: 512 + side * 60, y: y)); l.line(to: NSPoint(x: 512 + side * 240, y: y + 8))
        l.lineWidth = 16; l.lineCapStyle = .round; l.stroke()
    }
}
// Gold star above the book
let star = NSBezierPath()
for k in 0..<10 {
    let r: CGFloat = k % 2 == 0 ? 95 : 40, a = CGFloat.pi / 2 + CGFloat(k) * .pi / 5
    let pt = NSPoint(x: 512 + r * cos(a), y: 735 + r * sin(a))
    k == 0 ? star.move(to: pt) : star.line(to: pt)
}
star.close(); gold.setFill(); star.fill()
img.unlockFocus()
let png = NSBitmapImageRep(data: img.tiffRepresentation!)!.representation(using: .png, properties: [:])!
try! png.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
