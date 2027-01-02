import SwiftUI

/// Newlines and runs of spaces turned into single spaces.
func flat(_ s: String) -> String { s.split(whereSeparator: \.isWhitespace).joined(separator: " ") }

/// What an email says, on one line: no greeting, and nothing it quotes. When there is nothing but a greeting, that is what shows.
func gist(_ s: String) -> String {
  let hello = #"\**(hi|hiya|hey|heya|hello|dear|howdy|yo|greetings|morning|afternoon|evening|good (morning|afternoon|evening|day)|kia ora|m[oō]rena|t[eē]n[aā] koe)\b\**"#
  let name = #"(\s+\**((?-i:\p{Lu})[\p{L}\p{M}'\x{2019}.-]*|there|all|team|everyone|everybody|both|folks|guys|again|mate|and|&)\**)"#, stop = #"[,!.:;\x{2013}\x{2014}-]"#
  let quote = s.range(of: #"(?m)^\s*(>|On .{5,200}wrote:|-{2,}\s*(Original|Forwarded) message)"#, options: .regularExpression), own = quote.map { String(s[..<$0.lowerBound]) } ?? s
  var lines = own.components(separatedBy: .newlines).map(flat).filter { !$0.isEmpty }
  // "Hey Mia," or "hi mia" with a line to itself.
  while let l = lines.first, l.range(of: "(?i)^\(hello)(\(name){0,5}|(\\s+[\\p{L}\\p{M}'\u{2019}-]+){0,2})\\s*\(stop)*$", options: .regularExpression) != nil { lines.removeFirst() }
  // "Hey Mia, are you free" keeps only what was said.
  if let l = lines.first, let r = l.range(of: "(?i)^\(hello)\(name){0,5}\\s*\(stop)+\\s+", options: .regularExpression) { lines[0] = String(l[r.upperBound...]) }
  let said = lines.joined(separator: " "); return said.isEmpty ? flat(s) : said
}

/// A title without the Re: and Fwd: in front, so every email in a conversation has the same one.
func topic(_ title: String) -> String { flat(title.replacingOccurrences(of: #"(?i)^(\s*(re|fw|fwd)\s*(\[\d+\])?\s*:)+"#, with: "", options: .regularExpression)).lowercased() }

/// The colour of an account, worked out from its name, and the same one as on the web pages. White text can be read on all of them.
func hue(_ account: String) -> Color {
  let all: [UInt32] = [0xb23a6b, 0x5b6472, 0x7a51c7, 0x0e7f66, 0x86670f, 0xa8433a, 0xb8561f, 0x2467b0]; var h = 7
  for u in account.unicodeScalars { h = (h * 31 + Int(u.value)) % 360 }
  return Color(all[h % 8])
}

/// The picture for each thing, the same one wherever it appears.
enum Icon {
  static let trip = "airplane", training = "figure.mixed.cardio"
  static func sport(_ kind: String) -> String { switch kind { case "run": "figure.run"; case "gym": "dumbbell"; case "bike": "figure.outdoor.cycle"; case "foil": "figure.surfing"; case "sail": "sailboat"; case "swim": "figure.pool.swim"; case "walk": "figure.walk"; case "social": "iphone"; default: training } }
  static func account(_ kind: String) -> String { let k = kind.lowercased(); return k.contains("saving") ? "banknote" : ["stocks", "investment", "crypto", "kiwisaver"].contains(k) ? "chart.pie" : k == "wallet" ? "wallet.bifold" : ["loan", "mortgage"].contains(k) ? "building.columns" : "creditcard" }
}
