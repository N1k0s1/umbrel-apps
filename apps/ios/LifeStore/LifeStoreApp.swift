// Sauron for the iPhone: asks for the address once, then shows the pages.
import SwiftUI
import WebKit

@main struct LifeStoreApp: App {
  @Environment(\.scenePhase) private var phase
  var body: some Scene {
    WindowGroup { Start() }
      .onChange(of: phase) { _, now in if now == .active, Phone.syncs { Task { await Phone.shared.whileOpen() } } }
      .backgroundTask(.appRefresh(Phone.task)) { if Phone.syncs { await Phone.shared.inBackground() } }
  }
}

struct Start: View {
  // Also shown in the Settings app, so it can be changed later (Settings.bundle).
  @AppStorage("address") private var address = ""
  var body: some View {
    if let home = Address.tidy(address) { Pages(home: home) { address = "" }.id(home) } else { Welcome { address = $0.absoluteString } }
  }
}

// MARK: The first screen

struct Welcome: View {
  let done: (URL) -> Void
  @State private var typed = ""
  @State private var wrong = false
  @FocusState private var typing: Bool

  var body: some View {
    ZStack {
      Color("Launch").ignoresSafeArea()
      VStack(alignment: .leading, spacing: 16) {
        Text("Where is Sauron?").font(.title.bold())
        Text("Type the address you use in Safari. Tailscale needs to be on.").foregroundStyle(.secondary)
        TextField("umbrel.local:9900", text: $typed)
          .keyboardType(.URL).textContentType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled().submitLabel(.go)
          .focused($typing).padding(.horizontal, 16).frame(minHeight: 52).background(.white.opacity(0.1), in: .rect(cornerRadius: 14))
          .contentShape(.rect).onTapGesture { typing = true } // all of the box, and not only its line of text
          .accessibilityLabel("Address").onSubmit(open)
        if wrong { Text("That does not look like an address. It should be like http://umbrel.local:9900").font(.callout).foregroundStyle(.orange) }
        Button(action: open) { Text("Open").fontWeight(.semibold).foregroundStyle(.black).frame(maxWidth: .infinity, minHeight: 52).background(.orange, in: .rect(cornerRadius: 14)) }
          .buttonStyle(.plain)
      }.frame(maxWidth: 420).padding(24)
    }.tint(.orange).preferredColorScheme(.dark).onAppear { typing = true }
  }
  /// The keyboard goes away with Return, and a tap on the box brings it back. Asking for it again here made iOS drop it after one letter.
  private func open() { if let u = Address.tidy(typed) { done(u) } else { wrong = true } }
}

// MARK: The pages

/// Holds the web view while SwiftUI redraws around it.
@MainActor final class Holder: ObservableObject {
  let page: Page
  @Published var state = Page.State.loading
  @Published var shown = false
  @Published var colour = UIColor(named: "Launch") ?? .black
  @Published var file: Shared?
  @Published var message: String?
  @Published var question: String?
  private var answer: ((Bool) -> Void)?
  private var watching: NSKeyValueObservation?
  private let pull = UIRefreshControl()

  struct Shared: Identifiable { let url: URL; var id: URL { url } }

  init(home: URL) {
    page = Page(home: home)
    page.openOutside = { UIApplication.shared.open($0) }
    page.saved = { [weak self] in self?.file = Shared(url: $0) }
    page.say = { [weak self] in self?.message = $0 }
    page.ask = { [weak self] text in
      guard let self, question == nil else { return false }
      return await withCheckedContinuation { c in self.answer = { c.resume(returning: $0) }; self.question = text }
    }
    page.folder = {
      let f = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
      try? FileManager.default.createDirectory(at: f, withIntermediateDirectories: true)
      return f
    }
    page.changed = { [weak self] in
      guard let self else { return }
      state = $0
      if $0 == .showing { shown = true }
      if $0 != .loading { pull.endRefreshing() }
    }
    let web = page.web
    web.isOpaque = false; web.backgroundColor = .clear; web.scrollView.backgroundColor = .clear
    web.scrollView.contentInsetAdjustmentBehavior = .never // the pages leave room for the home bar themselves
    pull.tintColor = .white
    pull.addAction(UIAction { [weak self] _ in self?.page.reload() }, for: .valueChanged)
    web.scrollView.refreshControl = pull
    watching = web.observe(\.themeColor, options: [.initial, .new]) { [weak self] web, _ in
      MainActor.assumeIsolated { if let c = web.themeColor { self?.colour = c; self?.pull.tintColor = c.cgColor.isDark ? .white : .black } }
    }
    page.load(home)
  }
  func reply(_ yes: Bool) { answer?(yes); answer = nil; question = nil }

  /// The page picks its own look from whether the phone is in dark mode, so it must see the phone's setting and not the one used for the clock at the top.
  func followPhone() { page.web.overrideUserInterfaceStyle = UIScreen.main.traitCollection.userInterfaceStyle }
}

struct WebView: UIViewRepresentable {
  let web: WKWebView
  func makeUIView(context: Context) -> WKWebView { web }
  func updateUIView(_ view: WKWebView, context: Context) {}
}

struct Pages: View {
  @StateObject private var holder: Holder
  @Environment(\.scenePhase) private var phase
  let change: () -> Void

  init(home: URL, change: @escaping () -> Void) { _holder = StateObject(wrappedValue: Holder(home: home)); self.change = change }

  var body: some View {
    ZStack {
      Color(uiColor: holder.colour).ignoresSafeArea()
      // Below the clock, and right to the bottom edge. The web view moves for the keyboard by itself.
      WebView(web: holder.page.web).ignoresSafeArea(.all, edges: .bottom).opacity(holder.state == .unreachable || !holder.shown ? 0 : 1)
      if holder.state == .unreachable { lost } else if !holder.shown { ProgressView().controlSize(.large) }
    }
    .preferredColorScheme(holder.colour.cgColor.isDark ? .dark : .light)
    .onAppear { holder.followPhone() }
    .onChange(of: phase) { _, now in if now == .active { holder.followPhone(); holder.page.retry() } } // Tailscale may have been turned on meanwhile
    .sheet(item: $holder.file) { Share(file: $0.url) }
    .alert(holder.message ?? "", isPresented: Binding(get: { holder.message != nil }, set: { if !$0 { holder.message = nil } })) { Button("OK") {} }
    .alert(holder.question ?? "", isPresented: Binding(get: { holder.question != nil }, set: { if !$0 { holder.reply(false) } })) {
      Button("Cancel", role: .cancel) { holder.reply(false) }
      Button("OK") { holder.reply(true) }
    }
  }

  private var lost: some View {
    VStack(spacing: 14) {
      Image(systemName: "wifi.slash").font(.system(size: 40)).foregroundStyle(.secondary).accessibilityHidden(true)
      Text("Is Tailscale on?").font(.title2.bold())
      Text("There was no answer from \(holder.page.home.host() ?? "your server"). Turn Tailscale on, then try again.").multilineTextAlignment(.center).foregroundStyle(.secondary)
      Button { holder.page.reload() } label: { Text("Try again").fontWeight(.semibold).frame(minWidth: 140, minHeight: 32) }.buttonStyle(.borderedProminent)
      Button("Open Tailscale") { UIApplication.shared.open(URL(string: "tailscale://")!) }.frame(minHeight: 44)
      Button("Change address", action: change).frame(minHeight: 44)
    }.frame(maxWidth: 340).padding(24)
  }
}

/// A download goes to the share sheet, to save to Files or send on.
struct Share: UIViewControllerRepresentable {
  let file: URL
  func makeUIViewController(context: Context) -> UIActivityViewController { UIActivityViewController(activityItems: [file], applicationActivities: nil) }
  func updateUIViewController(_ c: UIActivityViewController, context: Context) {}
}
