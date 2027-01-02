import SwiftUI

/// One flight, laid out the way a ticket is. Times are the ones on the wall at each airport.
struct Ticket: View {
  @Environment(\.paint) private var p; let l: J, today: String
  var body: some View {
    let people = l.people.list, one = people.count == 1 ? people[0] : J.none, no = l.number.str
    let clock: (J) -> String = { String($0.str.dropFirst(11).prefix(5)) }
    let bits: [(String, String)] = [("Plane", l.plane.str), ("Seat", one.seat.str), ("Booking", l.booking.str), ("Fare", [l.fare.text, l.cabin.text].compactMap { $0 }.joined(separator: ", ")), ("Bag", one.bag.text.map { "\($0) kg" } ?? ""), ("Left", l.flew.leaves != l.leaves ? clock(l.flew.leaves) : ""), ("Landed", l.flew.lands != l.lands ? clock(l.flew.lands) : "")].filter { !$0.1.isEmpty }
    VStack(alignment: .leading, spacing: 12) {
      HStack(alignment: .firstTextBaseline) {
        Text(no.isEmpty ? "Flight" : "\(no.prefix(2)) \(no.dropFirst(2))").font(.system(size: 16, weight: .bold)); Text([l.airline.text, Day.short(l.day.str)].compactMap { $0 }.joined(separator: ", ")).soft(); Spacer()
        if !no.isEmpty, l.day.str >= today, let u = URL(string: "https://www.google.com/search?q=\(no)+flight+status") { Link("Status", destination: u).buttonStyle(.quiet).foregroundStyle(p.hot).font(.system(size: 14, weight: .medium)) }
      }
      HStack(alignment: .top, spacing: 12) {
        end(l.from_code.text, l["from"].str, clock(l.leaves), l.from_terminal.text, .leading)
        VStack(spacing: 3) { Text((l.minutes.num ?? 0) > 0 ? hm(l.minutes.num!) : " ").soft(12); HStack(spacing: 6) { Line().stroke(p.soft, style: StrokeStyle(lineWidth: 1, dash: [3, 3])).frame(height: 1); Image(systemName: "airplane").font(.system(size: 13)).foregroundStyle(p.hot); Line().stroke(p.soft, style: StrokeStyle(lineWidth: 1, dash: [3, 3])).frame(height: 1) } }.frame(maxWidth: .infinity)
        end(l.to_code.text, l.to.str, clock(l.lands), l.to_terminal.text, .trailing)
      }
      if !bits.isEmpty { Flow { ForEach(bits, id: \.0) { Fact(name: $0.0, value: $0.1) } } }
      if people.count > 1 { Text(people.map { $0.name.str + ($0.seat.text.map { " \($0)" } ?? "") }.joined(separator: ", ")).soft() }
    }.padding(14).background(RoundedRectangle(cornerRadius: 16).strokeBorder(p.line)).accessibilityElement(children: .contain)
  }
  private func end(_ code: String?, _ place: String, _ at: String, _ terminal: String?, _ side: HorizontalAlignment) -> some View {
    VStack(alignment: side, spacing: 1) { Text(code ?? place).font(.system(size: code == nil ? 18 : 26, weight: .bold)); if code != nil { Text(place).soft(12) }; if !at.isEmpty { Text(at).fontWeight(.semibold) }; if let terminal { Text(terminal).soft(12).multilineTextAlignment(side == .leading ? .leading : .trailing) } }.frame(maxWidth: 120, alignment: side == .leading ? .leading : .trailing)
  }
}
private struct Line: Shape { func path(in r: CGRect) -> Path { Path { $0.move(to: CGPoint(x: r.minX, y: r.midY)); $0.addLine(to: CGPoint(x: r.maxX, y: r.midY)) } } }

/// Small pictures from the server, kept while the app is open.
@MainActor final class Shots {
  static let shared = Shots(); private let had = NSCache<NSString, Box>(); final class Box { let i: Image; init(_ i: Image) { self.i = i } }
  init() { had.countLimit = 600 }
  func get(_ h: String, _ client: Client) async -> Image? {
    if let b = had.object(forKey: h as NSString) { return b.i }
    guard let d = try? await client.data("trip/photo", ["h": h]) else { return nil }
    #if os(macOS)
    guard let n = NSImage(data: d) else { return nil }; let i = Image(nsImage: n)
    #else
    guard let n = UIImage(data: d) else { return nil }; let i = Image(uiImage: n)
    #endif
    had.setObject(Box(i), forKey: h as NSString); return i
  }
}
struct Thumb: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; let h: String; var fill = true; @State private var i: Image?
  var body: some View { ZStack { if fill { Rectangle().fill(p.lift) }; if let i { if fill { i.resizable().scaledToFill() } else { i.resizable().scaledToFit() } } else if !fill { ProgressView() } }.task(id: h) { i = await Shots.shared.get(h, app.client) } }
}
/// Every photo of a trip, a day at a time. One opens large, and swiping goes through the rest.
struct Album: View {
  let all: [J]; @State private var open: Int?
  var body: some View {
    let days = Dictionary(grouping: all.indices, by: { all[$0].day.str }).sorted { $0.key < $1.key }
    VStack(alignment: .leading, spacing: 8) {
      ForEach(days, id: \.key) { d, which in
        Text("\(Day.short(d)), \(plural(which.count, "photo"))").soft().padding(.top, 4)
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 88), spacing: 5)], spacing: 5) { ForEach(which, id: \.self) { n in
          Button { open = n } label: { Color.clear.aspectRatio(1, contentMode: .fit).overlay { Thumb(h: all[n].h.str) }.overlay(alignment: .bottomLeading) { if all[n].video.on { Image(systemName: "video.fill").font(.system(size: 11)).foregroundStyle(.white).padding(5).shadow(radius: 2) } }.clipShape(RoundedRectangle(cornerRadius: 9)) }.buttonStyle(.quiet).accessibilityLabel("Photo \(n + 1) of \(all.count)")
        } }
      }
    }.sheet(isPresented: Binding { open != nil } set: { if !$0 { open = nil } }) { Viewer(all: all, at: open ?? 0) }
  }
}
struct Viewer: View {
  @Environment(\.dismiss) private var close; let all: [J]; @State var at: Int
  var body: some View {
    VStack(spacing: 0) {
      HStack { Button("Close") { close() }.keyboardShortcut(.cancelAction); Spacer(); Text("\(Day.short(all[at].day.str)), \(at + 1) of \(all.count)").font(.system(size: 14, weight: .medium)); Spacer(); Button("Before", systemImage: "chevron.left") { step(-1) }.keyboardShortcut(.leftArrow, modifiers: []); Button("Next", systemImage: "chevron.right") { step(1) }.keyboardShortcut(.rightArrow, modifiers: []) }.labelStyle(.iconOnly).buttonStyle(.quiet).padding(16)
      Thumb(h: all[at].h.str, fill: false).frame(maxWidth: .infinity, maxHeight: .infinity).contentShape(Rectangle()).gesture(DragGesture(minimumDistance: 30).onEnded { if abs($0.translation.width) > abs($0.translation.height) { step($0.translation.width < 0 ? 1 : -1) } })
    }.foregroundStyle(.white).background(.black).frame(minWidth: 380, idealWidth: 820, minHeight: 420, idealHeight: 640)
  }
  private func step(_ n: Int) { at = (at + n + all.count) % all.count }
}

/// One note from Apple Notes, to read. Making a copy is how it is changed here.
struct AppleNoteView: View {
  @Environment(Sauron.self) private var app; let ref: Int
  var body: some View {
    Load(path: "knowledge/apple/note", query: ["ref": String(ref)]) { n in
      Sheet(title: n.title.str, under: ["Apple Notes", n.folder.text, n.at.date.map { Day.ago($0) }].compactMap { $0 }.joined(separator: " \u{b7} "), most: 860, side: {
        if let c = n.copied.int { Button("Open your copy") { app.open(.note(c)) }.buttonStyle(.pill) } else { Button("Make a copy to change here", systemImage: "square.on.square") { Task { if let r = await app.act("knowledge/apple", ["ref": ref], "Copied. The one in Apple Notes stays as it is."), let k = r.key.int { app.open(.note(k)) } } }.buttonStyle(.pill) }
      }) { Text(n["body"].text ?? "Nothing but the title.").font(.system(size: 16)).lineSpacing(5).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(18).panel() }
    }
  }
}

/// Headings, lists and bold as a web page would have them, so pasting into a document keeps them.
func asHTML(_ s: String) -> String {
  func safe(_ t: some StringProtocol) -> String { t.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;").components(separatedBy: "**").enumerated().map { $0.offset % 2 == 1 ? "<b>\($0.element)</b>" : $0.element }.joined() }
  var out = "", list = false
  for l in s.components(separatedBy: "\n") {
    let t = l.trimmingCharacters(in: .whitespaces), item = t.hasPrefix("- ") || t.hasPrefix("* "); if list, !item { out += "</ul>"; list = false }
    if item { if !list { out += "<ul>"; list = true }; out += "<li>\(safe(t.dropFirst(2)))</li>" } else if t.hasPrefix("#") { let n = min(t.prefix { $0 == "#" }.count, 4); out += "<h\(n)>\(safe(t.drop { $0 == "#" || $0 == " " }))</h\(n)>" } else if !t.isEmpty { out += "<p>\(safe(t))</p>" }
  }
  return out + (list ? "</ul>" : "")
}
@MainActor func copyFormatted(_ s: String) {
  #if os(macOS)
  NSPasteboard.general.clearContents(); NSPasteboard.general.setString(s, forType: .string); NSPasteboard.general.setString(asHTML(s), forType: .html)
  #else
  UIPasteboard.general.items = [["public.utf8-plain-text": s, "public.html": Data(asHTML(s).utf8)]]
  #endif
}
