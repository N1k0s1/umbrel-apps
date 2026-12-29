// Life Store for the Mac: the pages in a window, and what needs attention in the menu bar.
//
//   LIFE_STORE_URL=http://127.0.0.1:18099   use this address instead, for trying a demo
import AppKit
import Combine
import ServiceManagement
import WebKit

let folder = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".config/life-store")
func setting(_ name: String) -> String? { try? String(contentsOf: folder.appendingPathComponent(name), encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines) }

@MainActor final class App: NSObject, NSApplicationDelegate, NSWindowDelegate, NSToolbarDelegate, NSMenuItemValidation {
  static let places = [("Home", "/"), ("Ask", "/ask"), ("People", "/people"), ("Reminders", "/reminders"), ("Needs Reply", "/replies"), ("Money", "/money"), ("Journal", "/journal"), ("Notes", "/knowledge")]
  static let dusk = NSColor(srgbRed: 0x17 / 255, green: 0x0d / 255, blue: 0x1c / 255, alpha: 1)

  var page: Page!, window: NSWindow!, waiting: Waiting!, finder: FindBar!
  let cover = Cover()
  var watching: Set<AnyCancellable> = []

  func applicationDidFinishLaunching(_ note: Notification) {
    let event = NSAppleEventManager.shared().currentAppleEvent
    let atLogin = event?.eventID == kAEOpenApplication && event?.paramDescriptor(forKeyword: keyAEPropData)?.enumCodeValue == keyAELaunchedAsLogInItem
    NSApp.mainMenu = menus()
    guard let home = address() else { NSApp.terminate(nil); return }
    build(home)
    waiting = Waiting(home: home, cookies: page.web.configuration.websiteDataStore.httpCookieStore)
    waiting.open = { [unowned self] path in show(); if let path { page.go(path) } }
    waiting.reached = { [unowned self] in page.retry() }
    waiting.start()
    page.load(home)
    if !atLogin { show() }
  }
  func applicationShouldHandleReopen(_ app: NSApplication, hasVisibleWindows: Bool) -> Bool { if !hasVisibleWindows { show() }; return true }
  func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { false }
  func show() { NSApp.activate(ignoringOtherApps: true); window.makeKeyAndOrderFront(nil) }

  /// From ~/.config/life-store/url, or asked for once and remembered.
  func address() -> URL? {
    if let u = (ProcessInfo.processInfo.environment["LIFE_STORE_URL"] ?? setting("url") ?? UserDefaults.standard.string(forKey: "address")).flatMap(Address.tidy) { return u }
    let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24)), ask = NSAlert()
    field.placeholderString = "umbrel.local:9900"
    ask.messageText = "Where is your Life Store?"; ask.informativeText = "Copy the address from your browser."
    ask.accessoryView = field; ask.addButton(withTitle: "Open"); ask.addButton(withTitle: "Quit"); ask.window.initialFirstResponder = field
    NSApp.activate(ignoringOtherApps: true)
    while ask.runModal() == .alertFirstButtonReturn {
      if let u = Address.tidy(field.stringValue) { UserDefaults.standard.set(u.absoluteString, forKey: "address"); return u }
      ask.informativeText = "That does not look like an address. It should be like http://umbrel.local:9900"
    }
    return nil
  }

  // MARK: The window

  func build(_ home: URL) {
    page = Page(home: home)
    page.openOutside = { NSWorkspace.shared.open($0) }
    page.folder = { FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0] }
    page.saved = { NSWorkspace.shared.activateFileViewerSelecting([$0]) }
    page.say = { [unowned self] in let a = NSAlert(); a.messageText = $0; a.beginSheetModal(for: window) }
    page.ask = { [unowned self] in let a = NSAlert(); a.messageText = $0; a.addButton(withTitle: "OK"); a.addButton(withTitle: "Cancel"); return await a.beginSheetModal(for: window) == .alertFirstButtonReturn }

    window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 860), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    window.title = "Life Store"; window.isReleasedWhenClosed = false; window.minSize = NSSize(width: 390, height: 500); window.tabbingMode = .disallowed
    window.titlebarAppearsTransparent = true; window.titleVisibility = .hidden; window.toolbarStyle = .unifiedCompact; window.titlebarSeparatorStyle = .none
    let bar = NSToolbar(identifier: "main"); bar.delegate = self; bar.displayMode = .iconOnly; window.toolbar = bar
    window.center(); window.setFrameAutosaveName("main")

    let web = page.web, all = NSView()
    web.pageZoom = UserDefaults.standard.object(forKey: "zoom") as? Double ?? 1
    web.underPageBackgroundColor = Self.dusk
    for v in [web, cover] { v.translatesAutoresizingMaskIntoConstraints = false; all.addSubview(v); NSLayoutConstraint.activate([v.topAnchor.constraint(equalTo: all.topAnchor), v.bottomAnchor.constraint(equalTo: all.bottomAnchor), v.leadingAnchor.constraint(equalTo: all.leadingAnchor), v.trailingAnchor.constraint(equalTo: all.trailingAnchor)]) }
    finder = FindBar(web: web); finder.translatesAutoresizingMaskIntoConstraints = false; all.addSubview(finder, positioned: .below, relativeTo: cover)
    NSLayoutConstraint.activate([finder.topAnchor.constraint(equalTo: all.safeAreaLayoutGuide.topAnchor, constant: 10), finder.trailingAnchor.constraint(equalTo: all.trailingAnchor, constant: -20)])
    window.contentView = all; window.initialFirstResponder = web
    cover.host = home.host() ?? ""; cover.again = { [unowned self] in page.reload() }
    page.changed = { [unowned self] in cover.show($0); if $0 == .showing { cover.shown = true }; window.toolbar?.validateVisibleItems() }

    // The top of the window takes the page's own colour, and its buttons go light or dark to match.
    web.publisher(for: \.themeColor).sink { [unowned self] in tint($0 ?? Self.dusk) }.store(in: &watching)
    // That must not reach the page, which picks its own look from whether the Mac is in dark mode.
    NSApp.publisher(for: \.effectiveAppearance).sink { web.appearance = $0 }.store(in: &watching)
    web.publisher(for: \.title).sink { [unowned self] in window.title = $0.flatMap { $0.isEmpty ? nil : $0 } ?? "Life Store" }.store(in: &watching)
    web.publisher(for: \.canGoBack).merge(with: web.publisher(for: \.canGoForward)).receive(on: RunLoop.main).sink { [unowned self] _ in window.toolbar?.validateVisibleItems() }.store(in: &watching)
  }
  func tint(_ c: NSColor) { window.backgroundColor = c; page.web.underPageBackgroundColor = c; cover.colour = c; window.appearance = NSAppearance(named: c.cgColor.isDark ? .darkAqua : .aqua) }

  static let buttons: [(String, String, String, Selector)] = [("back", "chevron.left", "Back", #selector(back)), ("forward", "chevron.right", "Forward", #selector(forward)), ("reload", "arrow.clockwise", "Reload", #selector(reload))]
  func toolbarDefaultItemIdentifiers(_ bar: NSToolbar) -> [NSToolbarItem.Identifier] { [.init("back"), .init("forward"), .flexibleSpace, .init("reload")] }
  func toolbarAllowedItemIdentifiers(_ bar: NSToolbar) -> [NSToolbarItem.Identifier] { toolbarDefaultItemIdentifiers(bar) }
  func toolbar(_ bar: NSToolbar, itemForItemIdentifier id: NSToolbarItem.Identifier, willBeInsertedIntoToolbar: Bool) -> NSToolbarItem? {
    guard let (_, symbol, name, action) = Self.buttons.first(where: { $0.0 == id.rawValue }) else { return nil }
    let i = Button(itemIdentifier: id); i.image = NSImage(systemSymbolName: symbol, accessibilityDescription: name); i.label = name; i.toolTip = name; i.isBordered = true; i.target = self; i.action = action
    i.can = { [unowned self] in allowed(action) }
    return i
  }
  final class Button: NSToolbarItem { var can: () -> Bool = { true }; override func validate() { isEnabled = can() } }

  // MARK: Menus

  func allowed(_ action: Selector?) -> Bool {
    switch action { case #selector(back): page?.web.canGoBack == true; case #selector(forward): page?.web.canGoForward == true; default: page != nil }
  }
  func validateMenuItem(_ item: NSMenuItem) -> Bool {
    if item.action == #selector(atLogin) { item.state = SMAppService.mainApp.status == .enabled ? .on : .off; return true }
    return allowed(item.action)
  }
  @objc func back() { page.web.goBack() }
  @objc func forward() { page.web.goForward() }
  @objc func reload() { page.reload() }
  @objc func go(_ item: NSMenuItem) { show(); page.go(item.representedObject as! String) }
  /// The page has a box for this, which opens on the same keys.
  @objc func anything() { show(); page.web.evaluateJavaScript("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }))") }
  @objc func bigger() { zoom(page.web.pageZoom + 0.1) }
  @objc func smaller() { zoom(page.web.pageZoom - 0.1) }
  @objc func actual() { zoom(1) }
  func zoom(_ z: Double) { let z = (min(3, max(0.5, z)) * 10).rounded() / 10; page.web.pageZoom = z; UserDefaults.standard.set(z, forKey: "zoom") }
  @objc func find() { finder.open() }
  @objc func findNext() { finder.next() }
  @objc func findPrevious() { finder.previous() }
  @objc func atLogin() {
    do { if SMAppService.mainApp.status == .enabled { try SMAppService.mainApp.unregister() } else { try SMAppService.mainApp.register() } } catch { page.say("macOS would not change that. \(error.localizedDescription)") }
    if SMAppService.mainApp.status == .requiresApproval { SMAppService.openSystemSettingsLoginItems() }
  }

  func menus() -> NSMenu {
    let bar = NSMenu()
    func menu(_ title: String, _ items: [NSMenuItem]) { let m = NSMenu(title: title), i = NSMenuItem(); items.forEach(m.addItem); i.submenu = m; bar.addItem(i); if title == "Window" { NSApp.windowsMenu = m } }
    func item(_ title: String, _ action: Selector, _ key: String = "", _ mods: NSEvent.ModifierFlags = .command, path: String? = nil) -> NSMenuItem {
      let i = NSMenuItem(title: title, action: action, keyEquivalent: key); i.keyEquivalentModifierMask = mods; i.representedObject = path
      if responds(to: action) { i.target = self }
      return i
    }
    let line = NSMenuItem.separator
    menu("Life Store", [item("About Life Store", #selector(NSApplication.orderFrontStandardAboutPanel(_:))), line(), item("Open at Login", #selector(atLogin)), line(),
      item("Hide Life Store", #selector(NSApplication.hide(_:)), "h"), item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]), line(), item("Quit Life Store", #selector(NSApplication.terminate(_:)), "q")])
    menu("Edit", [item("Undo", Selector(("undo:")), "z"), item("Redo", Selector(("redo:")), "Z"), line(), item("Cut", #selector(NSText.cut(_:)), "x"), item("Copy", #selector(NSText.copy(_:)), "c"), item("Paste", #selector(NSText.paste(_:)), "v"), item("Select All", #selector(NSText.selectAll(_:)), "a"), line(),
      item("Find in Page", #selector(find), "f"), item("Find Next", #selector(findNext), "g"), item("Find Previous", #selector(findPrevious), "G")])
    menu("View", [item("Reload", #selector(reload), "r"), line(), item("Actual Size", #selector(actual), "0"), item("Zoom In", #selector(bigger), "+"), item("Zoom Out", #selector(smaller), "-"), line(), item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control])])
    menu("Go", [item("Back", #selector(back), "["), item("Forward", #selector(forward), "]"), line()] + Self.places.enumerated().map { item($1.0, #selector(go), "\($0 + 1)", path: $1.1) } + [line(), item("Go to Anything", #selector(anything), "k"), item("Search", #selector(go), "F", path: "/search")])
    menu("Window", [item("Close", #selector(NSWindow.performClose(_:)), "w"), item("Minimise", #selector(NSWindow.performMiniaturize(_:)), "m"), item("Zoom", #selector(NSWindow.performZoom(_:)))])
    return bar
  }
}

/// Over the page while it first opens, and when the server cannot be reached.
@MainActor final class Cover: NSView {
  var again: () -> Void = {}, host = "", shown = false
  var colour = App.dusk { didSet { needsDisplay = true } }
  private let title = NSTextField(labelWithString: ""), about = NSTextField(wrappingLabelWithString: ""), button = NSButton(title: "Try again", target: nil, action: nil), spin = NSProgressIndicator()

  init() {
    super.init(frame: .zero)
    title.font = .systemFont(ofSize: 24, weight: .semibold); about.alignment = .center; about.textColor = .secondaryLabelColor; about.font = .systemFont(ofSize: 14); about.preferredMaxLayoutWidth = 340
    button.target = self; button.action = #selector(tryAgain); button.controlSize = .large; button.keyEquivalent = "\r"
    spin.style = .spinning; spin.controlSize = .small
    let all = NSStackView(views: [title, about, button, spin]); all.orientation = .vertical; all.spacing = 14; all.translatesAutoresizingMaskIntoConstraints = false
    addSubview(all)
    NSLayoutConstraint.activate([all.centerXAnchor.constraint(equalTo: centerXAnchor), all.centerYAnchor.constraint(equalTo: centerYAnchor), all.widthAnchor.constraint(lessThanOrEqualToConstant: 360)])
    show(.loading)
  }
  required init?(coder: NSCoder) { nil }
  override func draw(_ r: NSRect) { colour.setFill(); r.fill() }
  @objc private func tryAgain() { again() }

  func show(_ state: Page.State) {
    // Moving between pages should not flash this. It only covers a first load, or a retry.
    if state == .loading, shown, isHidden { return }
    isHidden = state == .showing
    let lost = state == .unreachable
    title.stringValue = lost ? "Life Store is out of reach" : "Opening Life Store"
    about.stringValue = "There was no answer from \(host). Check that Tailscale is on, and that your server is running."
    about.isHidden = !lost; button.isHidden = !lost; spin.isHidden = lost
    lost ? spin.stopAnimation(nil) : spin.startAnimation(nil)
  }
}

let app = NSApplication.shared, delegate = MainActor.assumeIsolated { App() } // kept here, because the app does not hold on to it
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
