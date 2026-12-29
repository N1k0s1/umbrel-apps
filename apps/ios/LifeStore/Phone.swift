// Apple Reminders from the phone, without the Mac. SWITCHED OFF, and it has to stay off until the server changes.
//
// Life Store knows a reminder by calendarItemIdentifier, which Apple describes as a local identifier that a full sync
// loses. The phone and the Mac each have their own for the same reminder, so with both sending, every reminder would
// appear twice, and a change waiting for one would fail on the other. calendarItemExternalIdentifier is the one Apple
// says works across devices. To turn this on: have the server and the Mac helper match on that one (the helper's
// change makes macOS ask for permission again), test with one reminder on both devices, add
// NSRemindersFullAccessUsageDescription and UIBackgroundModes (fetch) to Info.plist, add a field that calls
// Keychain.save, then set syncs to true.
//
// The rules for reading and changing reminders are not copied here. build.sh takes them from
// life-store/agent/reminders/main.swift, with generate.sh.
import BackgroundTasks
import Foundation
import Security
import UIKit

@MainActor final class Phone {
  nonisolated static let syncs = false
  nonisolated static let task = "store.life.reminders"
  static let shared = Phone()
  private var busy = false

  private func once() async {
    guard Self.syncs, !busy, let token = Keychain.read(), let home = Address.tidy(UserDefaults.standard.string(forKey: "address") ?? "") else { return }
    busy = true; defer { busy = false }
    do { try await round(Config(url: home.appendingPathComponent("ingest/v1/reminders"), token: token, device: "iphone")) } catch { log(words(error)) }
  }
  func whileOpen() async {
    plan()
    while UIApplication.shared.applicationState == .active { await once(); try? await Task.sleep(for: .seconds(30)) }
  }
  func inBackground() async { plan(); await once() }
  /// iOS decides when, and how often.
  private func plan() {
    let next = BGAppRefreshTaskRequest(identifier: Self.task)
    next.earliestBeginDate = Date(timeIntervalSinceNow: 30 * 60)
    try? BGTaskScheduler.shared.submit(next)
  }
}

/// The device token, kept on this phone only.
enum Keychain {
  private static let place: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "store.life.app", kSecAttrAccount as String: "device-token"]
  static func read() -> String? {
    var found: CFTypeRef?
    let ask = place.merging([kSecReturnData as String: true]) { a, _ in a }
    guard SecItemCopyMatching(ask as CFDictionary, &found) == errSecSuccess, let d = found as? Data else { return nil }
    return String(data: d, encoding: .utf8)
  }
  @discardableResult static func save(_ token: String) -> Bool {
    SecItemDelete(place as CFDictionary)
    let add = place.merging([kSecValueData as String: Data(token.utf8), kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]) { a, _ in a }
    return SecItemAdd(add as CFDictionary, nil) == errSecSuccess
  }
}
