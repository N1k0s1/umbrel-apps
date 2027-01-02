import SwiftUI
import AppIntents
#if os(iOS)
import BackgroundTasks
import LocalAuthentication
import UIKit
#endif

@main struct SauronApp: App {
  @State private var app = Sauron.shared
  #if os(iOS)
  @UIApplicationDelegateAdaptor(Delegate.self) private var delegate
  #else
  @NSApplicationDelegateAdaptor(MacDelegate.self) private var delegate
  #endif
  var body: some Scene {
    #if os(macOS)
    Window("Sauron", id: "main") { Root().environment(app).frame(minWidth: 760, minHeight: 560) }.defaultSize(width: 1280, height: 860)
      .commands {
        CommandGroup(replacing: .appSettings) { Button("Settings") { app.go(.settings) }.keyboardShortcut(",") }
        CommandMenu("Go") {
          ForEach(Array([Page.home, .briefing, .ask, .people, .reminders, .journal, .goals, .money, .notes].enumerated()), id: \.offset) { i, p in Button(p.name) { app.go(p) }.keyboardShortcut(KeyEquivalent(Character(String(i + 1)))) }
          Divider(); Button("Go to Anything") { app.finding = true }.keyboardShortcut("k"); Button("Refresh") { app.turn += 1; Task { await app.refresh() } }.keyboardShortcut("r")
        }
      }
    MenuBarExtra { MenuBar().environment(app) } label: { let n = (app.counts.replies.int ?? 0) + (app.counts.reminders.int ?? 0); Image(systemName: "sailboat"); if n > 0 { Text("\(n)") } }
    #else
    WindowGroup { Root().environment(app) }.backgroundTask(.appRefresh(Wake.id)) { await Wake.run() }
    #endif
  }
}
extension Sauron { static let shared = Sauron() }
/// Now and then iOS lets the app run for a moment while it is closed. That keeps the alarms right, but when is up to iOS, so nothing relies on it.
enum Wake {
  static let id = "store.life.phone.alarms"
  static func ask() {
    #if os(iOS)
    let r = BGAppRefreshTaskRequest(identifier: id); r.earliestBeginDate = .now.addingTimeInterval(3 * 3600); try? BGTaskScheduler.shared.submit(r)
    #endif
  }
  @MainActor static func run() async { ask(); await Alarms.sync(Sauron.shared.client) }
}

#if os(macOS)
/// Clicking the Dock icon brings the window back after it was closed.
final class MacDelegate: NSObject, NSApplicationDelegate {
  private var held: NSWindow?
  func applicationShouldTerminateAfterLastWindowClosed(_ a: NSApplication) -> Bool { false }
  /// With SAURON_SHOT set to a file, draws a page into it and stops, so pages can be looked at on a Mac that is locked.
  func applicationDidFinishLaunching(_ n: Notification) {
    let e = ProcessInfo.processInfo.environment; guard let to = e["SAURON_SHOT"] else { return }
    let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: Double(e["SAURON_WIDE"] ?? "") ?? 1280, height: 860), styleMask: [.titled], backing: .buffered, defer: false); w.contentView = NSHostingView(rootView: Root().environment(Sauron.shared)); held = w; w.orderBack(nil)
    DispatchQueue.main.asyncAfter(deadline: .now() + 6) { if let v = w.contentView, let r = v.bitmapImageRepForCachingDisplay(in: v.bounds) { v.cacheDisplay(in: v.bounds, to: r); try? r.representation(using: .png, properties: [:])?.write(to: URL(filePath: to)) }; exit(0) }
  }
}
struct MenuBar: View {
  @Environment(Sauron.self) private var app; @Environment(\.openWindow) private var open
  private func show(_ p: Page) { app.go(p); open(id: "main"); NSApp.activate(ignoringOtherApps: true) }
  var body: some View {
    Button("Open Sauron") { show(app.page) }
    Divider()
    Button(plural(app.counts.reminders.int ?? 0, "reminder") + " due") { show(.reminders) }
    Button(plural(app.counts.replies.int ?? 0, "email") + " to reply to") { show(.replies) }
    Button("Today\u{2019}s briefing") { show(.briefing) }; Button("Write in the journal") { app.outline = true; show(.journal) }
    Divider(); Button("Refresh") { app.turn += 1; Task { await app.refresh() } }; Button("Quit") { NSApp.terminate(nil) }
  }
}
#else
/// Press and hold the icon for these.
final class Delegate: NSObject, UIApplicationDelegate {
  func application(_ a: UIApplication, configurationForConnecting s: UISceneSession, options o: UIScene.ConnectionOptions) -> UISceneConfiguration {
    if let i = o.shortcutItem { Task { @MainActor in Sauron.shared.open(address: i.type) } }
    let c = UISceneConfiguration(name: nil, sessionRole: s.role); c.delegateClass = SceneDelegate.self; return c
  }
  func application(_ a: UIApplication, didFinishLaunchingWithOptions o: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    a.shortcutItems = [("/briefing", "Briefing", "sun.horizon"), ("/journal?outline=1", "Write about today", "book.closed"), ("/reminders", "Reminders", "checkmark.circle"), ("/ask", "Ask", "bubble.left")].map { UIApplicationShortcutItem(type: $0, localizedTitle: $1, localizedSubtitle: nil, icon: UIApplicationShortcutIcon(systemImageName: $2)) }
    return true
  }
}
final class SceneDelegate: NSObject, UIWindowSceneDelegate {
  func windowScene(_ w: UIWindowScene, performActionFor i: UIApplicationShortcutItem) async -> Bool { Sauron.shared.open(address: i.type); return true }
}
#endif

/// The size of plain words. Each system has its own, and neither is one of the sizes used here.
#if os(iOS)
private let reading: CGFloat = 16
#else
private let reading: CGFloat = 14
#endif
struct Root: View {
  @Environment(Sauron.self) private var app; @Environment(\.colorScheme) private var scheme; @Environment(\.scenePhase) private var phase
  @AppStorage("scene") private var chosen = Scenery.auto; @AppStorage("lock") private var lock = false
  @State private var locked = UserDefaults.standard.bool(forKey: "lock"); @State private var now = Date.now; @State private var left: Date?
  var body: some View {
    let paint = Paint.of(Scenery.now(chosen, dark: scheme == .dark, at: now))
    GeometryReader { g in
      ZStack {
        Harbour(p: paint)
        if app.client.base == nil || !app.client.signedIn { SignIn() } else if locked { Locked { unlock() } } else { Shell().font(.system(size: reading)) }
      }.environment(\.wide, g.size.width > 820)
    }
    .overlay(alignment: .bottom) { Toasts() }
    .environment(\.paint, paint).environment(\.colorScheme, paint.dark ? .dark : .light).tint(paint.hot).foregroundStyle(paint.ink)
    #if os(iOS)
    .preferredColorScheme(paint.dark ? .dark : .light)
    #endif
    .sheet(isPresented: Bindable(app).finding) { QuickFind().environment(\.paint, paint).environment(app) }
    .sheet(item: Bindable(app).drafting) { Compose(d: $0).environment(\.paint, paint).environment(app) }
    .sheet(item: Bindable(app).ringing) { AlarmForm(r: $0).environment(\.paint, paint).environment(app) }
    .sheet(item: Bindable(app).planning) { PlanForm(plan: $0).environment(\.paint, paint).environment(app) }
    .sheet(item: Bindable(app).allowing) { Allow(name: $0.id).environment(\.paint, paint).environment(app) }
    .onOpenURL { u in app.open(address: u.absoluteString) }
    .task {
      // For trying the app out against a server of made-up people.
      let e = ProcessInfo.processInfo.environment; if let w = e["SAURON_PASSWORD"] { try? await app.client.login(w) }; if let a = e["SAURON_OPEN"] { app.open(address: a) }
      await app.refresh(); await Alarms.sync(app.client)
    }
    .onReceive(Timer.publish(every: 60, on: .main, in: .common).autoconnect()) { now = $0 }
    .onChange(of: phase) { _, p in
      if p == .active { now = .now; if locked { unlock() }; if let left, Date.now.timeIntervalSince(left) > 60 { app.turn += 1; Task { await app.refresh() } }; left = nil; Task { await Alarms.sync(app.client) } }
      else if p == .background { left = .now; Wake.ask(); if lock { locked = true } }
    }
    .onAppear { if locked { unlock() } }
  }
  private func unlock() {
    #if os(iOS)
    Task { let c = LAContext(); var e: NSError?; guard c.canEvaluatePolicy(.deviceOwnerAuthentication, error: &e) else { locked = false; return }; if (try? await c.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "Open Sauron")) == true { locked = false } }
    #else
    locked = false
    #endif
  }
}
struct Locked: View { let open: () -> Void; var body: some View { VStack(spacing: 18) { Image(systemName: "sailboat").font(.system(size: 54)); Text("Sauron is locked").font(.title2.bold()); Button("Unlock", action: open).buttonStyle(.main) }.padding(40).glass() } }

struct Toasts: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; @Environment(\.wide) private var wide
  var body: some View {
    if let t = app.toast {
      HStack(spacing: 14) { Text(t.text).font(.system(size: 16, weight: .medium)).fixedSize(horizontal: false, vertical: true); if let id = t.undo { Button("Undo") { app.toast = nil; app.undo(id) }.buttonStyle(.quiet).fontWeight(.bold).underline() }; if let s = t.sending { Button("Undo") { app.toast = nil; app.takeBack(s) }.buttonStyle(.quiet).fontWeight(.bold).underline() } }
        .foregroundStyle(p.dark ? Color(0x1a0f20) : .white).padding(.horizontal, 20).padding(.vertical, 13).background(RoundedRectangle(cornerRadius: 22).fill(p.ink)).shadow(radius: 14, y: 6).padding(.horizontal, 20).padding(.bottom, wide ? 26 : 74)
        .transition(.move(edge: .bottom).combined(with: .opacity)).task(id: t.id) { try? await Task.sleep(for: .seconds(t.sending != nil ? 9.5 : max(t.undo == nil ? 4 : 7, UserDefaults.standard.double(forKey: "hold")))); if !Task.isCancelled { withAnimation { app.toast = nil } } }
    }
  }
}

struct SignIn: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p
  @State private var address = ""; @State private var password = ""; @State private var busy = false; @State private var wrong: String?
  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      Image(systemName: "sailboat.fill").font(.system(size: 34)).foregroundStyle(p.hot); Text("Sauron").font(.system(size: 40, weight: .bold)).tracking(-1)
      if app.client.base == nil {
        Text("The address you use for it in a browser.").foregroundStyle(p.soft)
        Box("100.64.0.1:38591", text: $address).autocorrectionDisabled().onSubmit(next)
          #if os(iOS)
          .keyboardType(.URL).textInputAutocapitalization(.never)
          #endif
        Button("Continue", action: next).buttonStyle(.main).disabled(address.isEmpty)
      } else {
        Text("The password is on the app\u{2019}s page in umbrelOS.").foregroundStyle(p.soft)
        SecureField("Password", text: $password, prompt: Text("Password").foregroundStyle(p.soft)).textFieldStyle(Field()).textContentType(.password).onSubmit(enter)
        HStack { Button(busy ? "Signing in" : "Sign in", action: enter).buttonStyle(.main).disabled(password.isEmpty || busy); Button("Change address") { app.client.forget(); wrong = nil }.buttonStyle(.pill) }
      }
      if let wrong { Text(wrong).foregroundStyle(p.bad).fixedSize(horizontal: false, vertical: true) }
    }.padding(26).frame(maxWidth: 420, alignment: .leading).panel().padding(20)
  }
  private func next() { do { try app.client.use(address); wrong = nil; Task { do { _ = try await app.client.get("counts"); app.client.signedIn = true } catch { if (error as? Fail)?.status != 401 { wrong = error.localizedDescription } } } } catch { wrong = error.localizedDescription } }
  private func enter() { busy = true; wrong = nil; Task { do { try await app.client.login(password); password = ""; app.turn += 1; await app.refresh() } catch { wrong = error.localizedDescription }; busy = false } }
}
struct Field: TextFieldStyle { @Environment(\.paint) private var p; func _body(configuration: TextField<_Label>) -> some View { configuration.textFieldStyle(.plain).font(.system(size: 16)).padding(.horizontal, 14).frame(minHeight: 44).background(RoundedRectangle(cornerRadius: 14).fill(p.solid)).overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(p.line)) } }

struct Shell: View {
  @Environment(Sauron.self) private var app; @Environment(\.paint) private var p; @Environment(\.wide) private var wide
  static let tabs: [Page] = [.home, .ask, .people, .reminders]
  var body: some View {
    @Bindable var app = app
    if wide {
      HStack(spacing: 0) {
        ScrollView { VStack(alignment: .leading, spacing: 2) {
          HStack(spacing: 9) { Image(systemName: "sailboat.fill").foregroundStyle(p.hot); Text("Sauron").font(.system(size: 20, weight: .bold)) }.padding(.horizontal, 12).padding(.vertical, 10)
          ForEach(Page.shown) { x in Button { app.go(x) } label: { HStack(spacing: 11) { Image(systemName: x.icon).frame(width: 20); Text(x.name); Spacer(); if let n = count(x) { Count(n: n) } }.font(.system(size: 14, weight: .medium)).padding(.horizontal, 12).frame(height: 35).background(RoundedRectangle(cornerRadius: 12).fill(app.page == x ? p.track : .clear)) }.buttonStyle(.quiet).accessibilityAddTraits(app.page == x ? .isSelected : []) }
        }.padding(10) }.scrollIndicators(.hidden).frame(width: 208).glass().padding(.leading, 16).padding(.vertical, 14)
        stack(app.page).id(app.page)
      }.onAppear { app.tabbed = false }
    } else {
      TabView(selection: Binding { Shell.tabs.contains(app.page) ? app.page : .settings } set: { t in if t == app.page || (t == .settings && !Shell.tabs.contains(app.page)) { app.paths[app.page] = []; app.paths[t] = []; app.page = t } else { app.page = t } }) {
        ForEach(Shell.tabs) { t in stack(t).background { Badges(colour: p.hot, ink: p.hotInk, when: [AnyHashable(app.page), AnyHashable(app.paths), AnyHashable(app.turn), AnyHashable(app.counts)]) }.tabItem { Label(t == .reminders ? "To do" : t.name, systemImage: t.icon) }.tag(t).badge(count(t) ?? 0) }
        more.background { Badges(colour: p.hot, ink: p.hotInk, when: [AnyHashable(app.page), AnyHashable(app.paths), AnyHashable(app.turn), AnyHashable(app.counts)]) }.tabItem { Label("More", systemImage: "ellipsis") }.tag(Page.settings)
      }.onAppear { app.tabbed = true }
    }
  }
  private func count(_ p: Page) -> Int? { let n = p == .reminders ? app.counts.reminders.int : p == .replies ? app.counts.replies.int : p == .inbox ? app.mail : nil; return n == 0 ? nil : n }
  private func stack(_ x: Page) -> some View { NavigationStack(path: app.path(x)) { PageView(page: x).clear().navigationDestination(for: Route.self) { RouteView(route: $0).clear() } } }
  /// Pages without a tab of their own. Opening one from anywhere lands here, one step in.
  private var more: some View {
    NavigationStack(path: Binding { let x = app.page; return (Shell.tabs.contains(x) || x == .settings ? [] : [Route.page(x)]) + (Shell.tabs.contains(x) ? [] : app.paths[x] ?? []) } set: { new in
      guard let first = new.first else { app.paths[app.page] = []; app.paths[.settings] = []; app.page = .settings; return }
      if case .page(let x) = first { app.page = x; app.paths[x] = Array(new.dropFirst()) } else { app.paths[app.page] = new }
    }) {
      Sheet(title: "More", side: { Button("Go to anything", systemImage: "magnifyingglass") { app.finding = true }.buttonStyle(.main) }) {
        rows("Every day", [.inbox, .replies, .calendar, .alarms, .briefing, .touch, .goals, .training])
        rows("Look back", [.money, .year, .report, .trips, .map, .saved]) { link(.days("sleep"), "chart.bar", "Charts") }
        rows("Keep", [.journal, .notes, .links])
        rows(nil, [.search]) { link(.settings, Page.settings.icon, Page.settings.name) }
      }.clear().navigationDestination(for: Route.self) { RouteView(route: $0).clear() }
    }
  }
}
private extension Shell {
  @ViewBuilder func rows(_ name: String?, _ pages: [Page], @ViewBuilder and last: () -> some View = { EmptyView() }) -> some View {
    if let name { Heading(name) }
    VStack(spacing: 0) { ForEach(pages) { x in if x != pages.first { Rectangle().fill(p.line).frame(height: 1).padding(.leading, 58) }; NavigationLink(value: Route.page(x)) { MoreRow(icon: x.icon, name: x.name, n: count(x)) }.buttonStyle(.quiet) }; last() }.panel()
  }
  @ViewBuilder func link(_ r: Route, _ icon: String, _ name: String) -> some View { Rectangle().fill(p.line).frame(height: 1).padding(.leading, 58); NavigationLink(value: r) { MoreRow(icon: icon, name: name) }.buttonStyle(.quiet) }
}
#if os(iOS)
/// The numbers on the tabs, in the app's own colour. SwiftUI has no way to ask for that, so this asks the bar itself.
struct Badges: UIViewControllerRepresentable {
  let colour: Color, ink: Color
  /// What can make the system draw the bar again in its own red, such as opening the map.
  var when: [AnyHashable] = []
  func makeUIViewController(context: Context) -> Finder { Finder() }
  func updateUIViewController(_ c: Finder, context: Context) { c.look = (UIColor(colour), UIColor(ink)); c.paint() }
  final class Finder: UIViewController {
    var look: (UIColor, UIColor)?
    override func viewDidAppear(_ animated: Bool) { super.viewDidAppear(animated); paint() }
    func paint() { for wait in [0, 0.3, 1.2] { paint(after: wait) } }
    private func paint(after: Double) { DispatchQueue.main.asyncAfter(deadline: .now() + after) { [weak self] in guard let self, let (c, i) = look, let bar = tabBarController?.tabBar ?? view.window.flatMap(Self.bar) else { return }
      // Each way of drawing the bar has its own, and which one is used depends on the iPhone.
      let look = { (was: UITabBarAppearance) in let a = was.copy() as? UITabBarAppearance ?? was; for l in [a.stackedLayoutAppearance, a.inlineLayoutAppearance, a.compactInlineLayoutAppearance] { for s in [l.normal, l.selected] { s.badgeBackgroundColor = c; s.badgeTextAttributes = [.foregroundColor: i] } }; return a }
      bar.standardAppearance = look(bar.standardAppearance); if let e = bar.scrollEdgeAppearance { bar.scrollEdgeAppearance = look(e) }
      for x in bar.items ?? [] { if let o = x.standardAppearance { x.standardAppearance = look(o) }; if let o = x.scrollEdgeAppearance { x.scrollEdgeAppearance = look(o) }; x.badgeColor = c; for s in [UIControl.State.normal, .selected] { x.setBadgeTextAttributes([.foregroundColor: i], for: s) } }
    } }
    private static func bar(_ v: UIView) -> UITabBar? { v as? UITabBar ?? v.subviews.lazy.compactMap { bar($0) }.first }
  }
}
#else
struct Badges: View { let colour: Color, ink: Color; var when: [AnyHashable] = []; var body: some View { EmptyView() } }
#endif
struct Count: View { @Environment(\.paint) private var p; let n: Int; var body: some View { Text(n.formatted()).font(.system(size: 12, weight: .bold)).padding(.horizontal, 7).padding(.vertical, 2).background(Capsule().fill(p.hot)).foregroundStyle(p.hotInk) } }
struct MoreRow: View { @Environment(\.paint) private var p; let icon: String, name: String; var n: Int?; var body: some View { HStack(spacing: 14) { Image(systemName: icon).frame(width: 26).foregroundStyle(p.hot); Text(name).font(.system(size: 16, weight: .medium)); Spacer(); if let n { Count(n: n) }; Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(p.soft) }.padding(.horizontal, 18).frame(minHeight: 50) } }

extension View {
  /// Lets the harbour show through, with nothing drawn over the top of it.
  func clear() -> some View {
    #if os(iOS)
    self.toolbarBackground(.hidden, for: .navigationBar).navigationBarTitleDisplayMode(.inline).background(SeeThrough()).scrollContentBackground(.hidden).overlay { Strip() }
    #else
    self.scrollContentBackground(.hidden)
    #endif
  }
}
#if os(iOS)
/// Navigation puts an opaque sheet behind each page. This makes the ones above it clear, and gives each page the harbour of its own so pushes do not show through one another.
struct SeeThrough: View { @Environment(\.paint) private var p; var body: some View { Harbour(p: p) } }
#endif

struct PageView: View {
  let page: Page
  var body: some View {
    switch page {
    case .home: HomeView(); case .briefing: BriefingView(); case .ask: AskView(); case .inbox: InboxView(); case .calendar: CalendarView(); case .alarms: AlarmsView(); case .people: PeopleView(); case .touch: TouchView(); case .events: CalendarView(); case .reminders: RemindersView(); case .replies: RepliesView()
    case .goals: GoalsView(); case .training: TrainingView(); case .journal: JournalView(day: nil); case .notes: NotesView(); case .money: MoneyView(); case .trips: TripsView(); case .map: MapView(); case .year: YearView(); case .saved: SavedView(); case .report: ReportView(); case .links: LinksView(); case .search: SearchView(); case .settings: SettingsView()
    }
  }
}
struct RouteView: View {
  let route: Route
  var body: some View {
    switch route {
    case .page(let p): PageView(page: p); case .person(let id): PersonView(id: id); case .event(let r): EventView(ref: r); case .days(let w): DaysView(what: w); case .note(let id): NoteView(id: id)
    case .chat(let r, let n): ChatView(ref: r, name: n); case .email(let r): EmailView(ref: r); case .journal(let d): JournalView(day: d); case .trip(let t): TripView(id: t); case .apple(let r): AppleNoteView(ref: r); case .mail(let t): MailView(t: t); case .settings: SettingsView()
    }
  }
}

/// For Siri, Shortcuts and Spotlight. They need no extension, so they work however the app was installed.
struct AddReminder: AppIntent {
  static let title: LocalizedStringResource = "Add a reminder"; static let description = IntentDescription("Adds a reminder to Sauron, which passes it on to Apple Reminders.")
  @Parameter(title: "Reminder", requestValueDialog: "What should I remind you about?") var what: String; @Parameter(title: "When") var when: Date?
  @MainActor func perform() async throws -> some IntentResult & ProvidesDialog { try await Sauron.shared.client.post("reminders/add", ["title": what, "due": when.map(Day.iso)]); Sauron.shared.turn += 1; return .result(dialog: "Added \(what).") }
}
struct AddToJournal: AppIntent {
  static let title: LocalizedStringResource = "Add to today\u{2019}s journal"; static let description = IntentDescription("Adds a line to today in your journal.")
  @Parameter(title: "Words", requestValueDialog: "What happened?") var words: String
  @MainActor func perform() async throws -> some IntentResult & ProvidesDialog {
    let c = Sauron.shared.client, j = try await c.get("journal"), body = [j.body.text, "- " + words].compactMap { $0 }.joined(separator: "\n")
    let r = try await c.post("journal", ["day": j.day.str, "body": body, "rev": j.rev.str, "people": j.people.list.map { ["id": $0.id.int ?? 0, "as": $0["as"].str] }]); if r.clash.on { throw Fail(message: "The journal changed while I was writing. Try again.") }
    Sauron.shared.turn += 1; return .result(dialog: "Written down.")
  }
}
struct OpenBriefing: AppIntent { static let title: LocalizedStringResource = "Open my briefing"; static let openAppWhenRun = true; @MainActor func perform() async throws -> some IntentResult { Sauron.shared.go(.briefing); return .result() } }
struct OpenCheckIn: AppIntent { static let title: LocalizedStringResource = "Write about today"; static let openAppWhenRun = true; @MainActor func perform() async throws -> some IntentResult { Sauron.shared.outline = true; Sauron.shared.go(.journal); return .result() } }
struct Shortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(intent: OpenBriefing(), phrases: ["Open my \(.applicationName) briefing", "\(.applicationName) briefing"], shortTitle: "Briefing", systemImageName: "sun.horizon")
    AppShortcut(intent: UpdateAlarms(), phrases: ["Update my \(.applicationName) alarms"], shortTitle: "Update my alarms", systemImageName: "alarm")
    AppShortcut(intent: OpenCheckIn(), phrases: ["Write in \(.applicationName)", "\(.applicationName) check in"], shortTitle: "Write about today", systemImageName: "book.closed")
    AppShortcut(intent: AddReminder(), phrases: ["Add a reminder in \(.applicationName)", "Remind me with \(.applicationName)"], shortTitle: "Add a reminder", systemImageName: "bell")
    AppShortcut(intent: AddToJournal(), phrases: ["Add to my \(.applicationName) journal"], shortTitle: "Add to the journal", systemImageName: "square.and.pencil")
  }
}
