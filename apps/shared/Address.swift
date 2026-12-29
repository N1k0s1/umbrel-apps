// Where Life Store is, and which links belong to it. Used by the Mac and iPhone apps.
import Foundation

enum Address {
  /// Turns what someone types, such as "umbrel.local:9900" or a whole page address, into the start of the address. nil if it cannot be one.
  static func tidy(_ typed: String) -> URL? {
    let s = typed.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !s.isEmpty, !s.contains(where: \.isWhitespace), let u = URLComponents(string: s.contains("://") ? s : "http://" + s),
          let scheme = u.scheme?.lowercased(), ["http", "https"].contains(scheme), let host = u.host, !host.isEmpty, u.user == nil, u.password == nil else { return nil }
    var out = URLComponents()
    out.scheme = scheme; out.host = host.lowercased(); out.port = u.port
    return out.url
  }

  static func same(_ a: URL, _ b: URL) -> Bool { a.scheme?.lowercased() == b.scheme?.lowercased() && a.host()?.lowercased() == b.host()?.lowercased() && port(a) == port(b) }
  private static func port(_ u: URL) -> Int { u.port ?? (u.scheme?.lowercased() == "https" ? 443 : 80) }

  enum Place { case here, outside, nowhere }
  /// Where a page should open. umbrelOS signs people in on the same name and another port, and sends them back,
  /// so that stays in the app. A link someone clicks to another app on the same server does not.
  static func place(for url: URL, home: URL, clicked: Bool) -> Place {
    switch url.scheme?.lowercased() {
    case "about", "blob": return .here
    case "http", "https":
      if same(url, home) || (!clicked && url.host()?.lowercased() == home.host()?.lowercased()) { return .here }
      return .outside
    case "mailto", "tel", "sms", "facetime", "facetime-audio", "maps", "message": return .outside
    default: return .nowhere
    }
  }
}
