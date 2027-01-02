import SwiftUI

extension Color {
  init(_ hex: UInt32, _ a: Double = 1) { self.init(.sRGB, red: Double(hex >> 16 & 255) / 255, green: Double(hex >> 8 & 255) / 255, blue: Double(hex & 255) / 255, opacity: a) }
}

/// The same three scenes as the web pages: day, dusk and night over the harbour. Auto follows the clock.
enum Scenery: String, CaseIterable, Identifiable {
  case auto, day, dusk, night
  var id: Self { self }
  static func now(_ chosen: Scenery, dark: Bool, at: Date = .now) -> Scenery {
    if chosen != .auto { return chosen }
    let h = Calendar.current.component(.hour, from: at); return h >= 21 || h < 6 ? .night : h >= 17 || dark ? .dusk : .day
  }
}
struct Paint {
  let sky: [Color], sea: [Color], far, near, glow, ink, soft, line, glass, solid, lift, track, hot, hotInk, bad, ok, sleep, steps, screen, code, spend, mine: Color
  let stars: Bool, dark: Bool
  static let dusk = Paint(sky: [Color(0x170d1c), Color(0x4b1730), Color(0xa92c2f), Color(0xf0743c), Color(0xffc27a)], sea: [Color(0xa2403c), Color(0x4a1d38), Color(0x1a0f20)], far: Color(0x6d2136), near: Color(0x1d0f20), glow: Color(0xffb668), ink: Color(0xfff5ec), soft: Color(0xe6cfc9), line: .white.opacity(0.14), glass: Color(0x26101f, 0.66), solid: Color(0x210f1f, 0.93), lift: .white.opacity(0.09), track: .white.opacity(0.12), hot: Color(0xffb45c), hotInk: Color(0x2a1206), bad: Color(0xffa99f), ok: Color(0x7fd6ae), sleep: Color(0x9b7cf0), steps: Color(0x1fae86), screen: Color(0x4f8fdd), code: Color(0xd98324), spend: Color(0xd9629a), mine: Color(0x7c3044), stars: false, dark: true)
  static let night = Paint(sky: [Color(0x050916), Color(0x0b1730), Color(0x16304f), Color(0x2c5270), Color(0x5b8197)], sea: [Color(0x1c3c55), Color(0x0d1f36), Color(0x050b18)], far: Color(0x10243b), near: Color(0x040914), glow: Color(0xdbe9ff), ink: Color(0xeef5ff), soft: Color(0xb9cbe0), line: .white.opacity(0.14), glass: Color(0x0b1a30, 0.66), solid: Color(0x0a1628, 0.94), lift: .white.opacity(0.09), track: .white.opacity(0.12), hot: Color(0xa9cdff), hotInk: Color(0x071326), bad: Color(0xffa99f), ok: Color(0x7fd6ae), sleep: Color(0x9b7cf0), steps: Color(0x1fae86), screen: Color(0x4f8fdd), code: Color(0xd98324), spend: Color(0xd9629a), mine: Color(0x1f4a78), stars: true, dark: true)
  static let day = Paint(sky: [Color(0x5fa3cc), Color(0x8fc3df), Color(0xbfdeea), Color(0xe6eee6), Color(0xfff3d6)], sea: [Color(0x8fc4cd), Color(0x4f97ad), Color(0x2c6f8b)], far: Color(0x7fa3a3), near: Color(0x2f5a52), glow: Color(0xfffbe9), ink: Color(0x0f2730), soft: Color(0x36525d), line: Color(0x0f2730, 0.13), glass: Color(0xf7fbfb, 0.85), solid: Color(0xfbfdfd, 0.96), lift: Color(0x0f2730, 0.06), track: Color(0x0f2730, 0.12), hot: Color(0x0d5f80), hotInk: .white, bad: Color(0xa3261a), ok: Color(0x0f6b4f), sleep: Color(0x6d4fd0), steps: Color(0x0f8a66), screen: Color(0x2268b8), code: Color(0xb8620e), spend: Color(0xb03570), mine: Color(0xcfe5ee), stars: false, dark: false)
  static func of(_ s: Scenery) -> Paint { s == .night ? .night : s == .day ? .day : .dusk }
  func colour(_ what: String) -> Color { switch what { case "sleep": sleep; case "steps": steps; case "screen", "phone": screen; case "code", "commits": code; case "spending": spend; default: hot } }
}
extension EnvironmentValues { @Entry var paint = Paint.dusk; @Entry var wide = false }

/// The harbour: sky, a sun low over the island, the headland, and a small boat.
struct Harbour: View { let p: Paint; var body: some View { Scene(p: p).ignoresSafeArea() } }
/// The same harbour again over the top of a page, only as tall as the clock and the buttons beside it, so what scrolls up fades out behind them.
struct Strip: View {
  @Environment(\.paint) private var p
  var body: some View {
    GeometryReader { g in let top = g.safeAreaInsets.top
      Scene(p: p).frame(width: g.size.width + g.safeAreaInsets.leading + g.safeAreaInsets.trailing, height: g.size.height + top + g.safeAreaInsets.bottom)
        .mask(alignment: .top) { VStack(spacing: 0) { Rectangle().frame(height: max(0, top - 8)); LinearGradient(colors: [.black, .clear], startPoint: .top, endPoint: .bottom).frame(height: 18) } }.offset(x: -g.safeAreaInsets.leading, y: -top)
    }.allowsHitTesting(false).accessibilityHidden(true)
  }
}
private struct Scene: View {
  let p: Paint
  var body: some View {
    Canvas(opaque: true) { g, size in
      let s = max(size.width / 1600, size.height / 1000), dx = (size.width - 1600 * s) / 2
      g.translateBy(x: dx, y: 0); g.scaleBy(x: s, y: s)
      g.fill(Path(CGRect(x: 0, y: 0, width: 1600, height: 1400)), with: .color(p.sea[2]))
      g.fill(Path(CGRect(x: 0, y: 0, width: 1600, height: 471)), with: .linearGradient(Gradient(stops: zip(p.sky, [0, 0.38, 0.68, 0.9, 1]).map { .init(color: $0, location: $1) }), startPoint: .zero, endPoint: CGPoint(x: 0, y: 470)))
      if p.stars { var seed = 7.0; let next = { () -> Double in seed = (seed * 16807).truncatingRemainder(dividingBy: 2147483647); return seed / 2147483647 }; for _ in 0..<90 { let x = next() * 1600, y = next() * 330, r = 0.6 + next() * 1.2; g.fill(Path(ellipseIn: CGRect(x: x, y: y, width: r * 2, height: r * 2)), with: .color(.white.opacity(0.3 + next() * 0.6))) } }
      g.fill(Path(CGRect(x: 0, y: 0, width: 1600, height: 471)), with: .radialGradient(Gradient(stops: [.init(color: p.glow.opacity(0.75), location: 0), .init(color: p.glow.opacity(0.34), location: 0.22), .init(color: p.glow.opacity(0.1), location: 0.55), .init(color: p.glow.opacity(0), location: 1)]), center: CGPoint(x: 1130, y: 440), startRadius: 0, endRadius: 470))
      for (x, y, w) in [(120.0, 212.0, 730.0), (880, 145, 710), (610, 298, 840)] { g.fill(Path(ellipseIn: CGRect(x: x, y: y, width: w, height: 15)), with: .color(p.sky[3].opacity(0.32))) }
      g.fill(Path(ellipseIn: CGRect(x: 1096, y: 384, width: 68, height: 68)), with: .color(p.glow))
      var hills = Path(); hills.move(to: CGPoint(x: 0, y: 471)); hills.addLine(to: CGPoint(x: 0, y: 418)); hills.addCurve(to: CGPoint(x: 230, y: 416), control1: CGPoint(x: 90, y: 398), control2: CGPoint(x: 150, y: 404)); hills.addCurve(to: CGPoint(x: 560, y: 471), control1: CGPoint(x: 350, y: 434), control2: CGPoint(x: 440, y: 442)); g.fill(hills, with: .color(p.far.opacity(0.75)))
      var isle = Path(); isle.move(to: CGPoint(x: 520, y: 471)); isle.addCurve(to: CGPoint(x: 842, y: 384), control1: CGPoint(x: 650, y: 460), control2: CGPoint(x: 756, y: 428)); isle.addCurve(to: CGPoint(x: 908, y: 357), control1: CGPoint(x: 876, y: 366), control2: CGPoint(x: 892, y: 358)); isle.addCurve(to: CGPoint(x: 976, y: 360), control1: CGPoint(x: 930, y: 348), control2: CGPoint(x: 960, y: 350)); isle.addCurve(to: CGPoint(x: 1042, y: 387), control1: CGPoint(x: 996, y: 360), control2: CGPoint(x: 1014, y: 372)); isle.addCurve(to: CGPoint(x: 1372, y: 471), control1: CGPoint(x: 1132, y: 433), control2: CGPoint(x: 1238, y: 461))
      g.fill(isle, with: .linearGradient(Gradient(colors: [p.near, p.far]), startPoint: CGPoint(x: 520, y: 0), endPoint: CGPoint(x: 1372, y: 0)))
      g.fill(Path(CGRect(x: 0, y: 469, width: 1600, height: 531)), with: .linearGradient(Gradient(stops: zip(p.sea, [0, 0.32, 1]).map { .init(color: $0, location: $1) }), startPoint: CGPoint(x: 0, y: 469), endPoint: CGPoint(x: 0, y: 1000)))
      for (x, y, w, o) in [(1040.0, 476.0, 180.0, 0.55), (1070, 494, 130, 0.44), (1030, 516, 190, 0.3), (1080, 544, 110, 0.27), (1020, 580, 210, 0.17), (1070, 628, 130, 0.13)] { g.fill(Path(ellipseIn: CGRect(x: x, y: y, width: w, height: 6)), with: .color(p.glow.opacity(o))) }
      var boat = Path(); boat.move(to: CGPoint(x: 1356, y: 500)); boat.addLine(to: CGPoint(x: 1396, y: 500)); boat.addLine(to: CGPoint(x: 1390, y: 509)); boat.addLine(to: CGPoint(x: 1362, y: 509)); boat.closeSubpath(); boat.move(to: CGPoint(x: 1376, y: 498)); boat.addLine(to: CGPoint(x: 1376, y: 424)); boat.addQuadCurve(to: CGPoint(x: 1403, y: 496), control: CGPoint(x: 1402, y: 460)); boat.closeSubpath(); boat.move(to: CGPoint(x: 1373, y: 496)); boat.addLine(to: CGPoint(x: 1373, y: 434)); boat.addQuadCurve(to: CGPoint(x: 1353, y: 494), control: CGPoint(x: 1354, y: 466)); boat.closeSubpath(); g.fill(boat, with: .color(p.near))
      var land = Path(); land.move(to: CGPoint(x: 0, y: 470)); land.addCurve(to: CGPoint(x: 110, y: 358), control1: CGPoint(x: 0, y: 410), control2: CGPoint(x: 40, y: 366)); land.addCurve(to: CGPoint(x: 250, y: 410), control1: CGPoint(x: 170, y: 350), control2: CGPoint(x: 206, y: 380)); land.addCurve(to: CGPoint(x: 400, y: 486), control1: CGPoint(x: 296, y: 440), control2: CGPoint(x: 328, y: 472)); land.addCurve(to: CGPoint(x: 0, y: 510), control1: CGPoint(x: 290, y: 504), control2: CGPoint(x: 150, y: 512)); land.closeSubpath(); g.fill(land, with: .color(p.near))
    }
  }
}

struct Glass: ViewModifier {
  @Environment(\.paint) var p
  var solid = false, radius: CGFloat = 22
  func body(content: Content) -> some View {
    content.background { RoundedRectangle(cornerRadius: radius, style: .continuous).fill(solid ? AnyShapeStyle(p.solid) : AnyShapeStyle(p.glass)).background(solid ? nil : RoundedRectangle(cornerRadius: radius, style: .continuous).fill(.ultraThinMaterial)) }
      .overlay { RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(LinearGradient(colors: [p.dark ? .white.opacity(0.32) : .white, .white.opacity(0.05)], startPoint: .topLeading, endPoint: .bottomTrailing), lineWidth: 1) }
      .shadow(color: .black.opacity(p.dark ? 0.35 : 0.12), radius: 18, y: 10)
  }
}
extension View {
  func glass(_ radius: CGFloat = 22) -> some View { modifier(Glass(radius: radius)) }
  func panel(_ radius: CGFloat = 22) -> some View { modifier(Glass(solid: true, radius: radius)) }
  /// Words that sit straight on the sky get a dark backing, or they cannot be read over the sunset.
  func backed() -> some View { padding(.horizontal, 12).padding(.vertical, 6).panel(15) }
  func soft(_ size: CGFloat = 14) -> some View { modifier(Soft(size: size)) }
}
struct Soft: ViewModifier { @Environment(\.paint) var p; let size: CGFloat; func body(content: Content) -> some View { content.font(.system(size: size)).foregroundStyle(p.soft) } }

/// Somewhere to tap is never smaller than a fingertip, even when what is drawn is. It changes no spacing.
struct Reach: Shape { func path(in r: CGRect) -> Path { Path(r.insetBy(dx: min(0, (r.width - 44) / 2), dy: min(0, (r.height - 44) / 2))) } }
#if os(iOS)
private let tall: CGFloat = 44, short: CGFloat = 34
#else
private let tall: CGFloat = 38, short: CGFloat = 30
#endif

/// Filled buttons are the main thing to do, plain pills are the rest. The solid colour underneath is for when one sits on the sky.
struct Pill: ButtonStyle {
  @Environment(\.paint) var p; @Environment(\.isEnabled) var enabled
  var main = false, on = false, small = false
  func makeBody(configuration c: Configuration) -> some View {
    c.label.font(.system(size: 14, weight: .semibold)).lineLimit(1).padding(.horizontal, small ? 12 : 14).frame(minWidth: small ? short : tall, minHeight: small ? short : tall)
      .foregroundStyle(main ? p.hotInk : on ? (p.dark ? Color(0x1a0f20) : .white) : p.ink)
      .background { if main || on { Capsule().fill(main ? p.hot : p.ink) } else { Capsule().fill(p.lift).background(Capsule().fill(p.solid)).overlay(Capsule().strokeBorder(p.dark ? .clear : p.line)) } }.contentShape(Reach()).opacity(!enabled ? 0.45 : c.isPressed ? 0.7 : 1)
  }
}
/// Every filter looks like this, and so do the links along the top of Home. One that is on has a coloured edge.
struct Chip: ButtonStyle {
  @Environment(\.paint) private var p; var on = false
  func makeBody(configuration c: Configuration) -> some View { c.label.font(.system(size: 14, weight: .semibold)).lineLimit(1).frame(maxWidth: 240).fixedSize().padding(.horizontal, 15).frame(height: 40).background(Capsule().fill(p.solid)).overlay(Capsule().strokeBorder(on ? p.hot : p.line, lineWidth: on ? 1.5 : 1)).contentShape(Reach()).opacity(c.isPressed ? 0.6 : 1) }
}
struct Quiet: ButtonStyle { func makeBody(configuration c: Configuration) -> some View { c.label.contentShape(Reach()).opacity(c.isPressed ? 0.6 : 1) } }
extension ButtonStyle where Self == Pill { static var pill: Pill { Pill() }; static var main: Pill { Pill(main: true) }; static var smallPill: Pill { Pill(small: true) } }
extension ButtonStyle where Self == Quiet { static var quiet: Quiet { Quiet() } }
