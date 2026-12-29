// The Sauron pages in a web view: links, files, questions and what to do when the server cannot be reached.
// Used by the Mac and iPhone apps, which add the window around it.
import Foundation
import os
import WebKit

@MainActor final class Page: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
  enum State { case loading, showing, unreachable }

  let home: URL
  let web: WKWebView
  private(set) var state = State.loading { didSet { if state != oldValue { changed(state) } } }
  private var wanted: URL
  /// Whether any page has really come. Until then there is nothing behind the first screen, so an end to loading can only mean out of reach.
  private var arrived = false
  private let notes = Logger(subsystem: "store.life", category: "page")
  private var files: [ObjectIdentifier: URL] = [:]

  var changed: (State) -> Void = { _ in }
  var openOutside: (URL) -> Void = { _ in }
  var saved: (URL) -> Void = { _ in }
  var say: (String) -> Void = { _ in }
  /// Asks a yes or no question from the page.
  var ask: (String) async -> Bool = { _ in false }
  /// The folder a download goes in.
  var folder: () -> URL = { FileManager.default.temporaryDirectory }

  init(home: URL) {
    self.home = home; wanted = home
    let settings = WKWebViewConfiguration()
    settings.websiteDataStore = .default() // keeps the sign-in between launches
    web = WKWebView(frame: .zero, configuration: settings)
    super.init()
    web.navigationDelegate = self; web.uiDelegate = self
    web.allowsBackForwardNavigationGestures = true
  }

  // MARK: Going places

  /// A short wait, so a server that is not there is noticed in seconds rather than a minute.
  func load(_ url: URL) {
    wanted = url; state = .loading
    web.load(URLRequest(url: url, cachePolicy: .useProtocolCachePolicy, timeoutInterval: 15))
  }
  func go(_ path: String) {
    guard let url = URL(string: path, relativeTo: home)?.absoluteURL else { return }
    guard state == .showing, url.path() != "/settings" else { return load(url) }
    // The pages move between themselves without loading again. Settings and the umbrelOS sign-in do not know how, so those load.
    let move = "if (!document.querySelector('#nav [data-nav]') || location.pathname === '/settings') return false; history.pushState(null, '', path); dispatchEvent(new PopStateEvent('popstate')); return true"
    web.callAsyncJavaScript(move, arguments: ["path": path], in: nil, in: .page) { [weak self] result in
      if case .success(let moved) = result, moved as? Bool == true { return }
      self?.load(url)
    }
  }
  func reload() { load(state == .unreachable ? wanted : web.url ?? wanted) }
  func retry() { if state == .unreachable { load(wanted) } }

  func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
    guard let u = web.url, ["http", "https"].contains(u.scheme?.lowercased()) else { notes.error("an empty page came"); settle(); return }
    arrived = true; wanted = u; state = .showing
  }
  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { settle() }
  /// Loading is over, one way or the other.
  private func settle() { state = arrived ? .showing : .unreachable }
  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { failed(error) }
  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { failed(error) }
  private func failed(_ error: Error) {
    let e = error as NSError; notes.error("\(e.domain, privacy: .public) \(e.code), arrived \(self.arrived)")
    if e.domain == NSURLErrorDomain, e.code == NSURLErrorCancelled { return }
    // The web view reports this when a page turned out to be a download, or a link that was opened elsewhere.
    if e.domain == "WebKitErrorDomain", e.code == 102 { if state == .loading { settle() }; return }
    if let u = e.userInfo[NSURLErrorFailingURLErrorKey] as? URL { wanted = u }
    state = .unreachable
  }
  /// The system can stop the page's process in the background, which leaves it blank.
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { reload() }

  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
    guard let url = action.request.url else { return .cancel }
    let place = Address.place(for: url, home: home, clicked: action.navigationType == .linkActivated)
    if action.shouldPerformDownload { return place == .here ? .download : .cancel }
    guard let frame = action.targetFrame, frame.isMainFrame else { return .allow } // a new window is settled below
    if place == .here { return .allow }
    if place == .outside { openOutside(url) }
    if state == .loading { settle() } // nothing else will say that this load is over
    return .cancel
  }
  func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse) async -> WKNavigationResponsePolicy {
    let http = response.response as? HTTPURLResponse
    if response.isForMainFrame, let http, http.statusCode >= 500 { state = .unreachable; return .cancel } // starting up, or being updated
    let attached = http?.value(forHTTPHeaderField: "content-disposition")?.lowercased().hasPrefix("attachment") == true
    return attached || !response.canShowMIMEType ? .download : .allow
  }
  func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    if let url = action.request.url {
      switch Address.place(for: url, home: home, clicked: true) {
      case .here: web.load(action.request) // one window, and Back returns
      case .outside: openOutside(url)
      case .nowhere: break
      }
    }
    return nil
  }

  // MARK: Questions from the page

  func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async { say(message) }
  func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async -> Bool { await ask(message) }

  // MARK: Files. Choosing one on the iPhone, with the camera or photos, is built in.

  func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
  func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }
  func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename name: String) async -> URL? {
    let to = Self.free(name, in: folder())
    files[ObjectIdentifier(download)] = to
    return to
  }
  func downloadDidFinish(_ download: WKDownload) { if let f = files.removeValue(forKey: ObjectIdentifier(download)) { saved(f) } }
  func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
    files[ObjectIdentifier(download)] = nil
    say("That file could not be downloaded. \(error.localizedDescription)")
  }
  /// "Receipt.pdf", then "Receipt 2.pdf", so nothing is written over.
  static func free(_ name: String, in folder: URL) -> URL {
    let plain = (name as NSString).lastPathComponent, first = folder.appendingPathComponent(plain.isEmpty || plain == "/" ? "Download" : plain)
    let stem = first.deletingPathExtension().lastPathComponent, end = first.pathExtension
    var to = first, n = 2
    while FileManager.default.fileExists(atPath: to.path) { to = folder.appendingPathComponent(end.isEmpty ? "\(stem) \(n)" : "\(stem) \(n).\(end)"); n += 1 }
    return to
  }

  #if os(macOS)
  func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo) async -> [URL]? {
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection; panel.canChooseDirectories = parameters.allowsDirectories
    guard let window = web.window else { return nil }
    return await panel.beginSheetModal(for: window) == .OK ? panel.urls : nil
  }
  #endif
}

extension CGColor {
  /// Whether white words are readable on it.
  var isDark: Bool {
    guard let c = converted(to: CGColorSpace(name: CGColorSpace.sRGB)!, intent: .defaultIntent, options: nil)?.components, c.count >= 3 else { return true }
    return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2] < 0.5
  }
}
