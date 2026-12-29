// Taps through the app on a simulated iPhone, the way somebody would on the first day, and keeps a picture of each step.
import XCTest

final class Taps: XCTestCase {
  let app = XCUIApplication(bundleIdentifier: "store.life.phone")
  func shot(_ name: String) { let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot()); a.name = name; a.lifetime = .keepAlways; add(a) }
  func link(_ name: String) -> XCUIElement { app.webViews.links.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch }

  /// Empties a box and types in it, once it is really ready for typing.
  func fill(_ box: XCUIElement, _ words: String) {
    if app.buttons["Continue"].exists { app.buttons["Continue"].tap() }
    for _ in 1...5 {
      box.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.5)).tap() // after the last letter, so deleting takes all of it
      if app.keyboards.firstMatch.waitForExistence(timeout: 4) { break }
    }
    sleep(1); box.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 20) + words)
  }

  func testFirstDay() throws {
    continueAfterFailure = false
    app.launch()

    // The address: a wrong one, one that does not answer, then the right one.
    let address = app.textFields.firstMatch
    XCTAssert(address.waitForExistence(timeout: 60), "asks for the address"); shot("1 first open")
    fill(address, "not an address\n")
    XCTAssert(app.staticTexts.containing(NSPredicate(format: "label CONTAINS 'does not look like'")).firstMatch.waitForExistence(timeout: 10), "says a wrong address is wrong"); shot("2 wrong address")
    fill(address, "127.0.0.1:9")
    XCTAssertEqual(address.value as? String, "127.0.0.1:9"); address.typeText("\n")
    XCTAssert(app.staticTexts["Is Tailscale on?"].waitForExistence(timeout: 30), "says when nothing answers"); shot("3 out of reach")
    app.buttons["Change address"].tap()
    XCTAssert(address.waitForExistence(timeout: 10)); fill(address, "127.0.0.1:18099\n")

    let password = app.webViews.secureTextFields.firstMatch
    XCTAssert(password.waitForExistence(timeout: 60), "shows the page"); shot("4 sign in")
    password.tap(); password.typeText("setup-password\n")
    XCTAssert(link("People").waitForExistence(timeout: 60), "signs in"); sleep(3); shot("5 home")

    link("Ask").tap(); sleep(3); shot("6 ask")
    link("To do").tap(); sleep(3); shot("7 to do")
    link("People").tap()
    let search = app.webViews.searchFields.firstMatch; XCTAssert(search.waitForExistence(timeout: 20)); sleep(2); shot("8 people")
    search.tap(); search.typeText("mia"); sleep(2); shot("9 people with the keyboard")

    app.terminate(); app.launch()
    XCTAssert(link("People").waitForExistence(timeout: 60), "is still signed in after closing"); sleep(3); shot("10 opened again")
  }
}
