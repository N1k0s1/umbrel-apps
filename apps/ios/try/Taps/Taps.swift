// Taps through the app on a simulated iPhone, the way somebody would on the first day, and keeps a picture of each step.
import XCTest

final class Taps: XCTestCase {
  let app = XCUIApplication(bundleIdentifier: "store.life.phone")
  /// GitHub runs this on a small machine that a simulated phone fills completely, so every wait here is a long one.
  func shot(_ name: String) { let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot()); a.name = name; a.lifetime = .keepAlways; add(a) }
  func link(_ name: String) -> XCUIElement { app.webViews.links.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch }

  /// What was on the screen when something did not happen, which is most of the answer.
  override func record(_ issue: XCTIssue) { shot("0 when it failed"); super.record(issue) }

  /// Empties a box, types in it once it is really ready for typing, and presses Return.
  func fill(_ box: XCUIElement, _ words: String) {
    if app.buttons["Continue"].exists { app.buttons["Continue"].tap() }
    sleep(2) // the keyboard from before may still be on its way out
    for _ in 1...5 {
      box.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.5)).tap() // after the last letter, so deleting takes all of it
      if app.keyboards.firstMatch.waitForExistence(timeout: 4) { break }
    }
    sleep(1); box.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 20) + words)
    // A slow machine is still typing for a while after this returns.
    let typed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", words), object: box)
    XCTAssertEqual(XCTWaiter.wait(for: [typed], timeout: 40), .completed, "the box says \(box.value ?? "nothing") and not \(words)")
    box.typeText("\n")
  }

  func testFirstDay() throws {
    continueAfterFailure = false
    app.launch()

    // The address: a wrong one, one that does not answer, then the right one.
    let address = app.textFields.firstMatch
    XCTAssert(address.waitForExistence(timeout: 120), "asks for the address"); shot("1 first open")
    fill(address, "not an address")
    XCTAssert(app.staticTexts.containing(NSPredicate(format: "label CONTAINS 'does not look like'")).firstMatch.waitForExistence(timeout: 30), "says a wrong address is wrong"); shot("2 wrong address")
    fill(address, "127.0.0.1:18098")
    XCTAssert(app.staticTexts["Is Tailscale on?"].waitForExistence(timeout: 120), "says when nothing answers"); shot("3 out of reach")
    app.buttons["Change address"].tap()
    // Port 9 is one the web view refuses to open at all, which once left an empty screen.
    XCTAssert(address.waitForExistence(timeout: 30)); fill(address, "127.0.0.1:9")
    XCTAssert(app.staticTexts["Is Tailscale on?"].waitForExistence(timeout: 120), "says so for an address it will not open")
    app.buttons["Change address"].tap()
    XCTAssert(address.waitForExistence(timeout: 30)); fill(address, "127.0.0.1:18099")

    let password = app.webViews.secureTextFields.firstMatch
    XCTAssert(password.waitForExistence(timeout: 120), "shows the page"); shot("4 sign in")
    password.tap(); password.typeText("setup-password\n")
    XCTAssert(link("People").waitForExistence(timeout: 120), "signs in"); sleep(3); shot("5 home")

    // A finger on the card itself, below its title.
    let title = link("Sleep"); for _ in 1...6 where !title.isHittable { app.swipeUp() }
    title.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).withOffset(CGVector(dx: 60, dy: 34)).tap()
    XCTAssert(app.webViews.buttons["Month"].waitForExistence(timeout: 60), "a card on Home opens"); sleep(1); shot("6 sleep")
    link("Ask").tap(); sleep(3); shot("7 ask")
    link("To do").tap(); sleep(3); shot("8 to do")
    link("People").tap()
    let search = app.webViews.searchFields.firstMatch; XCTAssert(search.waitForExistence(timeout: 60)); sleep(2); shot("9 people")
    search.tap(); search.typeText("mia"); sleep(2); shot("10 people with the keyboard")

    app.terminate(); app.launch()
    XCTAssert(link("People").waitForExistence(timeout: 120), "is still signed in after closing"); sleep(3); shot("11 opened again")
  }
}
