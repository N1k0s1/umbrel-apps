import SwiftUI

/// Asks the server for something, shows the last answer at once, and asks again after every change.
struct Load<Content: View>: View {
  @Environment(Sauron.self) private var app
  let path: String; var query: [String: String?] = [:]
  @ViewBuilder let content: (J) -> Content
  @State private var got: J?; @State private var wrong: String?
  private var key: String { path + query.sorted { $0.key < $1.key }.map { "|\($0.key)=\($0.value ?? "")" }.joined() }
  var body: some View {
    Group {
      if let j = got ?? app.kept[key] { content(j) }
      else if let wrong { VStack(spacing: 12) { Text(wrong).multilineTextAlignment(.center); Button("Try again") { Task { await load() } }.buttonStyle(.pill) }.frame(maxWidth: .infinity).padding(28).panel() }
      else { Waited() }
    }.task(id: "\(key)#\(app.turn)") { await load() }
      .onChange(of: key) { got = nil; wrong = nil }
  }
  private func load() async {
    let asked = key
    do { let j = try await app.client.get(path, query); guard asked == key, !Task.isCancelled else { return }; app.kept[asked] = j; got = j; wrong = nil } catch { guard !(error is CancellationError), asked == key else { return }; if app.kept[asked] == nil && got == nil { wrong = error.localizedDescription } }
  }
}

/// A page: its title, what goes beside it, and a column that never gets too wide to read.
struct Sheet<Side: View, Content: View>: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; @Environment(\.wide) private var wide
  let title: String; var under: String?; var most: CGFloat = 1240
  /// On a phone what is beside the title shrinks to its picture. Home keeps a whole row for its question instead.
  var below = false
  @ViewBuilder var side: () -> Side; @ViewBuilder var content: () -> Content
  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: wide || below ? 16 : 12) {
        let name = Text(title).font(.system(size: wide ? 40 : below ? 34 : 28, weight: .bold)).tracking(-0.8).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
        VStack(alignment: .leading, spacing: 6) {
          if below && !wide { name } else { HStack(alignment: .center, spacing: 8) { name; Spacer(minLength: wide ? 20 : 4); if wide { side() } else { side().labelStyle(.iconOnly) } }.frame(minHeight: 44) }
          if let under, !under.isEmpty { Text(under).font(.system(size: 14)).foregroundStyle(p.soft).backed() }
        }
        if below && !wide { side() }
        content()
      }.frame(maxWidth: most, alignment: .leading).padding(.horizontal, wide ? 28 : 16).padding(.top, wide ? 12 : below ? 8 : 2).padding(.bottom, 40).frame(maxWidth: .infinity)
    }.refreshable { app.turn += 1; await app.refresh() }.scrollDismissesKeyboard(.interactively).foregroundStyle(p.ink)
  }
}
extension Sheet where Side == EmptyView { init(title: String, under: String? = nil, most: CGFloat = 1240, @ViewBuilder content: @escaping () -> Content) { self.init(title: title, under: under, most: most, side: { EmptyView() }, content: content) } }

/// A field in a form. On a phone its name is the hint inside it, so that has to be readable too. A Mac puts the name beside it.
struct Words: View {
  @Environment(\.paint) private var p; let hint: String; @Binding var text: String; var axis = Axis.horizontal
  init(_ hint: String, text: Binding<String>, axis: Axis = .horizontal) { self.hint = hint; _text = text; self.axis = axis }
  #if os(iOS)
  var body: some View { TextField(hint, text: $text, prompt: Text(hint).foregroundStyle(p.soft), axis: axis) }
  #else
  var body: some View { TextField(hint, text: $text, axis: axis) }
  #endif
}
/// A box to type in. The hint inside can be read over the sunset, which the system’s own grey cannot.
struct Box: View {
  @Environment(\.paint) private var p; let hint: String; @Binding var text: String; var axis = Axis.horizontal
  init(_ hint: String, text: Binding<String>, axis: Axis = .horizontal) { self.hint = hint; _text = text; self.axis = axis }
  var body: some View { TextField(hint, text: $text, prompt: Text(hint).foregroundStyle(p.soft), axis: axis).textFieldStyle(Field()) }
}

struct Card<End: View, Content: View>: View {
  @Environment(\.paint) private var p
  let icon: String, title: String; var tall = false
  @ViewBuilder var end: () -> End; @ViewBuilder var content: () -> Content
  var body: some View {
    VStack(alignment: .leading, spacing: 13) {
      HStack(spacing: 8) { Image(systemName: icon).font(.system(size: 14, weight: .medium)); Text(title).font(.system(size: 16, weight: .semibold)); Spacer(minLength: 8); end().font(.system(size: 14, weight: .medium)).foregroundStyle(p.soft).buttonStyle(.quiet) }.zIndex(1)
      content()
    }.padding(18).frame(maxWidth: .infinity, maxHeight: tall ? .infinity : nil, alignment: .topLeading).glass()
  }
}
extension Card where End == EmptyView { init(_ icon: String, _ title: String, tall: Bool = false, @ViewBuilder content: @escaping () -> Content) { self.init(icon: icon, title: title, tall: tall, end: { EmptyView() }, content: content) } }

/// Side by side when there is room, one under the other when there is not.
struct Row<Content: View>: View { @Environment(\.wide) private var wide; @ViewBuilder var content: () -> Content; var body: some View { let l = wide ? AnyLayout(HStackLayout(alignment: .top, spacing: 16)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 14)); l { content() }.fixedSize(horizontal: false, vertical: true) } }

struct Lines<Item, Content: View>: View {
  @Environment(\.paint) private var p
  let items: [Item]; var pad: CGFloat = 10; @ViewBuilder let row: (Item) -> Content
  init(_ items: [Item], pad: CGFloat = 10, @ViewBuilder row: @escaping (Item) -> Content) { self.items = items; self.pad = pad; self.row = row }
  var body: some View { VStack(alignment: .leading, spacing: 0) { ForEach(Array(items.enumerated()), id: \.offset) { i, x in if i > 0 { Rectangle().fill(p.line).frame(height: 1) }; row(x).padding(.vertical, pad).frame(maxWidth: .infinity, alignment: .leading) } } }
}

/// Which account something is in.
struct Account: View { let name: String; init(_ n: String) { name = n }; var body: some View { Text(name).font(.system(size: 12, weight: .semibold)).foregroundStyle(.white).lineLimit(1).padding(.horizontal, 9).padding(.vertical, 3).background(Capsule().fill(hue(name))) } }

/// Someone's picture, or a face made from their name.
struct Face: View {
  @Environment(Sauron.self) private var app
  let id: Int?, name: String; var size: CGFloat = 38
  @State private var picture: Image?; @State private var of: String?
  private var want: String? { id.flatMap { app.faces[String($0)].text } }
  var body: some View {
    ZStack {
      let hue = Double(name.unicodeScalars.reduce(0) { ($0 &* 31 &+ Int($1.value)) % 360 }) / 360
      Circle().fill(Color(hue: hue, saturation: 0.42, brightness: 0.62))
      Text(initials).font(.system(size: size * 0.38, weight: .semibold)).foregroundStyle(.white)
      if let picture { picture.resizable().scaledToFill().frame(width: size, height: size).clipShape(Circle()) }
    }.frame(width: size, height: size).accessibilityHidden(true)
      .task(id: want) { guard let want else { picture = nil; of = nil; return }; guard want != of else { return }; if let i = await Pictures.shared.get(want, app.client) { picture = i; of = want } }
  }
  private var initials: String { let w = name.split(separator: " ").filter { $0.first?.isLetter == true || $0.first?.isNumber == true }; return ((w.first?.prefix(1) ?? "?") + (w.count > 1 ? w.last!.prefix(1) : "")).uppercased() }
}
@MainActor final class Pictures {
  static let shared = Pictures(); private var had: [String: Image] = [:]
  func get(_ of: String, _ client: Client) async -> Image? {
    if let i = had[of] { return i }
    guard let d = try? await client.data("face", ["of": of]) else { return nil }
    #if os(macOS)
    guard let n = NSImage(data: d) else { return nil }; let i = Image(nsImage: n)
    #else
    guard let n = UIImage(data: d) else { return nil }; let i = Image(uiImage: n)
    #endif
    had[of] = i; return i
  }
}

struct Tick: View {
  @Environment(\.paint) private var p; let on: Bool; let label: String; let act: () -> Void
  var body: some View { Button(action: act) { Image(systemName: on ? "checkmark.circle.fill" : "circle").font(.system(size: 22, weight: .regular)).foregroundStyle(on ? p.ok : p.soft).frame(width: 34, height: 34) }.buttonStyle(.quiet).accessibilityLabel(label).accessibilityAddTraits(on ? .isSelected : []) }
}
/// Changes which view of a page is showing. The room above and below is for fingers, and takes no space.
struct Seg<V: Hashable>: View {
  let all: [(V, String)]; @Binding var on: V
  var body: some View { Sideways { ForEach(all, id: \.0) { v, t in Button(t) { on = v }.buttonStyle(Pill(on: on == v, small: true)).accessibilityAddTraits(on == v ? .isSelected : []) } } }
}
/// Shows only some of what is on a page.
struct Filters<V: Hashable>: View {
  let all: [(V, String)]; @Binding var on: V
  var body: some View { Sideways { ForEach(all, id: \.0) { v, t in Button(t) { on = v }.buttonStyle(Chip(on: on == v)).accessibilityAddTraits(on == v ? .isSelected : []) } } }
}
struct Sideways<Content: View>: View { @ViewBuilder let content: () -> Content; var body: some View { ScrollView(.horizontal) { HStack(spacing: 6) { content() }.padding(.vertical, 5).padding(.horizontal, 1) }.scrollIndicators(.hidden).padding(.vertical, -5) } }
/// One button for every filter on a page, which says what is on.
struct FilterMenu<Content: View>: View {
  let says: String, on: Bool; @ViewBuilder let content: () -> Content
  var body: some View { Menu(content: content) { Label(says, systemImage: "line.3.horizontal.decrease") }.menuStyle(.button).buttonStyle(Chip(on: on)).menuIndicator(.hidden).fixedSize().accessibilityLabel(says == "Filter" ? says : "Filter: \(says)") }
}
/// The rest of what can be done to something.
struct More<Content: View>: View {
  let label: String; var bare = false; @ViewBuilder let content: () -> Content
  init(_ label: String, bare: Bool = false, @ViewBuilder content: @escaping () -> Content) { self.label = label; self.bare = bare; self.content = content }
  var body: some View { let m = Menu(content: content) { Image(systemName: "ellipsis").frame(width: 20, height: 20) }.menuStyle(.button).menuIndicator(.hidden).accessibilityLabel(label); if bare { m } else { m.buttonStyle(.pill).fixedSize() } }
}
struct Bar: View { @Environment(\.paint) private var p; let part: Double; var colour: Color?; var body: some View { GeometryReader { g in Capsule().fill(p.track).overlay(alignment: .leading) { Capsule().fill(colour ?? p.steps).frame(width: g.size.width * max(0, min(1, part))) } }.frame(height: 6) } }
struct Empty: View { let text: String; init(_ t: String) { text = t }; var body: some View { Text(text).multilineTextAlignment(.center).soft(16).frame(maxWidth: .infinity).padding(.vertical, 24) } }
/// Lines where the words will be, so a page keeps its shape while it waits.
struct Waited: View {
  @Environment(\.paint) private var p; @State private var dim = false
  var body: some View {
    VStack(alignment: .leading, spacing: 16) { ForEach([0.7, 0.9, 0.5], id: \.self) { w in VStack(alignment: .leading, spacing: 8) { Capsule().fill(p.track).frame(height: 12).containerRelativeFrame(.horizontal, alignment: .leading) { n, _ in min(n * 0.5, 320) * w }; Capsule().fill(p.lift).frame(height: 10).containerRelativeFrame(.horizontal, alignment: .leading) { n, _ in min(n * 0.6, 420) * w } } } }
      .padding(.vertical, 14).frame(maxWidth: .infinity, alignment: .leading).opacity(dim ? 0.45 : 1).animation(.easeInOut(duration: 0.8).repeatForever(), value: dim).onAppear { dim = true }.accessibilityElement(children: .ignore).accessibilityLabel("Loading")
  }
}
/// A way to put the keyboard away, above it.
struct Done: ToolbarContent { let act: () -> Void; var body: some ToolbarContent {
  #if os(iOS)
  ToolbarItemGroup(placement: .keyboard) { Spacer(); Button("Done", action: act).fontWeight(.semibold) }
  #else
  ToolbarItemGroup { EmptyView() }
  #endif
} }
@MainActor func hideKeyboard() {
  #if os(iOS)
  UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
  #endif
}
struct Tag: View { @Environment(\.paint) private var p; let text: String; var body: some View { Text(text).font(.system(size: 14)).padding(.horizontal, 10).padding(.vertical, 3).background(Capsule().fill(p.lift)) } }
/// A section’s name, and what changes that section, if anything does.
struct Heading<End: View>: View {
  let text: String; @ViewBuilder var end: () -> End
  init(_ t: String, @ViewBuilder end: @escaping () -> End) { text = t; self.end = end }
  var body: some View { HStack { Text(text).font(.system(size: 16, weight: .semibold)).padding(.horizontal, 14).padding(.vertical, 6).panel(99).accessibilityAddTraits(.isHeader); Spacer(minLength: 8); end() }.padding(.top, 8) }
}
extension Heading where End == EmptyView { init(_ t: String) { self.init(t) { EmptyView() } } }

/// Wraps like words do.
struct Flow: Layout {
  var gap: CGFloat = 7
  private func place(_ width: CGFloat, _ subs: Subviews) -> ([CGPoint], CGSize) {
    var at = CGPoint.zero, tall: CGFloat = 0, out: [CGPoint] = [], most: CGFloat = 0
    for s in subs { let z = s.sizeThatFits(ProposedViewSize(width: width, height: nil)); if at.x > 0, at.x + z.width > width { at = CGPoint(x: 0, y: at.y + tall + gap); tall = 0 }; out.append(at); at.x += z.width + gap; tall = max(tall, z.height); most = max(most, at.x - gap) }
    return (out, CGSize(width: most, height: at.y + tall))
  }
  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize { place(proposal.width ?? .infinity, subviews).1 }
  func placeSubviews(in b: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) { for (s, p) in zip(subviews, place(b.width, subviews).0) { s.place(at: CGPoint(x: b.minX + p.x, y: b.minY + p.y), proposal: ProposedViewSize(width: b.width, height: nil)) } }
}

/// A window for changing something: fields, then Cancel and the thing to do.
struct Ask<Content: View>: View {
  @Environment(\.dismiss) private var close; @Environment(\.paint) private var p
  let title: String; var go = "Save"; var ready = true; var remove: (() -> Void)?; let act: () async -> Bool; @ViewBuilder let content: () -> Content
  @State private var busy = false
  var body: some View {
    NavigationStack {
      Form { content(); if let remove { Section { Button("Remove", role: .destructive) { remove(); close() } } } }.formStyle(.grouped).navigationTitle(title)
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { close() } }; ToolbarItem(placement: .confirmationAction) { Button(go) { busy = true; Task { if await act() { close() }; busy = false } }.disabled(!ready || busy) } }
    }.frame(minWidth: 380, idealWidth: 460, minHeight: 340, idealHeight: 440).preferredColorScheme(p.dark ? .dark : .light).tint(p.hot)
  }
}
