import XCTest

final class AtlasUITests: XCTestCase {
    func testStudyAndNavigation() throws {
        let app = XCUIApplication()
        app.launchEnvironment["BUNNYGEO_TEST_PROFILE"] = UUID().uuidString
        app.launch()
        let start = app.buttons["Start studying"]
        XCTAssertTrue(start.waitForExistence(timeout: 40), app.debugDescription)
        start.tap()
        let reveal = app.buttons.containing(NSPredicate(format: "label CONTAINS[c] %@", "show answer")).firstMatch
        XCTAssertTrue(reveal.waitForExistence(timeout: 40), app.debugDescription)
        reveal.tap()
        let good = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "Good")).firstMatch
        XCTAssertTrue(good.waitForExistence(timeout: 10), app.debugDescription)
        let feedback = XCTAttachment(screenshot: app.screenshot())
        feedback.name = "Study feedback"
        feedback.lifetime = .keepAlways
        add(feedback)
        good.tap()
        app.buttons["browse"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["Search places"].firstMatch.waitForExistence(timeout: 15))
        app.buttons["games"].tap()
        let game = app.links["Countries by continent"]
        XCTAssertTrue(game.waitForExistence(timeout: 10))
        game.tap()
        XCTAssertTrue(app.buttons["Find a gap"].waitForExistence(timeout: 15))
        app.buttons["stats"].tap()
        XCTAssertTrue(app.links["Export statistics"].waitForExistence(timeout: 15))
        app.buttons["settings"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["New cards per day"].firstMatch.waitForExistence(timeout: 10))
        app.terminate()
        app.launch()
        XCTAssertTrue(start.waitForExistence(timeout: 30))
        XCTAssertTrue(app.staticTexts["1 reviewed today"].exists, app.debugDescription)
    }

    func testLandscapeStudyAndRotation() throws {
        let device = XCUIDevice.shared
        device.orientation = .landscapeLeft
        defer { device.orientation = .portrait }
        let app = XCUIApplication()
        app.launchEnvironment["BUNNYGEO_TEST_PROFILE"] = UUID().uuidString
        app.launch()
        let start = app.buttons["Start studying"]
        XCTAssertTrue(start.waitForExistence(timeout: 40))
        start.tap()
        let check = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "Check answer")).firstMatch
        XCTAssertTrue(check.waitForExistence(timeout: 15))
        device.orientation = .portrait
        XCTAssertTrue(check.waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["Show world"].exists)
    }
}
