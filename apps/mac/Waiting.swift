// The menu bar item: what is waiting, which sources have stopped, and Sync now.
import AppKit
import WebKit

@MainActor final class Waiting: NSObject, NSMenuDelegate, URLSessionTaskDelegate {
  struct Counts: Decodable { let replies: Int, reminders: Int }
  struct Status: Decodable {
    struct Source: Decodable { let source: String, account: String?, status: String }
    struct Connection: Decodable { let id: Int, enabled: Bool }
    let sources: [Source], connections: [Connection]
  }
  enum Trouble: Error { case signIn, other }

  let home: URL, cookies: WKHTTPCookieStore, token: String?
  let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
  var open: (String?) -> Void = { _ in }, reached: () -> Void = {}
  private var counts: Counts?, status: Status?, trouble: Trouble?, syncing: String?, timer: Timer?, busy = false
  private lazy var net = URLSession(configuration: .ephemeral, delegate: self, delegateQueue: nil)

  init(home: URL, cookies: WKHTTPCookieStore) {
    self.home = home; self.cookies = cookies
    // The admin token belongs to the address saved beside it, so it is never sent to any other.
    let owner = setting("url").flatMap(Address.tidy)
    token = owner.map { Address.same($0, home) } == true ? setting("admin-token") : nil
    super.init()
  }
  func start() {
    let menu = NSMenu(); menu.delegate = self; menu.autoenablesItems = false; item.menu = menu
    draw(); refresh()
    timer = Timer.scheduledTimer(withTimeInterval: 120, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.refresh() } }
    timer?.tolerance = 20
    NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(refresh), name: NSWorkspace.didWakeNotification, object: nil)
  }

  // MARK: Asking the server

  /// A redirect could lead somewhere else, so none is followed.
  nonisolated func urlSession(_ s: URLSession, task: URLSessionTask, willPerformHTTPRedirection r: HTTPURLResponse, newRequest: URLRequest) async -> URLRequest? { nil }

  private func call(_ path: String, send body: [String: Any]? = nil) async throws -> Data {
    var q = URLRequest(url: home.appendingPathComponent(path), timeoutInterval: 20)
    if let token { q.setValue("Bearer \(token)", forHTTPHeaderField: "authorization") }
    else if let c = await cookies.allCookies().first(where: { $0.name == "life" && $0.domain == home.host() }) { q.setValue("life=\(c.value)", forHTTPHeaderField: "cookie") } // signed in in the window
    else { throw Trouble.signIn }
    if let body { q.httpMethod = "POST"; q.httpBody = try JSONSerialization.data(withJSONObject: body); q.setValue("application/json", forHTTPHeaderField: "content-type") }
    let (data, res) = try await net.data(for: q)
    switch (res as? HTTPURLResponse)?.statusCode { case 200: return data; case 401: throw Trouble.signIn; default: throw Trouble.other }
  }
  @objc func refresh() {
    guard !busy else { return }
    busy = true
    Task {
      do {
        counts = try JSONDecoder().decode(Counts.self, from: await call("api/counts"))
        status = try JSONDecoder().decode(Status.self, from: await call("api/status"))
        trouble = nil; reached()
      } catch { trouble = error as? Trouble ?? .other }
      busy = false; draw()
    }
  }
  @objc private func sync() {
    guard let status else { return }
    let ids = status.connections.filter(\.enabled).map(\.id)
    syncing = "Starting..."; fill()
    Task {
      var started = 0
      for id in ids where (try? await call("api/connections/sync", send: ["id": id])) != nil { started += 1 }
      syncing = started == ids.count ? "Syncing \(started) sources" : "\(ids.count - started) sources did not start"; fill()
      try? await Task.sleep(for: .seconds(30))
      syncing = nil; refresh()
    }
  }

  // MARK: Showing it

  private var stopped: [String] {
    (status?.sources ?? []).filter { ["stale", "failing"].contains($0.status) }.map { s in
      let name = s.source.replacingOccurrences(of: "-", with: " "), account = s.account ?? ""
      return name.prefix(1).uppercased() + name.dropFirst() + (account.isEmpty ? "" : " (\(account))") + (s.status == "failing" ? " is failing" : " has stopped updating")
    }
  }
  private func draw() {
    guard let b = item.button else { return }
    // The same number as the page shows. Email waiting for a reply is in the menu.
    let n = trouble == nil ? (counts?.reminders ?? 0) : 0
    b.image = NSImage(systemSymbolName: trouble == nil && !stopped.isEmpty ? "exclamationmark.triangle" : "text.alignleft", accessibilityDescription: "Life Store")
    b.imagePosition = .imageLeading; b.title = n > 0 ? "\(n)" : ""; b.appearsDisabled = trouble != nil
    b.toolTip = trouble == nil ? "Life Store" : "Life Store: \(says(trouble!))"
    fill()
  }
  private func says(_ t: Trouble) -> String { t == .signIn ? "sign in to see what is waiting" : "out of reach. Is Tailscale on?" }

  func menuWillOpen(_ menu: NSMenu) { fill(); refresh() }
  private func fill() {
    guard let menu = item.menu else { return }
    menu.removeAllItems()
    func add(_ title: String, _ path: String? = nil, _ action: Selector? = nil) { let i = NSMenuItem(title: title, action: action, keyEquivalent: ""); i.target = self; i.representedObject = path; i.isEnabled = action != nil; menu.addItem(i) }
    if let trouble { let t = says(trouble); add(t.prefix(1).uppercased() + t.dropFirst()) }
    else if let counts {
      add(counts.replies == 0 ? "Nobody is waiting for a reply" : "\(counts.replies) waiting for a reply", "/replies", #selector(go))
      add(counts.reminders == 0 ? "No reminders due" : counts.reminders == 1 ? "1 reminder due" : "\(counts.reminders) reminders due", "/reminders", #selector(go))
    } else { add("Checking...") }
    if trouble == nil, status != nil {
      menu.addItem(.separator())
      if stopped.isEmpty { add("Every source is up to date", "/settings", #selector(go)) }
      for s in stopped.prefix(8) { add(s, "/settings", #selector(go)) }
      if stopped.count > 8 { add("and \(stopped.count - 8) more", "/settings", #selector(go)) }
    }
    menu.addItem(.separator())
    add("Open Life Store", nil, #selector(go))
    add(syncing ?? "Sync Now", nil, syncing == nil && trouble == nil && status != nil ? #selector(sync) : nil)
    menu.addItem(.separator())
    let quit = NSMenuItem(title: "Quit Life Store", action: #selector(NSApplication.terminate(_:)), keyEquivalent: ""); menu.addItem(quit)
  }
  @objc private func go(_ i: NSMenuItem) { open(i.representedObject as? String) }
}
