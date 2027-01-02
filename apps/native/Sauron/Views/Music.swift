import SwiftUI

/// What is on the speakers at home. The pages that show it ask again every few seconds while they are open.
@MainActor @Observable final class Speakers {
  static let shared = Speakers()
  struct Now { var k: J; var playing: Bool; var at: Double?; var volume: Double; var muted: Bool; var seen = Date.now }
  var all: [String: Now] = [:]; @ObservationIgnored private var hold: [String: Date] = [:]; @ObservationIgnored private var asked = Date.distantPast
  func look(_ client: Client, force: Bool = false) async {
    guard force || Date.now.timeIntervalSince(asked) > 3 else { return }; asked = .now; guard let j = try? await client.get("music") else { return }
    for k in j.speakers.list { let name = k["on"].str; if let h = hold[name], h > .now { continue }; let s = k.state.str; if ["playing", "paused"].contains(s) { all[name] = Now(k: k, playing: s == "playing", at: k.at.num, volume: k.volume.num ?? 0, muted: k.muted.on) } else { all[name] = nil } }
  }
  /// Shows the change at once. Home Assistant can take a moment to say the same.
  func press(_ name: String, _ what: String, _ to: Any? = nil, _ app: Sauron, _ change: (inout Now) -> Void = { _ in }) {
    if var n = all[name] { change(&n); all[name] = n }; hold[name] = .now + 0.9
    Task { do { try await app.client.post("music/do", ["on": name, "do": what, "to": to]) } catch { app.fail(error) }; try? await Task.sleep(for: .seconds(1)); hold[name] = nil; await look(app.client, force: true) }
  }
}

/// Players for these speakers. With nothing on any of them, the rest is there instead.
struct Players<Rest: View>: View {
  @Environment(Sauron.self) private var app; let names: [String]; @ViewBuilder let rest: Rest; private var speakers: Speakers { .shared }
  var body: some View {
    let on = names.filter { speakers.all[$0] != nil }
    VStack(spacing: 10) { if on.isEmpty { rest } else { ForEach(on, id: \.self) { Player(name: $0) } } }
      .task { await speakers.look(app.client, force: true); while !Task.isCancelled { try? await Task.sleep(for: .seconds(4)); await speakers.look(app.client) } }
  }
}

struct Player: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; let name: String
  @State private var art: Image?; @State private var seeking: Double?; @State private var volume: Double?; private var speakers: Speakers { .shared }
  private func clock(_ s: Double) -> String { let n = Int(max(0, s)); return "\(n / 60):" + String(format: "%02d", n % 60) }
  var body: some View {
    if let n = speakers.all[name] {
      let k = n.k, title = k.title.text ?? "Music"
      VStack(spacing: 14) {
        HStack(spacing: 14) {
          ZStack { RoundedRectangle(cornerRadius: 14).fill(p.lift); if let art { art.resizable().scaledToFill() } else { Image(systemName: "music.note").font(.system(size: 30)).foregroundStyle(p.soft) } }
            .frame(width: 92, height: 92).clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous)).shadow(color: .black.opacity(0.3), radius: 10, y: 6).scaleEffect(n.playing ? 1 : 0.94).animation(.spring(duration: 0.3), value: n.playing).accessibilityHidden(true)
          VStack(alignment: .leading, spacing: 3) {
            Label(name, systemImage: "hifispeaker.fill").font(.system(size: 13, weight: .semibold)).foregroundStyle(p.hot)
            Text(title).font(.system(size: 19, weight: .bold)).lineLimit(2); if let by = k.by.text { Text(by).soft(15).lineLimit(1) }; if let a = k.album.text, a != title { Text(a).soft(13).lineLimit(1) }
          }.frame(maxWidth: .infinity, alignment: .leading)
        }
        if let length = k.length.num, length > 0, let at = n.at {
          TimelineView(.periodic(from: .now, by: 1)) { c in
            let now = seeking ?? min(length, at + (n.playing ? max(0, c.date.timeIntervalSince(n.seen)) : 0))
            HStack(spacing: 10) { Text(clock(now)).frame(width: 38, alignment: .leading)
              Slider(value: Binding { now } set: { seeking = $0 }, in: 0...length) { Text("Place in the song") } onEditingChanged: { on in if !on, let to = seeking { speakers.press(name, "seek", to.rounded(), app) { $0.at = to; $0.seen = .now }; seeking = nil } }.labelsHidden().disabled(!k.can.seek.on).accessibilityValue("\(clock(now)) of \(clock(length))")
              Text(clock(length)).frame(width: 38, alignment: .trailing) }.font(.system(size: 12).monospacedDigit()).foregroundStyle(p.soft)
          }
        }
        HStack(spacing: 26) {
          key("backward.fill", "Previous song", k.can.back.on) { speakers.press(name, "back", nil, app) }
          Button { let play = !n.playing, at = n.at.map { $0 + (n.playing ? Date.now.timeIntervalSince(n.seen) : 0) }; speakers.press(name, play ? "play" : "pause", nil, app) { $0.playing = play; $0.at = at; $0.seen = .now } } label: { Image(systemName: n.playing ? "pause.fill" : "play.fill").font(.system(size: 24)).contentTransition(.symbolEffect(.replace)).foregroundStyle(p.hotInk).frame(width: 58, height: 58).background(Circle().fill(p.hot)).contentShape(Circle()) }.buttonStyle(.plain).accessibilityLabel(n.playing ? "Pause" : "Play")
          key("forward.fill", "Next song", k.can.next.on) { speakers.press(name, "next", nil, app) }
        }.frame(maxWidth: .infinity)
        if k.can.volume.on, k.volume.exists {
          HStack(spacing: 10) {
            Button { let m = !n.muted; speakers.press(name, "mute", m, app) { $0.muted = m } } label: { Image(systemName: n.muted ? "speaker.slash.fill" : "speaker.fill").frame(width: 34, height: 34).contentShape(Rectangle()) }.buttonStyle(.plain).accessibilityLabel(n.muted ? "Unmute" : "Mute")
            Slider(value: Binding { volume ?? n.volume } set: { volume = $0 }, in: 0...100) { Text("Volume") } onEditingChanged: { on in if !on, let to = volume { speakers.press(name, "volume", to.rounded(), app) { $0.volume = to }; volume = nil } }.labelsHidden()
            Image(systemName: "speaker.wave.3.fill").accessibilityHidden(true)
          }.font(.system(size: 14)).foregroundStyle(p.soft)
        }
      }.padding(16).tint(p.hot).background { ZStack { p.lift; if let art { art.resizable().scaledToFill().blur(radius: 34).saturation(1.4).opacity(0.34) } } }.clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .accessibilityElement(children: .contain).accessibilityLabel("Playing on \(name)")
        .task(id: k.art.str) { if let a = k.art.text { let i = await Covers.shared.get(a, app.client); if !Task.isCancelled { art = i } } else { art = nil } }
    }
  }
  private func key(_ pic: String, _ label: String, _ can: Bool, _ act: @escaping () -> Void) -> some View { Button(action: act) { Image(systemName: pic).font(.system(size: 22)).frame(width: 48, height: 48).contentShape(Rectangle()) }.buttonStyle(.plain).disabled(!can).opacity(can ? 1 : 0.35).accessibilityLabel(label) }
}

@MainActor final class Covers {
  static let shared = Covers(); private var had: [String: Image] = [:]
  func get(_ art: String, _ client: Client) async -> Image? {
    if let i = had[art] { return i }; guard let u = URLComponents(string: art), let d = try? await client.data(u.path, Dictionary(uniqueKeysWithValues: (u.queryItems ?? []).map { ($0.name, $0.value?.replacingOccurrences(of: "+", with: " ")) })) else { return nil }
    #if os(macOS)
    guard let n = NSImage(data: d) else { return nil }; let i = Image(nsImage: n)
    #else
    guard let n = UIImage(data: d) else { return nil }; let i = Image(uiImage: n)
    #endif
    if had.count > 40 { had = [:] }; had[art] = i; return i
  }
}
