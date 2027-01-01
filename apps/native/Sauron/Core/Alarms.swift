import SwiftUI
#if os(iOS) && canImport(AlarmKit)
import AlarmKit
#endif

/// Real alarms on the iPhone, which ring through silent and Focus. Apple asks for no entitlement, only a line in Info.plist, so this works from SideStore.
/// An alarm is kept by iOS, not by Sauron, so it rings without the server. What it is for is kept here, because iOS only gives back its id.
@MainActor enum Alarms {
  struct Kept: Identifiable, Codable { let id: UUID; let at: Date; let title: String }
  static var can: Bool {
    #if os(iOS) && canImport(AlarmKit)
    if #available(iOS 26, *) { return true }
    #endif
    return false
  }
  private static var saved: [Kept] {
    get { (UserDefaults.standard.data(forKey: "alarms")).flatMap { try? JSONDecoder().decode([Kept].self, from: $0) } ?? [] }
    set { UserDefaults.standard.set(try? JSONEncoder().encode(newValue), forKey: "alarms") }
  }
  /// The ones iOS still has, soonest first.
  static func all() -> [Kept] {
    #if os(iOS) && canImport(AlarmKit)
    if #available(iOS 26, *) { let live = Set(((try? AlarmManager.shared.alarms) ?? []).map(\.id)); saved = saved.filter { live.contains($0.id) }; return saved.sorted { $0.at < $1.at } }
    #endif
    return []
  }
  static func set(_ at: Date, _ title: String) async throws {
    guard at > .now else { throw Wrong("That time has passed.") }
    #if os(iOS) && canImport(AlarmKit)
    if #available(iOS 26, *) {
      let m = AlarmManager.shared
      if m.authorizationState == .notDetermined { _ = try await m.requestAuthorization() }
      guard m.authorizationState == .authorized else { throw Wrong("Allow alarms for Sauron in the iPhone\u{2019}s Settings, under Apps.") }
      let name = title.isEmpty ? "Sauron" : title, stop = AlarmButton(text: "Stop", textColor: .white, systemImageName: "stop.fill"), alert = AlarmPresentation.Alert(title: LocalizedStringResource(stringLiteral: name), stopButton: stop), id = UUID()
      _ = try await m.schedule(id: id, configuration: .alarm(schedule: .fixed(at), attributes: AlarmAttributes<Plain>(presentation: AlarmPresentation(alert: alert), metadata: Plain(), tintColor: .orange)))
      saved.append(Kept(id: id, at: at, title: name)); return
    }
    #endif
    throw Wrong("Alarms need an iPhone with iOS 26 or later.")
  }
  static func cancel(_ k: Kept) throws {
    #if os(iOS) && canImport(AlarmKit)
    if #available(iOS 26, *) { try AlarmManager.shared.cancel(id: k.id); saved.removeAll { $0.id == k.id } }
    #endif
  }
  struct Wrong: LocalizedError { let errorDescription: String?; init(_ t: String) { errorDescription = t } }
}
#if os(iOS) && canImport(AlarmKit)
@available(iOS 26, *) nonisolated struct Plain: AlarmMetadata {}
#endif

/// What is being set: from Settings, or from something Ask offered.
struct Ringing: Identifiable { let id = UUID(); var at: Date; var title = "" }

struct AlarmCard: View {
  @Environment(Sauron.self) private var app; @State private var all: [Alarms.Kept] = []
  var body: some View {
    if Alarms.can { Card("alarm", "Alarms") {
      if all.isEmpty { Text("None set. These ring like the Clock app, even on silent.").soft(14) }
      ForEach(all) { k in HStack { VStack(alignment: .leading, spacing: 1) { Text(Day.time(k.at)).fontWeight(.semibold); Text("\(Day.short(Day.write(k.at))), \(k.title)").soft(13) }; Spacer(); Button("Remove") { do { try Alarms.cancel(k); all = Alarms.all() } catch { app.fail(error) } }.buttonStyle(.smallPill) } }
      Button("Add an alarm") { app.ringing = Ringing(at: Calendar.current.nextDate(after: .now, matching: DateComponents(hour: 7, minute: 0), matchingPolicy: .nextTime) ?? .now) }.buttonStyle(.smallPill)
    }.onAppear { all = Alarms.all() }.onChange(of: app.turn) { all = Alarms.all() } }
  }
}
struct AlarmForm: View {
  @Environment(Sauron.self) private var app; @State var r: Ringing
  var body: some View {
    Ask(title: "Set an alarm", go: "Set", ready: r.at > .now) { do { try await Alarms.set(r.at, r.title.trimmingCharacters(in: .whitespacesAndNewlines)); app.turn += 1; app.say("Alarm set for \(Day.short(Day.write(r.at))) at \(Day.time(r.at))."); return true } catch { app.fail(error); return false } } content: {
      DatePicker("Rings", selection: $r.at); TextField("What for", text: $r.title)
      Section { Text("It rings on this iPhone, through silent and Focus, even when Sauron is closed or your server is off.").font(.footnote).foregroundStyle(.secondary) }
    }
  }
}
