import JavaScriptCore

/// Reads a day and a time out of plain words, such as "call the bank tomorrow 9am".
/// The rules are the same file the web pages use, so both always understand the same things. build.sh stops when the two copies differ.
@MainActor enum When {
  private static let read: JSValue? = {
    guard let at = Bundle.main.url(forResource: "when", withExtension: "js"), let js = try? String(contentsOf: at, encoding: .utf8), let c = JSContext() else { return nil }
    c.evaluateScript(js.replacingOccurrences(of: "export function", with: "function")); return c.objectForKeyedSubscript("readWhen")
  }()
  struct Heard: Equatable { var title: String; var day: String?; var time: String?
    /// How the server wants it: a day, or a moment when a time was said.
    var due: String? { guard let day else { return nil }; guard let time, let d = Day.read(day) else { return day }; let t = time.split(separator: ":").compactMap { Int($0) }; return Calendar.current.date(bySettingHour: t.first ?? 9, minute: t.count > 1 ? t[1] : 0, second: 0, of: d).map(Day.iso) ?? day }
    var says: String { let d = day.map { $0 == Day.today ? "today" : $0 == Day.add(Day.today, 1) ? "tomorrow" : Day.short($0) }; return [title.isEmpty ? "Say what to do" : title, d ?? "no date", time == nil ? nil : Day.time(due.flatMap(Day.read))].compactMap { $0 }.joined(separator: ", ") }
  }
  static func hear(_ words: String) -> Heard {
    let w = words.trimmingCharacters(in: .whitespacesAndNewlines), v = read?.call(withArguments: [w]), get = { (k: String) -> String? in v?.forProperty(k).flatMap { $0.isString ? $0.toString() : nil } }, t = get("title") ?? w
    return Heard(title: t.prefix(1).uppercased() + t.dropFirst(), day: get("day"), time: get("time"))
  }
}
