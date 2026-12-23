// Standalone artwork generator. Run from the Tandem source directory.
// swift mac/Icon.swift /tmp/Tandem.iconset
// iconutil -c icns /tmp/Tandem.iconset -o mac/Tandem.icns
import AppKit

private let space = CGColorSpace(name: CGColorSpace.sRGB)!
private func color(_ hex: Int) -> CGColor {
    NSColor(srgbRed: CGFloat(hex >> 16) / 255, green: CGFloat((hex >> 8) & 255) / 255,
            blue: CGFloat(hex & 255) / 255, alpha: 1).cgColor
}

private func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x, y: y) }

private func canvas(_ size: Int) -> CGContext {
    CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
              space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
}

// Two cubic segments per corner taper the curvature into the straight sides.
private func tile(_ inset: CGFloat) -> CGPath {
    let path = CGMutablePath()
    let scale = 512 - inset
    for n in 0..<4 {
        let t = CGAffineTransform(translationX: 512, y: 512)
            .rotated(by: CGFloat(n) * .pi / 2).scaledBy(x: scale, y: scale)
        let start = point(0.30, -1).applying(t)
        if n == 0 { path.move(to: start) } else { path.addLine(to: start) }
        path.addCurve(to: point(0.87, -0.87).applying(t),
                      control1: point(0.61, -1).applying(t), control2: point(0.74, -1).applying(t))
        path.addCurve(to: point(1, -0.30).applying(t),
                      control1: point(1, -0.74).applying(t), control2: point(1, -0.61).applying(t))
    }
    path.closeSubpath()
    return path
}

private func arrow(_ points: [CGPoint]) -> CGPath {
    let path = CGMutablePath()
    let radii: [CGFloat] = [18, 13, 9, 14, 14, 9, 13]
    let first = points[0], last = points.last!
    path.move(to: point((first.x + last.x) / 2, (first.y + last.y) / 2))
    for (i, p) in points.enumerated() {
        path.addArc(tangent1End: p, tangent2End: points[(i + 1) % points.count], radius: radii[i])
    }
    path.closeSubpath()
    return path
}

private func draw(_ c: CGContext) {
    let scale = CGFloat(c.width) / 1024
    c.translateBy(x: 0, y: CGFloat(c.height))
    c.scaleBy(x: scale, y: -scale)

    func fill(_ path: CGPath, _ hex: Int) {
        c.setFillColor(color(hex))
        c.addPath(path)
        c.fillPath()
    }

    fill(tile(100), 0xf5f6fa)
    fill(arrow([point(832, 294), point(436, 461), point(618, 532), point(569, 709),
                point(669, 741), point(707, 562), point(797, 675)]), 0xfa796c)
    fill(arrow([point(184, 328), point(585, 448), point(400, 525), point(502, 719),
                point(400, 776), point(313, 559), point(235, 691)]), 0x7358e6)
}

private func icon(_ pixels: Int) -> Data {
    let source = canvas(max(256, pixels))
    draw(source)
    var image = source.makeImage()!
    if pixels < source.width {
        let target = canvas(pixels)
        target.interpolationQuality = .high
        target.draw(image, in: CGRect(x: 0, y: 0, width: pixels, height: pixels))
        image = target.makeImage()!
    }
    return NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])!
}

guard CommandLine.arguments.count == 2, CommandLine.arguments[1].hasSuffix(".iconset") else {
    fatalError("Pass a destination directory ending in .iconset")
}
let output = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
for size in [16, 32, 128, 256, 512] {
    for factor in 1...2 {
        let filename = "icon_\(size)x\(size)\(factor == 2 ? "@2x" : "").png"
        try icon(size * factor).write(to: output.appendingPathComponent(filename))
    }
}
