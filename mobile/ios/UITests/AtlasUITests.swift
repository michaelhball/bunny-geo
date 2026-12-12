import XCTest

final class AtlasUITests: XCTestCase {
    override func setUp() { continueAfterFailure = false }

    // Launches the app with a new, empty study profile, so each test starts from a fresh install.
    private func launchFreshProfile() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchEnvironment["BUNNYGEO_TEST_PROFILE"] = UUID().uuidString
        app.launch()
        return app
    }

    private func capture(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    func testStudyOneCardAndRateIt() throws {
        let app = launchFreshProfile()
        let start = app.buttons["Start studying"]
        XCTAssertTrue(start.waitForExistence(timeout: 40), app.debugDescription)
        XCTAssertTrue(app.otherElements["map"].exists)
        start.tap()
        let options = app.buttons["Study options"]
        XCTAssertTrue(options.waitForExistence(timeout: 20), app.debugDescription)
        capture("question")
        options.tap()
        app.buttons["Show answer"].tap()
        XCTAssertTrue(app.staticTexts["answer title"].waitForExistence(timeout: 20), app.debugDescription)
        // A shown answer offers one button, Next.
        let next = app.buttons["Next"]
        XCTAssertTrue(next.isHittable)
        XCTAssertFalse(app.buttons["Good"].exists)
        capture("answer")
        next.tap()
        XCTAssertTrue(app.buttons["Study options"].waitForExistence(timeout: 20), app.debugDescription)
    }

    func testEveryTabOpens() throws {
        let app = launchFreshProfile()
        XCTAssertTrue(app.buttons["Start studying"].waitForExistence(timeout: 40), app.debugDescription)
        let tabs = app.tabBars.firstMatch
        tabs.buttons["browse"].tap()
        XCTAssertTrue(app.searchFields.firstMatch.waitForExistence(timeout: 20), app.debugDescription)
        XCTAssertTrue(app.tables["places"].cells.firstMatch.waitForExistence(timeout: 20), app.debugDescription)
        tabs.buttons["games"].tap()
        // Each game returns to the list, whose map draws no game shapes, before the next tab is tapped.
        for game in ["Countries by continent", "Contiguous US states", "Deserts"] {
            let open = app.buttons[game]
            XCTAssertTrue(open.waitForExistence(timeout: 20), app.debugDescription)
            open.tap()
            XCTAssertTrue(app.staticTexts[game].waitForExistence(timeout: 20), app.debugDescription)
            if game == "Countries by continent" { capture("games") }
            app.buttons["‹  All games"].tap()
        }
        XCTAssertTrue(app.buttons["Countries by continent"].waitForExistence(timeout: 20), app.debugDescription)
        tabs.buttons["stats"].tap()
        XCTAssertTrue(app.staticTexts["Total reviews"].waitForExistence(timeout: 20), app.debugDescription)
        tabs.buttons["settings"].tap()
        XCTAssertTrue(app.navigationBars["settings"].waitForExistence(timeout: 20), app.debugDescription)
        capture("settings")
    }
}
