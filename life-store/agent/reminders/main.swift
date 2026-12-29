// Life Store Reminders. Keeps Apple Reminders and the store the same, through Apple's own Reminders access.
//
//   (no arguments)   keep in step (what launchd runs)
//   once             one round, then stop
//   list <file>      write what it can see to a file, and change nothing
//
// It is an app of its own because macOS ties permissions to an exact build. Adding this to the agent
// would have made macOS forget the agent's Full Disk Access.
import EventKit
import Foundation

nonisolated(unsafe) let store = EKEventStore()
let home = FileManager.default.homeDirectoryForCurrentUser
let folder = ProcessInfo.processInfo.environment["LIFE_AGENT_DIR"].map { URL(fileURLWithPath: $0) } ?? home.appendingPathComponent("Library/Application Support/LifeStore")
let configFile = folder.appendingPathComponent("config.json")

func log(_ s: String) { print(ISO8601DateFormatter().string(from: Date()), s); fflush(stdout) }
struct Problem: Error { let text: String; init(_ t: String) { text = t } }
func words(_ e: Error) -> String { (e as? Problem)?.text ?? e.localizedDescription }

// MARK: Dates. A day on its own is "2026-12-31". A day with a time is a moment, "2026-12-31T04:00:00.000Z".

nonisolated(unsafe) let stamp: ISO8601DateFormatter = { let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]; return f }()
func dueText(_ c: DateComponents?) -> String? {
  guard let c, let y = c.year, let m = c.month, let d = c.day else { return nil }
  if c.hour == nil { return String(format: "%04d-%02d-%02d", y, m, d) }
  var cal = Calendar(identifier: .gregorian); cal.timeZone = c.timeZone ?? .current
  return cal.date(from: c).map(stamp.string)
}
func dueParts(_ s: String) throws -> DateComponents {
  let cal = Calendar(identifier: .gregorian), day = s.split(separator: "-").compactMap { Int($0) }
  if s.count == 10, day.count == 3 { return DateComponents(calendar: cal, year: day[0], month: day[1], day: day[2]) }
  guard let at = stamp.date(from: s) else { throw Problem("That date could not be read.") }
  var c = cal.dateComponents([.year, .month, .day, .hour, .minute], from: at); c.calendar = cal; c.timeZone = .current
  return c
}

// MARK: Reading

func payload(_ r: EKReminder) -> [String: Any] {
  var p: [String: Any] = ["title": r.title ?? "", "done": r.isCompleted, "list": r.calendar?.title ?? "", "repeats": r.hasRecurrenceRules]
  p["note"] = r.notes; p["due"] = dueText(r.dueDateComponents)
  p["done_at"] = r.completionDate.map(stamp.string); p["created"] = r.creationDate.map(stamp.string); p["modified"] = r.lastModifiedDate.map(stamp.string)
  return p
}
func fetchAll() async -> [EKReminder] {
  await withCheckedContinuation { done in store.fetchReminders(matching: store.predicateForReminders(in: nil)) { done.resume(returning: $0 ?? []) } }
}
func allowed() async throws {
  if EKEventStore.authorizationStatus(for: .reminder) == .fullAccess { return }
  if try await store.requestFullAccessToReminders() { return }
  throw Problem("macOS has not given Life Store Reminders access to Reminders (Privacy and Security, Reminders)")
}

// MARK: Making changes

func setDue(_ r: EKReminder, _ due: String?) throws {
  // Without an alarm at that moment, the phone shows the time but never alerts. Alarms for a place are left alone.
  for a in r.alarms ?? [] where a.absoluteDate != nil { r.removeAlarm(a) }
  r.dueDateComponents = try due.map(dueParts)
  if let due, let at = stamp.date(from: due) { r.addAlarm(EKAlarm(absoluteDate: at)) }
}
func set(_ r: EKReminder, _ fields: [String: Any]) throws {
  if let v = fields["title"] as? String { r.title = v }
  if let v = fields["note"] { r.notes = v as? String }
  if let v = fields["due"] { try setDue(r, v as? String) }
  if let v = fields["done"] as? Bool { r.isCompleted = v }
}
func list(named name: String) throws -> EKCalendar {
  if let c = store.calendars(for: .reminder).first(where: { $0.title == name && $0.allowsContentModifications }) { return c }
  guard let source = store.defaultCalendarForNewReminders()?.source else { throw Problem("There is no Reminders account to add a list to.") }
  let c = EKCalendar(for: .reminder, eventStore: store)
  c.title = name; c.source = source
  try store.saveCalendar(c, commit: true)
  return c
}
func same(_ a: Any?, _ b: Any?) -> Bool {
  let x = a is NSNull ? nil : a as? NSObject, y = b is NSNull ? nil : b as? NSObject
  return x == y
}
/// Makes one change and says what happened: done, lost (the phone changed the same thing later) or failed.
func make(_ c: [String: Any]) async -> [String: Any] {
  var out: [String: Any] = ["id": c["id"] ?? 0]
  do {
    let fields = c["fields"] as? [String: Any] ?? [:], asked = (c["at"] as? String).flatMap(stamp.date) ?? .distantFuture
    if c["op"] as? String == "create" {
      let title = fields["title"] as? String ?? "", name = fields["list"] as? String ?? "Life Store"
      // If this was made last time but the answer never got through, it is already here.
      if let r = await fetchAll().first(where: { $0.title == title && $0.calendar?.title == name && ($0.creationDate ?? .distantPast) > asked }) {
        out["reminder"] = r.calendarItemIdentifier; out["status"] = "done"; return out
      }
      let r = EKReminder(eventStore: store)
      r.calendar = try list(named: name)
      try set(r, fields)
      try store.save(r, commit: true)
      out["reminder"] = r.calendarItemIdentifier
    } else {
      let id = c["reminder"] as? String ?? "", was = c["was"] as? [String: Any] ?? [:]
      guard let r = store.calendarItem(withIdentifier: id) as? EKReminder else { throw Problem("That reminder is no longer in Apple Reminders.") }
      out["reminder"] = id
      let now = payload(r)
      let clash = fields.keys.contains { !same(now[$0], was[$0]) && !same(now[$0], fields[$0]) }
      if clash, (r.lastModifiedDate ?? .distantPast) > asked { out["status"] = "lost"; return out }
      try set(r, fields)
      try store.save(r, commit: true)
    }
    out["status"] = "done"
  } catch { store.reset(); out["status"] = "failed"; out["error"] = words(error) }
  return out
}

// MARK: Talking to the store

struct Config { let url: URL, token: String, device: String }
func readConfig() throws -> Config {
  guard let j = try JSONSerialization.jsonObject(with: Data(contentsOf: configFile)) as? [String: Any], let u = j["url"] as? String, let token = j["token"] as? String,
        let url = URL(string: (u.hasSuffix("/") ? String(u.dropLast()) : u) + "/ingest/v1/reminders") else { throw Problem("The agent's config.json could not be read.") }
  return Config(url: url, token: token, device: j["device"] as? String ?? "mac")
}
func send(_ config: Config, _ body: [String: Any]) async throws -> [[String: Any]] {
  var q = URLRequest(url: config.url, timeoutInterval: 60)
  q.httpMethod = "POST"
  q.setValue("Bearer \(config.token)", forHTTPHeaderField: "authorization"); q.setValue("application/json", forHTTPHeaderField: "content-type")
  q.httpBody = try JSONSerialization.data(withJSONObject: body.merging(["device": config.device]) { a, _ in a })
  let (data, res) = try await URLSession.shared.data(for: q)
  let code = (res as? HTTPURLResponse)?.statusCode ?? 0
  guard code == 200 else { throw Problem("The store said \(code).") }
  return (try JSONSerialization.jsonObject(with: data) as? [String: Any])?["changes"] as? [[String: Any]] ?? []
}

/// Answers wait here until the store has them, so a change made while the network drops is still reported.
nonisolated(unsafe) var answers: [[String: Any]] = []
nonisolated(unsafe) var lastSent = Data()
nonisolated(unsafe) var lastSentAt = Date.distantPast

func round(_ config: Config) async throws {
  try await allowed()
  for _ in 0..<50 {
    store.reset() // so changes from the phone are seen
    let all = await fetchAll().map { r in payload(r).merging(["id": r.calendarItemIdentifier]) { a, _ in a } }.sorted { ($0["id"] as! String) < ($1["id"] as! String) }
    let now = try JSONSerialization.data(withJSONObject: all, options: .sortedKeys)
    let fresh = now != lastSent || Date().timeIntervalSince(lastSentAt) > 3600
    var body: [String: Any] = ["results": answers]
    if fresh { body["reminders"] = all }
    let changes = try await send(config, body)
    answers = []
    if fresh { lastSent = now; lastSentAt = Date() }
    if changes.isEmpty { return }
    for c in changes { answers.append(await make(c)) }
    log("made \(changes.count) change(s): \(answers.map { $0["status"] as? String ?? "?" }.joined(separator: ", "))")
  }
}

let args = CommandLine.arguments
if args.count == 3, args[1] == "list" {
  var out: [String: Any] = [:]
  do {
    try await allowed()
    out["lists"] = store.calendars(for: .reminder).map { ["title": $0.title, "source": $0.source.title, "writable": $0.allowsContentModifications] as [String: Any] }
    out["reminders"] = await fetchAll().map { r in payload(r).merging(["id": r.calendarItemIdentifier, "external": r.calendarItemExternalIdentifier ?? "", "alarms": r.alarms?.count ?? 0]) { a, _ in a } }
  } catch { out["error"] = words(error) }
  try JSONSerialization.data(withJSONObject: out, options: [.prettyPrinted, .sortedKeys]).write(to: URL(fileURLWithPath: args[2]))
  exit(0)
}
if args.count == 2, args[1] == "once" {
  do { try await round(readConfig()); exit(0) } catch { log(words(error)); exit(1) }
}

log("started")
var last = ""
while true {
  var pause: UInt64 = 30, problem = ""
  do {
    let config = try readConfig()
    if EKEventStore.authorizationStatus(for: .reminder) == .denied || EKEventStore.authorizationStatus(for: .reminder) == .restricted {
      pause = 300
      _ = try await send(config, ["error": "macOS has not given Life Store Reminders access to Reminders (Privacy and Security, Reminders)"])
      problem = "no access to Reminders"
    } else { try await round(config) }
  } catch { problem = words(error) }
  if problem != last { log(problem.isEmpty ? "working" : problem); last = problem }
  try? await Task.sleep(nanoseconds: pause * 1_000_000_000)
}
