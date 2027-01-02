import SwiftUI

enum Page: String, CaseIterable, Identifiable, Hashable {
  case home, briefing, ask, inbox, calendar, alarms, people, touch, events, reminders, replies, goals, training, journal, notes, money, trips, map, year, saved, report, links, search, settings
  var id: Self { self }
  /// Events are the list view of the calendar. The name stays, so older links still open it.
  static let shown = allCases.filter { $0 != .events }
  var name: String { switch self { case .touch: "Keep in touch"; case .replies: "Needs reply"; case .saved: "Saved posts"; case .report: "Monthly report"; case .year: "Your year"; default: rawValue.prefix(1).uppercased() + rawValue.dropFirst() } }
  var icon: String {
    switch self {
    case .home: "house"; case .briefing: "sun.horizon"; case .ask: "bubble.left.and.text.bubble.right"; case .people: "person.2"; case .touch: "arrow.trianglehead.2.clockwise"; case .inbox: "tray"; case .calendar: "calendar"; case .alarms: "alarm"; case .events: "calendar.day.timeline.left"; case .reminders: "checkmark.circle"; case .replies: "arrowshape.turn.up.left"
    case .goals: "chart.line.uptrend.xyaxis"; case .training: Icon.training; case .journal: "book.closed"; case .notes: "note.text"; case .money: "creditcard"; case .trips: Icon.trip; case .map: "map"; case .year: "sparkles.rectangle.stack"; case .saved: "bookmark"; case .report: "doc.text"; case .links: "link"; case .search: "magnifyingglass"; case .settings: "gearshape"
    }
  }
}
enum Route: Hashable { case page(Page), person(Int), event(Int), days(String), note(Int), chat(Int, String), email(Int), journal(String), trip(String), apple(Int), mail(J), settings }
struct Toast: Identifiable, Equatable { let id = UUID(); let text: String; var undo: Int?; var bad = false; var sending: String? }

/// Everything the pages share.
@MainActor @Observable final class Sauron {
  let client = Client()
  var page: Page = .home
  var paths: [Page: [Route]] = [:]
  var toast: Toast?
  var counts: J = .none
  /// Unread emails in the inbox, from every account.
  var mail = 0
  var areas: [J] = []
  var faces: J = .none
  var finding = false
  var outline = false
  var question: String?
  /// What is open over the page: an email being written, an event being planned, an account to be allowed.
  var drafting: Draft?
  var planning: Plan?
  var ringing: Ringing?
  var allowing: Named?
  var senders: [J] = []
  @ObservationIgnored var unsent: (id: String, draft: Draft)?
  /// Goes up with every change, so whatever is on screen asks again.
  var turn = 0
  /// The last answer for each page, so going back shows something at once.
  @ObservationIgnored var kept: [String: J] = [:]
  /// Whether there is a bar of tabs along the bottom. There, Settings is one step into More.
  @ObservationIgnored var tabbed = false
  /// The pages and people opened last, newest first, for Go to anything.
  @ObservationIgnored private(set) var lately: [String] = UserDefaults.standard.stringArray(forKey: "lately") ?? []
  func been(_ what: String) { let id = what.split(separator: "\n").first ?? ""; lately = Array(([what] + lately.filter { $0.split(separator: "\n").first != id }).prefix(8)); UserDefaults.standard.set(lately, forKey: "lately") }

  func say(_ text: String, undo: Int? = nil) { toast = Toast(text: text, undo: undo) }
  func fail(_ e: Error) { if e is CancellationError { return }; toast = Toast(text: e.localizedDescription, bad: true) }

  /// Makes a change, says so with a way back, and refreshes what is showing.
  func act(_ path: String, _ body: [String: Any?], _ done: String? = nil) async -> J? {
    do { let r = try await client.post(path, body); turn += 1; if let done { say(done, undo: r.id.int) }; await refresh(); if path.hasPrefix("ask/save") { await Alarms.sync(client) }; return r } catch { fail(error); return nil }
  }
  func `do`(_ path: String, _ body: [String: Any?], _ done: String? = nil) { Task { _ = await act(path, body, done) } }
  func undo(_ id: Int) { Task { do { try await client.post("undo", ["id": id]); turn += 1; say("Undone."); await refresh(); await Alarms.sync(client) } catch { fail(error) } } }
  func refresh() async {
    async let c = try? client.get("counts"); async let f = try? client.get("faces/who"); async let m = try? client.get("inbox/accounts")
    if let c = await c { counts = c }; if let f = await f { faces = f }; if let m = await m { mail = m.accounts.list.reduce(0) { $0 + ($1.unread.int ?? 0) } }
    if areas.isEmpty, let a = try? await client.get("areas") { areas = a.list }
  }

  func go(_ x: Page) { let p = x == .events ? .calendar : x; if x == .events { UserDefaults.standard.set("list", forKey: "calview") }; page = p; paths[p] = p == .settings && tabbed ? [.settings] : []; if p != .home { been("page:" + p.rawValue) } }
  func open(_ r: Route) {
    if case .page(let p) = r { return go(p) }
    paths[holder, default: []].append(r)
  }
  /// The tab a new page is pushed onto. On a phone the pages without a tab live under More, which is .settings.
  var holder: Page { page }
  func path(_ p: Page) -> Binding<[Route]> { Binding { self.paths[p] ?? [] } set: { self.paths[p] = $0 } }

  /// Opens an address the way the pages write them, such as /people/12 or /journal?outline=1. Also sauron://open/briefing.
  func open(address: String) {
    guard let c = URLComponents(string: address) else { return }
    let q = Dictionary((c.queryItems ?? []).map { ($0.name, $0.value ?? "") }) { a, _ in a }, parts = c.path.split(separator: "/").map(String.init)
    switch parts.first {
    case nil: go(.home)
    case "people": if parts.count > 1, let id = Int(parts[1]) { open(.person(id)) } else { go(.people) }
    case "journal": outline = q["outline"] != nil; if let d = q["day"] { open(.journal(d)) } else { go(.journal) }
    case "knowledge": go(.notes)
    case "days": open(.days(q["what"] ?? "sleep"))
    case let p?: go(Page(rawValue: p) ?? .home)
    }
  }
}
