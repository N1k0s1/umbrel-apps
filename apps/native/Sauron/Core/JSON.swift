import Foundation

/// What the server sent, read by name. A field that is missing is simply empty, so an older server, or a newer one, never breaks a page.
@dynamicMemberLookup
struct J: Hashable, Sendable {
  enum Value: Hashable, Sendable { case none, bool(Bool), num(Double), str(String), list([J]), fields([String: J]) }
  let v: Value
  static let none = J(v: .none)
  init(v: Value) { self.v = v }
  init(_ any: Any?) {
    switch any {
    case let j as J: v = j.v
    case let d as [String: Any]: v = .fields(d.mapValues { J($0) })
    case let a as [Any]: v = .list(a.map { J($0) })
    case let n as NSNumber: v = CFGetTypeID(n) == CFBooleanGetTypeID() ? .bool(n.boolValue) : .num(n.doubleValue)
    case let s as String: v = .str(s)
    default: v = .none
    }
  }
  static func read(_ data: Data) throws -> J { J(try JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed])) }

  subscript(dynamicMember key: String) -> J { self[key] }
  subscript(key: String) -> J { if case .fields(let f) = v { f[key] ?? .none } else { .none } }
  subscript(i: Int) -> J { let l = list; return l.indices.contains(i) ? l[i] : .none }

  var list: [J] { if case .list(let l) = v { l } else { [] } }
  var fields: [(key: String, value: J)] { if case .fields(let f) = v { f.sorted { $0.key < $1.key } } else { [] } }
  var text: String? { if case .str(let s) = v, !s.isEmpty { s } else { nil } }
  var str: String { switch v { case .str(let s): s; case .num(let n): n == n.rounded() && abs(n) < 1e15 ? String(Int(n)) : String(n); default: "" } }
  var num: Double? { switch v { case .num(let n): n; case .str(let s): Double(s); default: nil } }
  var int: Int? { num.flatMap { Int(exactly: $0.rounded()) } }
  var on: Bool { if case .bool(let b) = v { b } else { false } }
  var exists: Bool { v != .none }
  /// A moment, or midnight at the start of a day written as 2026-12-31.
  var date: Date? { text.flatMap(Day.read) }
}

/// Days are written as 2026-12-31 and mean that day wherever the person is.
enum Day {
  private static let plain: DateFormatter = { let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd"; return f }()
  nonisolated(unsafe) private static let fine: ISO8601DateFormatter = { let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]; return f }()
  nonisolated(unsafe) private static let coarse = ISO8601DateFormatter()
  static func read(_ s: String) -> Date? { s.count == 10 ? plain.date(from: s) : fine.date(from: s) ?? coarse.date(from: s) }
  static func write(_ d: Date) -> String { plain.string(from: d) }
  static func iso(_ d: Date) -> String { fine.string(from: d) }
  static var today: String { write(.now) }
  static func add(_ day: String, _ n: Int) -> String { read(day).flatMap { Calendar.current.date(byAdding: .day, value: n, to: $0) }.map(write) ?? day }

  static func short(_ day: String) -> String { read(day)?.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated)) ?? day }
  static func long(_ day: String) -> String { read(day)?.formatted(.dateTime.weekday(.wide).day().month(.wide)) ?? day }
  static func dayMonth(_ day: String) -> String { read(day)?.formatted(.dateTime.day().month(.abbreviated)) ?? day }
  /// "28 to 30 Dec", or "28 Dec to 3 Jan" when it runs into another month.
  static func span(_ a: String, _ b: String, wide: Bool = false) -> String {
    let full = { (d: String) in read(d)?.formatted(.dateTime.day().month(wide ? .wide : .abbreviated)) ?? d }
    return a.prefix(7) == b.prefix(7) ? "\(Int(a.suffix(2)) ?? 0) to \(full(b))" : "\(full(a)) to \(full(b))"
  }
  static func time(_ d: Date?) -> String { d?.formatted(date: .omitted, time: .shortened) ?? "" }
  static func ago(_ d: Date?) -> String {
    guard let d else { return "Never" }
    let c = Calendar.current, n = c.dateComponents([.day], from: c.startOfDay(for: d), to: c.startOfDay(for: .now)).day ?? 0
    switch n {
    case ..<1: return "Today"
    case 1: return "Yesterday"
    case ..<14: return "\(n) days ago"
    case ..<60: return "\(n / 7) weeks ago"
    case ..<730: return "\(Int((Double(n) / 30.4).rounded())) months ago"
    default: return "\(n / 365) years ago"
    }
  }
}

func hm(_ minutes: Double) -> String { let m = Int(minutes.rounded()); return m < 60 ? "\(m)m" : "\(m / 60)h \(String(format: "%02d", m % 60))m" }
func plural(_ n: Int, _ one: String, _ many: String? = nil) -> String { "\(n.formatted()) \(n == 1 ? one : many ?? one + "s")" }
func cash(_ n: Double, _ currency: String, cents: Bool = true) -> String { n.formatted(.currency(code: currency.isEmpty ? "NZD" : currency).presentation(.narrow).precision(.fractionLength(cents ? 2 : 0))) }
let appNames = ["imessage": "iMessage", "whatsapp": "WhatsApp", "gmail": "Email", "calls": "Phone", "linkedin": "LinkedIn", "personal-os": "Personal OS"]
func appName(_ s: String) -> String { appNames[s] ?? s.prefix(1).uppercased() + s.dropFirst() }
