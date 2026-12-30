import Foundation
import Observation

struct Fail: LocalizedError { let message: String; var status = 0; var errorDescription: String? { message } }

/// Talks to Sauron with the same calls its own pages make. The sign-in is a cookie, which the system keeps between launches.
@MainActor @Observable final class Client {
  private(set) var base: URL?
  var signedIn = true
  private(set) var version: String?
  @ObservationIgnored private var since = Date.distantPast // when this sign-in began, so an answer to something asked before it does not end it
  @ObservationIgnored private let session: URLSession = {
    let c = URLSessionConfiguration.default; c.httpCookieStorage = .shared; c.httpShouldSetCookies = true; c.timeoutIntervalForRequest = 30; c.requestCachePolicy = .reloadIgnoringLocalCacheData; c.waitsForConnectivity = false
    return URLSession(configuration: c)
  }()

  init() {
    var saved = UserDefaults.standard.string(forKey: "address")
    #if os(macOS)
    if saved == nil { saved = try? String(contentsOf: FileManager.default.homeDirectoryForCurrentUser.appending(path: ".config/life-store/url"), encoding: .utf8) }
    #endif
    if let forced = ProcessInfo.processInfo.environment["SAURON_URL"] { saved = forced }
    base = saved.flatMap(Address.tidy)
  }
  func use(_ typed: String) throws { guard let u = Address.tidy(typed) else { throw Fail(message: "That address could not be read.") }; base = u; UserDefaults.standard.set(u.absoluteString, forKey: "address") }
  func forget() { base = nil; UserDefaults.standard.removeObject(forKey: "address") }

  func url(_ path: String, _ query: [String: String?] = [:]) -> URL? {
    guard let base, var c = URLComponents(url: base, resolvingAgainstBaseURL: false) else { return nil }
    let parts = path.split(separator: "?", maxSplits: 1); c.path = "/api/" + parts[0]
    var items = parts.count > 1 ? URLComponents(string: "?" + parts[1])?.queryItems ?? [] : []
    items += query.compactMap { k, v in v.map { URLQueryItem(name: k, value: $0) } }.sorted { $0.name < $1.name }
    if !items.isEmpty { c.queryItems = items; c.percentEncodedQuery = c.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B") }
    return c.url
  }
  private func request(_ path: String, _ query: [String: String?] = [:], body: [String: Any?]? = nil) throws -> URLRequest {
    guard let u = url(path, query) else { throw Fail(message: "Add the address of Sauron first.") }
    var r = URLRequest(url: u)
    if let body { r.httpMethod = "POST"; r.setValue("application/json", forHTTPHeaderField: "content-type"); r.httpBody = try JSONSerialization.data(withJSONObject: body.mapValues { $0 ?? NSNull() }) }
    return r
  }
  private func check(_ res: URLResponse, _ data: Data?, path: String, asked: Date) throws {
    guard let h = res as? HTTPURLResponse else { return }
    if let v = h.value(forHTTPHeaderField: "x-version") { version = v }
    if h.statusCode == 401, path != "login" { if asked > since { signedIn = false }; throw Fail(message: "Sign in first.", status: 401) }
    guard (200..<300).contains(h.statusCode) else { throw Fail(message: data.flatMap { try? J.read($0) }?.error.text ?? "Sauron said \(h.statusCode).", status: h.statusCode) }
  }
  private func plain(_ e: Error) -> Error {
    guard let u = e as? URLError else { return e }
    switch u.code {
    case .cancelled: return CancellationError()
    case .notConnectedToInternet: return Fail(message: "You are offline.")
    case .timedOut, .cannotConnectToHost, .cannotFindHost, .networkConnectionLost, .dnsLookupFailed: return Fail(message: "Sauron cannot be reached. Check that Tailscale is on.")
    default: return Fail(message: u.localizedDescription)
    }
  }
  func get(_ path: String, _ query: [String: String?] = [:]) async throws -> J { try await send(request(path, query), path) }
  @discardableResult func post(_ path: String, _ body: [String: Any?] = [:]) async throws -> J { try await send(request(path, body: body), path) }
  private func send(_ r: URLRequest, _ path: String) async throws -> J {
    let asked = Date.now; do { let (data, res) = try await session.data(for: r); try check(res, data, path: path, asked: asked); return data.isEmpty ? .none : try J.read(data) } catch { throw plain(error) }
  }
  func login(_ password: String) async throws { try await post("login", ["password": password]); since = .now; signedIn = true }
  func signOut() { if let base { for c in HTTPCookieStorage.shared.cookies(for: base) ?? [] { HTTPCookieStorage.shared.deleteCookie(c) } }; signedIn = false }
  func data(_ path: String, _ query: [String: String?] = [:]) async throws -> Data { let asked = Date.now; do { let (d, res) = try await session.data(for: request(path, query)); try check(res, nil, path: path, asked: asked); return d } catch { throw plain(error) } }
  /// An answer that arrives a line at a time.
  func lines(_ path: String, _ body: [String: Any?]) async throws -> AsyncThrowingStream<J, Error> {
    let asked = Date.now, (bytes, res) = try await { do { return try await session.bytes(for: request(path, body: body)) } catch { throw plain(error) } }()
    if let h = res as? HTTPURLResponse, h.statusCode != 200 { var d = Data(); for try await b in bytes { d.append(b) }; try check(res, d, path: path, asked: asked) }
    return AsyncThrowingStream { c in
      let t = Task { do { for try await l in bytes.lines { if let j = try? J.read(Data(l.utf8)) { c.yield(j) } }; c.finish() } catch { c.finish(throwing: error) } }
      c.onTermination = { _ in t.cancel() }
    }
  }
}
