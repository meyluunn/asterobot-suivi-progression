import AppKit
let tete = NSImage(contentsOfFile: "tete80.png")!
let embleme = NSImage(contentsOfFile: "logo_transparent_8.png")!
func dessiner(_ cote: Int) -> NSBitmapImageRep {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: cote, pixelsHigh: cote, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    let ctx = NSGraphicsContext(bitmapImageRep: rep)!
    NSGraphicsContext.current = ctx
    ctx.imageInterpolation = .high
    let k = CGFloat(cote) / 1024
    // Grille d'icône macOS : 824 px utiles sur 1024.
    let carre = NSRect(x: 100 * k, y: 100 * k, width: 824 * k, height: 824 * k)
    let forme = NSBezierPath(roundedRect: carre, xRadius: 185 * k, yRadius: 185 * k)
    NSGraphicsContext.saveGraphicsState()
    let ombre = NSShadow(); ombre.shadowBlurRadius = 18 * k; ombre.shadowOffset = NSSize(width: 0, height: -8 * k); ombre.shadowColor = NSColor.black.withAlphaComponent(0.35)
    ombre.set()
    NSColor(red: 0.075, green: 0.082, blue: 0.118, alpha: 1).setFill(); forme.fill()
    NSGraphicsContext.restoreGraphicsState()
    NSGraphicsContext.saveGraphicsState()
    forme.addClip()
    NSGradient(colors: [NSColor(red: 0.19, green: 0.17, blue: 0.27, alpha: 1), NSColor(red: 0.075, green: 0.082, blue: 0.118, alpha: 1)])!.draw(in: carre, angle: -90)
    // Halo doré derrière la tête.
    let centre = NSPoint(x: 512 * k, y: 470 * k)
    NSGradient(colors: [NSColor(red: 1, green: 0.62, blue: 0.2, alpha: 0.75), NSColor(red: 1, green: 0.45, blue: 0.15, alpha: 0)])!
        .draw(fromCenter: centre, radius: 0, toCenter: centre, radius: 400 * k, options: [])
    embleme.draw(in: NSRect(x: 150 * k, y: 230 * k, width: 724 * k, height: 724 * k), from: .zero, operation: .sourceOver, fraction: 0.16)
    tete.draw(in: NSRect(x: 112 * k, y: 100 * k, width: 800 * k, height: 800 * k), from: .zero, operation: .sourceOver, fraction: 1)
    NSGraphicsContext.restoreGraphicsState()
    NSColor.white.withAlphaComponent(0.12).setStroke(); forme.lineWidth = 4 * k; forme.stroke()
    NSGraphicsContext.restoreGraphicsState()
    return rep
}
let dossier = "Suivi.iconset"
try? FileManager.default.createDirectory(atPath: dossier, withIntermediateDirectories: true)
for base in [16, 32, 128, 256, 512] {
    for (f, suffixe) in [(1, ""), (2, "@2x")] {
        let png = dessiner(base * f).representation(using: .png, properties: [:])!
        try! png.write(to: URL(fileURLWithPath: "\(dossier)/icon_\(base)x\(base)\(suffixe).png"))
    }
}
try! dessiner(1024).representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: "apercu_icone.png"))
