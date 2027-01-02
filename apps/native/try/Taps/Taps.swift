// Goes through the app on a simulated iPhone the way somebody would, and keeps a picture of each page.
import XCTest

final class Taps: XCTestCase {
  let app = XCUIApplication(bundleIdentifier: "store.life.phone")
  func shot(_ name: String) { let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot()); a.name = name; a.lifetime = .keepAlways; add(a) }
  func see(_ words: String, _ time: TimeInterval = 20, line: UInt = #line) { XCTAssert(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS[c] %@ OR value CONTAINS[c] %@", words, words)).firstMatch.waitForExistence(timeout: time), "cannot see \(words)", line: line) }
  func press(_ name: String, line: UInt = #line) { let b = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch; XCTAssert(b.waitForExistence(timeout: 20), "no button \(name)", line: line); let bar = app.tabBars.firstMatch
    for _ in 0..<8 where !b.isHittable || (bar.exists && !bar.frame.contains(b.frame) && b.frame.midY > bar.frame.minY - 12) { if b.frame.midY < 100 { app.swipeDown(velocity: .slow) } else { app.swipeUp(velocity: .slow) } }; b.tap() }
  /// Opens a menu and picks something in it. On a slow machine the first tap can land before the menu is ready, so it looks whether the menu closed.
  func pick(_ name: String, from menu: String, line: UInt = #line) { press(menu, line: line); let b = app.buttons.matching(NSPredicate(format: "label == %@ OR label MATCHES %@", name, NSRegularExpression.escapedPattern(for: name) + " [0-9,]+")).firstMatch; /* with its count, but not "Choose" and the name of an email */ XCTAssert(b.waitForExistence(timeout: 20), "no \(name) in \(menu)", line: line); usleep(600_000); for _ in 0..<4 { b.tap(); if b.waitForNonExistence(timeout: 2) { return } } }
  /// Taps just outside what is drawn, where a finger would still expect it to count.
  func nearly(_ name: String) { let b = app.buttons[name]; XCTAssert(b.waitForExistence(timeout: 20)); b.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).withOffset(CGVector(dx: 0, dy: 17)).tap() }
  func gone(_ words: String, line: UInt = #line) { XCTAssertFalse(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS[c] %@", words)).firstMatch.exists, "still shows \(words)", line: line) }
  /// How far down the screen something starts, from 0 at the top to 1 at the bottom.
  func height(_ words: String) -> CGFloat { app.buttons.matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch.frame.minY / app.frame.height }
  override func tearDown() { shot("99 the end") }
  func tab(_ name: String) { let b = app.tabBars.buttons[name]; XCTAssert(b.waitForExistence(timeout: 20)); b.tap() }
  func more(_ name: String) { tab("More"); if !app.staticTexts["More"].exists || !app.buttons[name].exists { tab("More") }; press(name) }
  func type(_ box: XCUIElement, _ words: String) { XCTAssert(box.waitForExistence(timeout: 20)); 
    // A slow machine can still be moving the page, so make sure this box has the keyboard, not the one before it.
    let has = { (box.value(forKey: "hasKeyboardFocus") as? Bool) ?? false }; for _ in 0..<5 where !has() { box.tap(); for _ in 0..<8 where !has() { usleep(400_000) } }; box.typeText(words) }

  func testEverything() throws {
    continueAfterFailure = false
    app.launchArguments = ["-scene", "dusk", "-hold", "14"]; app.launch()

    // Signing in: a wrong password is refused in words, then the right one opens Home.
    type(app.textFields.firstMatch, "127.0.0.1:18099"); shot("01 address"); press("Continue")
    let password = app.secureTextFields.firstMatch; type(password, "wrong\n"); see("Wrong password"); sleep(1); shot("02 wrong password")
    type(password, String(repeating: XCUIKeyboardKey.delete.rawValue, count: 8) + "setup-password\n")
    see("Worth doing"); see("Against a usual day"); sleep(2); shot("03 home"); app.swipeUp(); sleep(1); shot("04 home further down"); app.swipeUp(); sleep(1); shot("05 home further still"); app.swipeUp(); sleep(1); shot("06 home end")

    tab("Home"); tab("Ask"); see("It reads what"); type(app.textFields["Question"].exists ? app.textFields["Question"] : app.textViews["Question"], "What did I say I would do?"); press("Send"); see("bring the bag", 30); see("Mia is coming"); sleep(1); shot("07 ask"); press("Save"); see("Undo"); shot("08 ask saved")

    tab("People"); see("Mia Tane"); sleep(1); shot("09 people"); type(app.textFields["Search people"], "ruby"); see("Ruby Ngata"); sleep(1); shot("10 people search"); press("Ruby Ngata"); see("Last talked"); see("Message"); see("Call"); see("Could you let me know by Friday"); sleep(2); shot("11 person"); press("More for Ruby"); see("Add a note"); see("Copy as text"); sleep(1); shot("11 person more"); app.tapAway(); pick("Copy for AI", from: "More for Ruby"); see("Paste it into Claude"); press("Messages"); sleep(2); shot("12 messages"); app.scrollViews.firstMatch.swipeDown(); press("Change the picture"); see("Choose from your photos"); sleep(1); shot("13 picture"); press("Close")

    tab("To do"); see("Renew the library card"); shot("14 reminders"); type(app.textFields["Call the bank tomorrow 9am"], "buy sunscreen tomorrow 9am"); see("Buy sunscreen, tomorrow, 9:00"); sleep(1); shot("15 reminder typed"); press("Add"); see("Reminder added"); see("Tomorrow, 9:00"); see("Undo"); sleep(1); shot("15 reminder added")

    more("Briefing"); see("Weather in"); see("ring the boat shop"); if app.buttons["Write it now"].exists { press("Write it now") }; see("steady northeasterly", 40); shot("16 briefing"); press("Edit what goes"); see("What to write"); let ask = app.textViews.firstMatch.exists ? app.textViews.firstMatch : app.textFields.matching(NSPredicate(format: "label == %@", "What to write")).firstMatch; type(ask, " Talk like a pirate."); shot("16 briefing prompt"); press("Save"); see("the tide be fair", 40); shot("16 briefing again"); press("The Club"); sleep(2); shot("17 briefing one part")
    more("Money"); see("Where it went"); sleep(2); shot("18 money"); app.swipeUp(); sleep(1); shot("19 money further down"); for _ in 0..<8 where !app.staticTexts["Bought lately"].exists { app.swipeUp() }; see("Bought lately"); sleep(1); shot("20 payments"); for _ in 0..<8 where !app.buttons.matching(NSPredicate(format: "label CONTAINS '5 rides'")).firstMatch.isHittable { app.swipeDown(velocity: .slow) }; see("Scoot, 5 rides"); shot("20 payment named")
    more("Goals"); see("Meet a hundred"); press("One more"); see("35 of 100"); see("Gym four times"); shot("21 goals"); press("Today: Believe in it"); press("Tick it"); see("Done today"); more("Training"); see("Run, 5 km"); shot("21 training"); press("Gym"); press("Log it"); see("logged by you"); see("1 of 4"); shot("21 training logged")
    more("Journal"); press("Follow the outline"); let words = app.textViews["Journal entry"]; XCTAssert(words.waitForExistence(timeout: 10)); sleep(2); words.typeText("sailing with Mia"); sleep(2); shot("22 journal typing"); press("Done"); see("Saved", 15); shot("22 journal")
    more("Trips"); see("Los Angeles"); see("Passport"); shot("32 trips"); press("Wellington"); see("JQ 251"); see("9F"); sleep(1); shot("33 trip"); let first = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Photo 1 of'")).firstMatch; for _ in 0..<10 where !first.exists { app.swipeUp(velocity: .slow); usleep(500_000) }; press("Photo 1 of"); see("1 of 11"); sleep(1); shot("33 trip photo"); press("Close"); more("Saved posts"); see("How to splice a rope"); sleep(1); shot("34 saved"); press("Memes"); see("Sourdough"); type(app.textFields["Search what you saved"], "sourdough\n"); see("1 post"); shot("34 saved found"); more("Your year"); see("You talked to most"); sleep(1); shot("36 year"); more("Map"); see("photos in"); sleep(3); shot("37 map"); more("Monthly report"); see("In short"); shot("35 report"); press("Edit"); see("## In short"); press("Done")
    more("Notes"); see("Rigging list"); see("Boat jobs"); shot("23 notes"); press("Boat jobs"); see("Antifoul before March"); shot("23 apple note"); more("Calendar"); press("List"); see("Coming up"); sleep(2); shot("24 events"); press("Day"); more("Links"); see("Mentoring whiteboard"); shot("25 links"); more("Keep in touch"); sleep(2); shot("26 keep in touch"); more("Needs reply"); see("Could you let me know by Friday"); gone("Hi,"); sleep(1); shot("27 needs reply"); press("More for"); see("Never show this sender"); see("Next week"); sleep(1); shot("27 needs reply more"); app.tapAway(); pick("Tomorrow", from: "More for"); see("Back then at 8am"); press("Reply"); see("More for this email"); sleep(1); shot("27 email from needs reply")

    more("Search"); type(app.textFields.firstMatch, "photos\n"); see("Photos from Saturday"); press("Emails"); see("emails in this conversation"); sleep(1); shot("28 search"); app.buttons.matching(NSPredicate(format: "label CONTAINS 'emails in this conversation'")).firstMatch.tap(); see("Show one email"); sleep(1); shot("28 search opened"); more("Charts"); see("a day"); sleep(1); shot("29 charts"); tab("More"); tab("More"); see("Every day"); see("Look back"); sleep(1); shot("30 more"); app.swipeUp(); sleep(1); shot("30 more end"); press("Settings"); see("Morning and evening"); sleep(1); shot("30 settings"); tab("More"); see("Every day")

    // It is still signed in after being closed, and a link in a push opens the right page.
    app.terminate(); app.launch(); see("Worth doing"); XCUIDevice.shared.system.open(URL(string: "sauron://open/briefing")!)
    let ok = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons["Open"]; if ok.waitForExistence(timeout: 5) { ok.tap() }; see("Your briefing"); shot("31 opened from a link")
  }

  /// The inbox and the calendar, from signing in or already signed in.
  func testMailAndCalendar() throws {
    continueAfterFailure = false
    app.launchArguments = ["-scene", "dusk", "-hold", "14"]; app.launch()
    if app.textFields["100.64.0.1:38591"].waitForExistence(timeout: 6) { type(app.textFields.firstMatch, "127.0.0.1:18099"); press("Continue"); type(app.secureTextFields.firstMatch, "setup-password\n") }
    see("Worth doing")
    // The inbox: read one, write one and take it back, then let it go. The calendar: plan something in it.
    more("Inbox"); see("Can you bring the big van"); see("can only be read"); gone("Hi,"); sleep(1); shot("38 inbox"); XCTAssertLessThan(height("Can you bring the big van"), 0.34, "the first email starts too far down")
    press("Filter"); see("Promotions"); see("Drafts ready"); sleep(1); shot("38 inbox filter"); app.tapAway(); pick("Starred", from: "Filter"); see("Filter: Starred"); pick("Primary", from: "Filter"); see("Filter: Primary"); pick("Choose", from: "More for the inbox"); see("0 chosen"); sleep(1); shot("38 inbox choosing"); press("Done")
    // A short drag does nothing, and a long one to the right reminds.
    let line = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Can you bring the big van'")).firstMatch, from = { (x: CGFloat) in line.coordinate(withNormalizedOffset: CGVector(dx: x, dy: 0.5)) }
    from(0.5).press(forDuration: 0.05, thenDragTo: from(0.64)); sleep(1); see("Can you bring the big van"); gone("Reminder added"); from(0.25).press(forDuration: 0.05, thenDragTo: from(0.9)); see("Reminder added for tomorrow"); sleep(1); shot("38 inbox swiped"); gone("More for this email")
    // To the left archives. This account can only be read, so it asks to be allowed first.
    let other = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Minutes from Weekly planning'")).firstMatch; other.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).press(forDuration: 0.05, thenDragTo: other.coordinate(withNormalizedOffset: CGVector(dx: 0.25, dy: 0.5))); see("Open Google"); press("Cancel")
    press("Unread, Ruby Ngata"); see("Let me know by Friday"); sleep(1); shot("39 email"); press("More for this email"); see("Mark unread"); see("Forward"); see("Remind me"); sleep(1); shot("39 email more"); app.tapAway(); pick("Unstar", from: "More for this email"); sleep(2); pick("Star", from: "More for this email"); sleep(2); press("Reply"); see("wrote:"); let letter = app.textViews["Message"]; XCTAssert(letter.waitForExistence(timeout: 10)); letter.tap(); letter.typeText("I can bring it. "); shot("40 reply"); press("Send"); see("Sending"); press("Undo"); see("I can bring it", 15); press("Send"); see("Sending"); see("Sent.", 25); shot("41 sent")
    more("Inbox"); press("Allow changes"); see("Open Google"); sleep(1); shot("42 allow"); press("Cancel"); nearly("Hide this"); sleep(1); gone("can only be read"); press("More for the inbox"); see("Allow changes to work"); app.tapAway()
    more("Calendar"); see("Dentist"); press("3 days"); see(" to "); sleep(1); shot("43 three days"); press("Week"); sleep(2); shot("44 week"); press("Month"); sleep(2); shot("45 month"); press("Day"); see("Dentist"); sleep(1); shot("45 one day"); press("New event"); type(app.textFields["What"], "Sail with Mia"); sleep(1); shot("46 new event"); press("Save"); see("Saved."); sleep(1); shot("47 event saved"); if !app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Sail with Mia'")).firstMatch.waitForExistence(timeout: 6) { press("After") }; press("Sail with Mia") /* after half past eleven at night, the next half hour is tomorrow */; press("Change"); see("Change event"); sleep(1); shot("48 change event"); press("Cancel"); press("Call it off"); see("Call it off?"); sleep(1); shot("49 call it off"); press("Yes, call it off"); see("Called off")
  }

  /// A draft under an email, what Ask may do, and an alarm. Named to run last, because the first one signs in.
  func testMusic() throws {
    continueAfterFailure = false
    app.launchArguments = ["-scene", "dusk", "-hold", "14"]; app.launch()
    if app.textFields["100.64.0.1:38591"].waitForExistence(timeout: 6) { type(app.textFields.firstMatch, "127.0.0.1:18099"); press("Continue"); type(app.secureTextFields.firstMatch, "setup-password\n") }
    tab("Ask"); see("It reads what"); type(app.textFields["Question"].exists ? app.textFields["Question"] : app.textViews["Question"], "Play Harvest Moon"); press("Send"); see("Where?", 30); see("Play Harvest Moon on Den"); XCTAssertFalse(app.buttons["Play Harvest Moon on Shed"].exists); sleep(1); shot("70 where to play")
    press("Play Harvest Moon on Den"); see("Pause"); see("Previous song"); sleep(2); shot("71 playing"); press("Pause"); see("Play"); press("Next song"); see("Old Man"); sleep(2); shot("72 next song")
    press("New chat"); type(app.textFields["Question"].exists ? app.textFields["Question"] : app.textViews["Question"], "What is playing?"); press("Send"); see("Pause", 30); sleep(2); shot("73 what is playing")
  }
  func testReplyDraftsAndOptions() throws {
    continueAfterFailure = false
    app.launchArguments = ["-scene", "dusk", "-hold", "14"]; app.launch()
    if app.textFields["100.64.0.1:38591"].waitForExistence(timeout: 6) { type(app.textFields.firstMatch, "127.0.0.1:18099"); press("Continue"); type(app.secureTextFields.firstMatch, "setup-password\n") }
    see("Worth doing")
    more("Inbox"); see("Draft ready"); sleep(1); shot("50 inbox drafts"); pick("Promotions", from: "Filter"); see("Regatta results are in"); pick("Drafts ready", from: "Filter"); see("Is the club hall booked"); let row = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Is the club hall booked'")).firstMatch; row.tap()
    see("Draft by Pat"); see("To fill in: [how many people]"); sleep(1); for _ in 0..<4 where !app.buttons["Check and send"].isHittable { app.swipeUp(velocity: .slow) }; shot("51 draft"); press("Check and send"); see("Reply"); see("Yep, it is booked"); sleep(1); shot("52 draft to send"); press("Cancel")
    more("Inbox"); pick("Draft settings", from: "More for the inbox"); see("Write drafts for me"); sleep(1); shot("53 draft settings"); press("Cancel")
    tab("Ask"); see("The web"); press("The web"); see("sees nothing of yours"); shot("54 ask the web"); press("My life"); press("Options"); see("What it should know"); sleep(1); shot("55 ask options"); app.swipeUp(); sleep(1); shot("56 what it may do"); press("Cancel")
    more("Alarms"); see("Leave for the ferry"); see("Weekdays, 5:42 to 5:50"); see("Lamp at"); sleep(1); shot("57 alarms"); press("Weekdays"); see("5:44"); sleep(1); shot("57 alarms opened"); press("Weekdays"); press("Change the morning"); see("First one 10 minutes later"); see("2 minutes apart"); sleep(1); shot("58 every morning"); press("2 minutes apart, Increment"); press("Save"); see("Changed."); see("Weekdays, 5:42 to 5:54"); sleep(1); shot("59 three minutes apart"); press("Add an alarm"); see("through silent and Focus"); sleep(1); shot("60 add an alarm"); press("Cancel")
  }
}
extension XCUIApplication {
  /// Closes a menu without picking anything.
  func tapAway() { coordinate(withNormalizedOffset: CGVector(dx: 0.03, dy: 0.5)).tap(); sleep(1) }
}
