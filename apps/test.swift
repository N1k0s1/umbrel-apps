import Foundation

var failed = 0
func check<T: Equatable>(_ what: String, _ got: T, _ want: T) { if got != want { failed += 1; print("FAILED \(what): got \(got), wanted \(want)") } }
func tidy(_ s: String) -> String? { Address.tidy(s)?.absoluteString }

check("adds http", tidy("umbrel.local:9900"), "http://umbrel.local:9900")
check("drops the page and spaces", tidy("  HTTP://Umbrel.local:9900/people?x=1#y \n"), "http://umbrel.local:9900")
check("keeps https", tidy("https://box.example.ts.net"), "https://box.example.ts.net")
check("a number", tidy("100.64.0.1:9900"), "http://100.64.0.1:9900")
for bad in ["", "   ", "two words", "file:///etc/hosts", "javascript://x", "http://", "http://me:secret@box.local"] { check("refuses \(bad)", tidy(bad), nil) }

let home = URL(string: "http://box.local:9900")!
func place(_ s: String, clicked: Bool = true) -> Address.Place { Address.place(for: URL(string: s)!, home: home, clicked: clicked) }
check("our page", place("http://box.local:9900/people"), .here)
check("another site", place("https://example.com/"), .outside)
check("a name that starts the same", place("http://box.local.example.com:9900/", clicked: false), .outside)
check("another app on the server", place("http://box.local:2000/"), .outside)
check("the umbrelOS sign-in", place("http://box.local:2000/?app=x", clicked: false), .here)
check("a download made by the page", place("blob:http://box.local:9900/1"), .here)
check("mail", place("mailto:a@example.com"), .outside)
for bad in ["file:///etc/hosts", "javascript:alert(1)", "data:text/html,hi", "shortcuts://run"] { check("refuses \(bad)", place(bad), .nowhere) }
check("default port", Address.same(URL(string: "http://box.local")!, URL(string: "http://BOX.local:80/x")!), true)
check("another port", Address.same(URL(string: "http://box.local")!, URL(string: "https://box.local")!), false)

MainActor.assumeIsolated {
  let f = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  try! FileManager.default.createDirectory(at: f, withIntermediateDirectories: true)
  check("first name", Page.free("Receipt.pdf", in: f).lastPathComponent, "Receipt.pdf")
  try! Data().write(to: f.appendingPathComponent("Receipt.pdf"))
  check("next name", Page.free("Receipt.pdf", in: f).lastPathComponent, "Receipt 2.pdf")
  check("stays in the folder", Page.free("../../out.txt", in: f).path, f.appendingPathComponent("out.txt").path)
}
print(failed == 0 ? "All passed." : "\(failed) failed."); exit(failed == 0 ? 0 : 1)
