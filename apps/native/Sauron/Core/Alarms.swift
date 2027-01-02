import AppIntents
import SwiftUI
#if os(iOS) && canImport(AlarmKit)
import AlarmKit
#endif

/// Real alarms on the iPhone, which ring through silent and Focus. Apple asks for no entitlement, only a line in Info.plist, so this works from SideStore.
/// The server says which there should be: the morning ones follow the wake-up in Home Assistant, and the rest are the owner's own. Only this phone can set them,
/// so each time the app runs it sets what is missing, takes off what was called off, and says what it has. iOS keeps them, so they ring without the app or the server.
@MainActor enum Alarms {
  struct Kept: Identifiable, Codable { let id: UUID; let at: Date; let title: String; var key: String?; var kind: String? }
  struct Wrong: LocalizedError { let errorDescription: String?; init(_ t: String) { errorDescription = t } }
  enum Leave { case none, unasked, refused, allowed }
  private static var syncing = false; private static var again = false
  static var can: Bool {
    #if os(iOS) && canImport(AlarmKit)
    if #available(iOS 26, *) { return true }
    #endif
    return false
  }
  static var leave: Leave {
    #if os(iOS) && canImport(AlarmKit)
    if #available(iOS 26, *) { switch AlarmManager.shared.authorizationState { case .authorized: return .allowed; case .denied: return .refused; default: return .unasked } }
    #endif
    return .none
  }
  private static var saved: [Kept] {
    get { UserDefaults.standard.data(forKey: "alarms").flatMap { try? JSONDecoder().decode([Kept].self, from: $0) } ?? [] }
    set { UserDefaults.standard.set(try? JSONEncoder().encode(newValue), forKey: "alarms") }
  }
  /// The morning they said they were up on, so its alarms do not come back if the server could not be told.
  private static var upOn: String { get { UserDefaults.standard.string(forKey: "upon") ?? "" } set { UserDefaults.standard.set(newValue, forKey: "upon") } }
  /// The ones iOS still has, soonest first.
  static func all() -> [Kept] {
    #if os(iOS) && canImport(AlarmKit)
    if #available(iOS 26, *), let now = try? AlarmManager.shared.alarms { let live = Set(now.map(\.id)); saved = saved.filter { live.contains($0.id) }; return saved.sorted { $0.at < $1.at } }
    #endif
    return saved.sorted { $0.at < $1.at }
  }
  static func allow() async -> Bool {
    #if os(iOS) && canImport(AlarmKit)
    if #available(iOS 26, *) { if leave == .unasked { _ = try? await AlarmManager.shared.requestAuthorization() } }
    #endif
    return leave == .allowed
  }
  private static func set(_ at: Date, _ title: String, key: String?, kind: String) async throws {
    #if os(iOS) && canImport(AlarmKit)
    if #available(iOS 26, *) {
      let stop = AlarmButton(text: "Stop", textColor: .white, systemImageName: "stop.fill"), up = AlarmButton(text: "I\u{2019}m up", textColor: .white, systemImageName: "sun.max.fill"), name = LocalizedStringResource(stringLiteral: title), id = UUID(), morning = kind == "morning"
      let alert = morning ? AlarmPresentation.Alert(title: name, stopButton: stop, secondaryButton: up, secondaryButtonBehavior: .custom) : AlarmPresentation.Alert(title: name, stopButton: stop)
      let look = AlarmAttributes<Plain>(presentation: AlarmPresentation(alert: alert), metadata: Plain(), tintColor: .orange)
      _ = try await AlarmManager.shared.schedule(id: id, configuration: .alarm(schedule: .fixed(at), attributes: look, secondaryIntent: morning ? ImUp() : nil)); saved.append(Kept(id: id, at: at, title: title, key: key, kind: kind)); return
    }
    #endif
    throw Wrong("Alarms need an iPhone with iOS 26 or later.")
  }
  static func cancel(_ k: Kept) {
    #if os(iOS) && canImport(AlarmKit)
    if #available(iOS 26, *) { try? AlarmManager.shared.cancel(id: k.id); saved.removeAll { $0.id == k.id } }
    #endif
  }
  /// Makes this phone match what the server wants. Without the server it changes nothing, so what is set still rings. One at a time: a second call waits its turn.
  @discardableResult static func sync(_ client: Client) async -> Bool {
    guard can, leave == .allowed, client.signedIn else { return false }; if syncing { again = true; return true }; syncing = true; defer { syncing = false }
    var fine = false
    repeat {
      again = false; guard let j = try? await client.get("alarms") else { return false }
      let partial = !j.ready.on && j.set_up.on, today = Day.today; var full = false
      let want = j.want.list.filter { !($0.kind.str == "morning" && $0.at.date.map(Day.write) == today && upOn == today) }, keys = Set(want.map(\.key.str))
      for k in all() where k.at > .now { if let key = k.key { if !keys.contains(key), !(partial && k.kind == "morning") { cancel(k) } } }
      let have = Set(all().compactMap(\.key))
      for w in want where !have.contains(w.key.str) { guard let at = w.at.date, at > .now else { continue }; do { try await set(at, w.title.str, key: w.key.str, kind: w.kind.str) } catch { full = true; break } } // the soonest go in first, so the ones left out are the furthest away
      fine = (try? await client.post("alarms/have", ["device": device, "name": name, "full": full, "alarms": all().filter { $0.at > .now }.map { ["at": Day.iso($0.at), "title": $0.title, "kind": $0.kind ?? "own"] as [String: Any] }])) != nil
    } while again
    return fine
  }
  /// What is left of this morning goes, and the lamp and the pushes are told to stop.
  static func up(_ client: Client) async { upOn = Day.today; for k in all() where k.kind == "morning" && Day.write(k.at) == Day.today { cancel(k) }; _ = try? await client.post("alarms/up", [:]); await sync(client) }
  private static var device: String { if let d = UserDefaults.standard.string(forKey: "device") { return d }; let d = UUID().uuidString; UserDefaults.standard.set(d, forKey: "device"); return d }
  private static var name: String {
    #if os(iOS)
    UIDevice.current.model
    #else
    "Mac"
    #endif
  }
}
#if os(iOS) && canImport(AlarmKit)
@available(iOS 26, *) nonisolated struct Plain: AlarmMetadata {}
/// The second button on a morning alarm. Stop only stops the one that is ringing.
@available(iOS 26, *) struct ImUp: LiveActivityIntent {
  static let title: LocalizedStringResource = "I\u{2019}m up"; static let isDiscoverable = false
  @MainActor func perform() async throws -> some IntentResult { await Alarms.up(Sauron.shared.client); return .result() }
}
#endif
/// For an automation in Shortcuts, so the alarms are right without opening the app.
struct UpdateAlarms: AppIntent {
  static let title: LocalizedStringResource = "Update my alarms"; static let description = IntentDescription("Sets this iPhone\u{2019}s alarms to match Sauron, without opening it.")
  @MainActor func perform() async throws -> some IntentResult & ProvidesDialog { guard await Alarms.sync(Sauron.shared.client) else { throw Fail(message: "Sauron could not be reached, or alarms are not allowed. The alarms already set will still ring.") }; let n = Alarms.all().first { $0.at > .now }; return .result(dialog: n.map { "Your next alarm is \(Day.short(Day.write($0.at))) at \(Day.time($0.at))." } ?? "No alarms are set.") }
}

/// What is being added.
struct Ringing: Identifiable { let id = UUID(); var at: Date; var title = "" }

/// Every alarm that will ring: what this iPhone has, or what the iPhone last said when looked at from a Mac.
struct AlarmsView: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; @State private var leave = Alarms.leave; @State private var changing = false; @State private var d: J = .none; @State private var busy = false; @State private var opened: Set<String> = []
  var body: some View {
    Sheet(title: "Alarms", most: 760, side: { Button("Add an alarm", systemImage: "plus") { app.ringing = Ringing(at: Calendar.current.nextDate(after: .now, matching: DateComponents(minute: 0), matchingPolicy: .nextTime) ?? .now) }.buttonStyle(.main) }) {
      state
      if let w = d.problem.text { Text("\(w) The morning cannot be shown until it is back. Alarms already on your iPhone still ring.").padding(16).frame(maxWidth: .infinity, alignment: .leading).panel(18) }
      if !d.own.list.isEmpty { Heading("Yours"); VStack(spacing: 0) { Lines(d.own.list) { a in HStack { VStack(alignment: .leading, spacing: 1) { Text(a.at.date.map { Day.time($0) } ?? "").font(.system(size: 20, weight: .semibold)); Text("\(a.at.date.map { Day.short(Day.write($0)) } ?? ""), \(a.title.str)").soft() }; Spacer(); Button("Remove") { Task { if await app.act("alarms/remove", ["id": a.id.int], "Removed.") != nil { await load() } } }.buttonStyle(.smallPill) } } }.padding(.horizontal, 16).panel() }
      let days = d.days.list.filter { $0.lamp.exists || !$0.alarms.list.isEmpty || $0.why.str != "usual" }
      if !days.isEmpty || d.settings.exists { Heading("Mornings") { if d.settings.exists { Button("Change the morning") { changing = true }.buttonStyle(.smallPill) } }; if !days.isEmpty { VStack(spacing: 0) { Lines(together(days)) { g in if g.count > 1 { several(g) } else { day(g[0]) } } }.padding(.horizontal, 16).panel() } }
      Text("These ring even on silent. Alarms in the Clock app are not here, because Apple keeps those private. For one day only, ask: \u{201c}wake me at 7:30 tomorrow\u{201d}.").soft().backed()
    }.task(id: app.turn) { await load() }.sheet(isPresented: $changing) { MorningForm(s: d.settings) { await load() } }
  }
  @ViewBuilder private var state: some View {
    let phone = d.phones.list.first
    VStack(alignment: .leading, spacing: 8) {
      if Alarms.can, leave != .allowed {
        Text(leave == .refused ? "Alarms are switched off for Sauron. Turn them on in the iPhone\u{2019}s Settings, under Apps, Sauron." : "Let Sauron set alarms on this iPhone, and it keeps the week ahead set for you.")
        if leave == .unasked { Button("Allow alarms") { Task { _ = await Alarms.allow(); leave = Alarms.leave; await load() } }.buttonStyle(.main) }
      } else if Alarms.can { let n = Alarms.all().filter { $0.at > .now }; Label(busy ? "Checking this iPhone" : phone?.behind.on == true ? "This iPhone could not be updated. Try again." : n.isEmpty ? "No alarms are set" : "This iPhone has \(plural(n.count, "alarm")) set", systemImage: phone?.behind.on == true ? "exclamationmark.triangle" : "checkmark.circle").fontWeight(.semibold); if let f = n.first { Text("Next: \(Day.short(Day.write(f.at))) at \(Day.time(f.at))").soft() } }
      else if let phone { Label(phone.behind.on ? "Your iPhone is not up to date" : "Your iPhone has all of these", systemImage: phone.behind.on ? "exclamationmark.triangle" : "checkmark.circle").fontWeight(.semibold); Text(phone.behind.on ? "Open Sauron on it to update its alarms." : "Checked \(Day.ago(phone.seen_at.date).lowercased()).").soft() }
      else { Text("No iPhone has set these yet. Open Alarms in Sauron on your iPhone, and allow alarms.") }
    }.padding(16).frame(maxWidth: .infinity, alignment: .leading).panel(18)
  }
  private func clock(_ d: Date) -> String { let c = Calendar.current.dateComponents([.hour, .minute], from: d); return String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0) }
  private func working(_ day: String) -> Bool { !(Day.read(day).map { Calendar.current.isDateInWeekend($0) } ?? false) }
  /// Weekday mornings that are the same become one. Any other day stays by itself.
  private func together(_ all: [J]) -> [[J]] {
    var out: [[J]] = [], at: [String: Int] = [:]
    for x in all {
      guard working(x.day.str), x.why.str == "usual", !x.alarms.list.isEmpty else { out.append([x]); continue }
      let key = ([x.lamp] + x.alarms.list).map { $0.date.map(clock) ?? "" }.joined(separator: " "); if let i = at[key] { out[i].append(x) } else { at[key] = out.count; out.append([x]) }
    }
    return out
  }
  private func several(_ g: [J]) -> some View {
    let days = g.compactMap { Day.read($0.day.str) }, every = d.days.list.filter { working($0.day.str) && ($0.lamp.exists || !$0.alarms.list.isEmpty || $0.why.str != "usual") }.count == g.count, times = g[0].alarms.list.compactMap(\.date), key = g[0].day.str, open = opened.contains(key)
    let who = every ? "Weekdays" : days.map { $0.formatted(.dateTime.weekday(.abbreviated)) }.joined(separator: ", "), words = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"], n = times.count, number = n < words.count ? words[n] : n.formatted(), when = n == 1 ? Day.time(times[0]) : "\(hour(times[0])) to \(hour(times[n - 1]))"
    return VStack(alignment: .leading, spacing: 10) {
      Button { withAnimation(.snappy) { if open { opened.remove(key) } else { opened.insert(key) } } } label: { HStack(alignment: .firstTextBaseline, spacing: 12) {
        Image(systemName: "alarm").foregroundStyle(p.hot).frame(width: 24)
        VStack(alignment: .leading, spacing: 2) { Text("\(who), \(when)").fontWeight(.semibold).multilineTextAlignment(.leading); Text("\(number.prefix(1).uppercased() + number.dropFirst()) alarm\(n == 1 ? "" : "s")" + (g[0].lamp.date.map { ", lamp at \(Day.time($0))" } ?? "")).soft().multilineTextAlignment(.leading) }
        Spacer(minLength: 0); Image(systemName: "chevron.down").font(.system(size: 12, weight: .semibold)).foregroundStyle(p.soft).rotationEffect(.degrees(open ? 180 : 0))
      } }.buttonStyle(.quiet).accessibilityHint(open ? "Hides each morning" : "Shows each morning")
      if open { VStack(spacing: 0) { Lines(g) { day($0) } }.padding(.leading, 12) }
    }
  }
  /// The hour and minutes, without am or pm.
  private func hour(_ d: Date) -> String { Day.time(d).filter { $0.isNumber || $0 == ":" } }
  private func day(_ x: J) -> some View {
    let n = Day.read(x.day.str).map { Calendar.current.dateComponents([.day], from: Calendar.current.startOfDay(for: .now), to: $0).day ?? 0 } ?? 0, name = n == 0 ? "Today" : n == 1 ? "Tomorrow" : Day.read(x.day.str)?.formatted(.dateTime.weekday(.wide)) ?? x.day.str, times = x.alarms.list.compactMap { $0.date.map { Day.time($0) } }
    return HStack(alignment: .firstTextBaseline, spacing: 12) { Image(systemName: x.why.str == "off" ? "moon.zzz" : "alarm").foregroundStyle(p.hot).frame(width: 24); VStack(alignment: .leading, spacing: 2) { Text(name).fontWeight(.semibold); Text(x.why.str == "off" ? "Off, just this once" : times.isEmpty ? "No alarms" : times.joined(separator: ", ")).fixedSize(horizontal: false, vertical: true); if let l = x.lamp.date { Text("Lamp at \(Day.time(l))\(x.why.str == "once" ? ", just this once" : "")").soft() } }; Spacer(minLength: 0) }
  }
  private func load() async { busy = true; if let j = try? await app.client.get("alarms") { d = j }; if Alarms.can { await Alarms.sync(app.client); if let j = try? await app.client.get("alarms") { d = j } }; leave = Alarms.leave; busy = false }
}
struct MorningForm: View {
  @Environment(Sauron.self) private var app; let s: J, then: () async -> Void
  @State private var weekdays = Date.now; @State private var weekends = Date.now; @State private var after = 10; @State private var every = 2; @State private var count = 5; @State private var weekend = true; @State private var ready = false
  var body: some View {
    Ask(title: "Every morning", ready: ready) { guard await app.act("alarms/settings", ["weekdays": write(weekdays), "weekends": write(weekends), "after": after, "every": every, "count": count, "weekend_alarm": weekend], "Changed.") != nil else { return false }; await then(); return true } content: {
      Section("The lamp comes on") { DatePicker("Weekdays", selection: $weekdays, displayedComponents: .hourAndMinute); DatePicker("Weekends", selection: $weekends, displayedComponents: .hourAndMinute) }
      Section("Then the alarms") { Stepper("First one \(plural(after, "minute")) later", value: $after, in: 0...60); Stepper("\(plural(every, "minute")) apart", value: $every, in: 1...15); Stepper(count == 0 ? "No alarms" : plural(count, "alarm"), value: $count, in: 0...10); Toggle("Weekends too", isOn: $weekend) }
    }.onAppear { guard !ready else { return }; weekdays = read(s.weekdays.str); weekends = read(s.weekends.str); after = s.after.int ?? 10; every = s.every.int ?? 2; count = s.count.int ?? 5; weekend = s.weekend_alarm.on; ready = true }
  }
  private func read(_ t: String) -> Date { let x = t.split(separator: ":").compactMap { Int($0) }; return Calendar.current.date(bySettingHour: x.first ?? 6, minute: x.last ?? 0, second: 0, of: .now) ?? .now }
  private func write(_ d: Date) -> String { let c = Calendar.current.dateComponents([.hour, .minute], from: d); return String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0) }
}
struct AlarmForm: View {
  @Environment(Sauron.self) private var app; @State var r: Ringing
  var body: some View {
    Ask(title: "Add an alarm", go: "Add", ready: r.at > .now) { if Alarms.can { _ = await Alarms.allow() }; guard await app.act("alarms/add", ["at": Day.iso(r.at), "title": r.title.trimmingCharacters(in: .whitespacesAndNewlines)], "Alarm set for \(Day.short(Day.write(r.at))) at \(Day.time(r.at)).") != nil else { return false }; await Alarms.sync(app.client); return true } content: {
      DatePicker("Rings", selection: $r.at); TextField("What for", text: $r.title)
      Section { Text(Alarms.can ? "It rings on this iPhone, through silent and Focus, even when Sauron is closed or your server is off." : "Your iPhone sets it the next time Sauron opens there.").font(.footnote).foregroundStyle(.secondary) }
    }
  }
}
