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
        let feedback = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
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

    private func landscapeStudy(disabling direction: String) throws -> XCUIApplication {
        XCUIDevice.shared.orientation = .landscapeLeft
        let app = XCUIApplication()
        app.launchEnvironment["BUNNYGEO_TEST_PROFILE"] = UUID().uuidString
        app.launch()
        XCTAssertTrue(app.buttons["Start studying"].waitForExistence(timeout: 40))
        app.buttons["settings"].tap()
        let option = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", direction)).firstMatch
        XCTAssertTrue(option.waitForExistence(timeout: 15), app.debugDescription)
        option.tap()
        app.buttons["study"].tap()
        app.buttons["Start studying"].tap()
        return app
    }

    func testLandscapeStudyAndRotation() throws {
        defer { XCUIDevice.shared.orientation = .portrait }
        let app = try landscapeStudy(disabling: "Map → place")
        let place = app.buttons["Select map center"]
        XCTAssertTrue(place.waitForExistence(timeout: 15), app.debugDescription)
        let handle = app.buttons["Hide sidebar"]
        let start = handle.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        start.press(forDuration: 0.15, thenDragTo: start.withOffset(CGVector(dx: 72, dy: 0)))
        XCTAssertTrue(app.buttons["Show sidebar"].waitForExistence(timeout: 5))
        let check = app.buttons["Check pin"]
        XCTAssertFalse(check.isEnabled)
        place.tap()
        XCTAssertTrue(check.isEnabled)
        let mapCapture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        mapCapture.name = "Landscape pin"
        mapCapture.lifetime = .keepAlways
        add(mapCapture)
        check.tap()
        let good = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "Good")).firstMatch
        XCTAssertTrue(good.waitForExistence(timeout: 10), app.debugDescription)
        XCUIDevice.shared.orientation = .portrait
        XCTAssertTrue(good.isHittable)
        XCTAssertFalse(app.buttons["Hide sidebar"].exists)
    }

    func testLandscapeKeyboardKeepsTheDraftAndMap() throws {
        defer { XCUIDevice.shared.orientation = .portrait }
        let app = try landscapeStudy(disabling: "Place → map")
        let field = app.textFields["Place name"]
        XCTAssertTrue(field.waitForExistence(timeout: 15), app.debugDescription)
        field.tap()
        field.typeText("Peru")
        let dismiss = app.webViews.buttons["Hide keyboard"]
        XCTAssertTrue(dismiss.waitForExistence(timeout: 10), app.debugDescription)
        XCTAssertTrue(app.buttons["Show world"].isHittable)
        let keyboardCapture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        keyboardCapture.name = "Landscape typing"
        keyboardCapture.lifetime = .keepAlways
        add(keyboardCapture)
        dismiss.tap()
        XCTAssertEqual(field.value as? String, "Peru")
        XCTAssertFalse(app.keyboards.firstMatch.exists)
        let check = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "Check answer")).firstMatch
        XCTAssertTrue(check.isEnabled)
    }
}
