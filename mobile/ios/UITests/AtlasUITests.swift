import XCTest

final class AtlasUITests: XCTestCase {
    private func capture(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func assertRatingGrid(in app: XCUIApplication, replacing actions: CGRect,
                                  file: StaticString = #filePath, line: UInt = #line) {
        let frames = ["Again", "Hard", "Good", "Easy"].map { name in
            let button = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch
            XCTAssertTrue(button.isHittable, file: file, line: line)
            return button.frame
        }
        XCTAssertEqual(frames[0].minX, actions.minX, accuracy: 2, file: file, line: line)
        XCTAssertEqual(frames[1].maxX, actions.maxX, accuracy: 2, file: file, line: line)
        XCTAssertEqual(frames[0].minY, frames[1].minY, accuracy: 2, file: file, line: line)
        XCTAssertEqual(frames[2].minY, frames[3].minY, accuracy: 2, file: file, line: line)
        XCTAssertGreaterThan(frames[2].minY, frames[0].maxY, file: file, line: line)
        XCTAssertEqual(frames[2].minX, frames[0].minX, accuracy: 2, file: file, line: line)
        XCTAssertEqual(frames[3].minX, frames[1].minX, accuracy: 2, file: file, line: line)
        XCTAssertEqual(frames[3].width, frames[0].width, accuracy: 2, file: file, line: line)
    }

    private func assertTabletStartLayout(in app: XCUIApplication,
                                         file: StaticString = #filePath, line: UInt = #line) {
        let start = app.buttons["Start studying"]
        let heading = app.staticTexts["Ready to study"].frame
        let reviews = app.staticTexts["Reviews and learning"].frame
        let newCards = app.staticTexts["New cards"].frame
        XCTAssertTrue(start.isHittable, file: file, line: line)
        XCTAssertEqual(heading.minX, start.frame.minX, accuracy: 3, file: file, line: line)
        XCTAssertEqual(reviews.minY, heading.minY, accuracy: 12, file: file, line: line)
        XCTAssertGreaterThan(reviews.minX, app.frame.midX, file: file, line: line)
        XCTAssertEqual(newCards.minX, reviews.minX, accuracy: 2, file: file, line: line)
        XCTAssertGreaterThan(start.frame.minY, newCards.maxY, file: file, line: line)
        XCTAssertLessThan(start.frame.minY - newCards.maxY, 34, file: file, line: line)
        XCTAssertGreaterThan(start.frame.width, app.frame.width * 0.9, file: file, line: line)
        XCTAssertGreaterThanOrEqual(start.frame.height, 52, file: file, line: line)
    }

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
        capture("Study feedback")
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
        let moveToSide = app.buttons["Move controls to the side"]
        if moveToSide.exists { moveToSide.tap() }
        app.buttons["settings"].tap()
        let option = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", direction)).firstMatch
        XCTAssertTrue(option.waitForExistence(timeout: 15), app.debugDescription)
        option.tap()
        app.buttons["study"].tap()
        app.buttons["Start studying"].tap()
        return app
    }

    func testTabletGameKeepsTheAnswerBelowTheMap() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad)
        defer { XCUIDevice.shared.orientation = .portrait }
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        app.launchEnvironment["BUNNYGEO_TEST_PROFILE"] = UUID().uuidString
        app.launch()
        let games = app.buttons["games"]
        XCTAssertTrue(games.waitForExistence(timeout: 40))
        games.tap()
        app.links["Countries by continent"].tap()
        let gap = app.buttons["Find a gap"]
        XCTAssertTrue(gap.waitForExistence(timeout: 15))
        gap.tap()
        let field = app.webViews.textFields.firstMatch
        let check = app.buttons["Check answer"]
        let legend = app.staticTexts["To name"]
        let reveal = app.buttons["Reveal remaining"]
        let restart = app.buttons["Restart"]
        for orientation: UIDeviceOrientation in [.portrait, .landscapeLeft] {
            XCUIDevice.shared.orientation = orientation
            XCTAssertTrue(field.isHittable)
            XCTAssertFalse(app.buttons["Hide sidebar"].exists)
            XCTAssertLessThan(legend.frame.maxY, field.frame.minY)
            XCTAssertGreaterThan(field.frame.minX, app.frame.width * 0.35)
            XCTAssertEqual(check.frame.midY, field.frame.midY, accuracy: 3)
            XCTAssertTrue(restart.isHittable && reveal.isHittable)
            XCTAssertGreaterThanOrEqual(reveal.frame.minY, gap.frame.maxY)
            XCTAssertEqual(reveal.frame.midY, restart.frame.midY, accuracy: 2)
            XCTAssertGreaterThan(restart.frame.minX, reveal.frame.maxX)
            XCTAssertEqual(restart.frame.maxX, check.frame.maxX, accuracy: 2)
            XCTAssertEqual(app.webViews.firstMatch.frame.maxY - restart.frame.maxY, 4, accuracy: 3)
            field.tap()
            field.typeText("z")
            XCTAssertTrue(app.buttons["Fit region"].isHittable)
            XCTAssertLessThan(legend.frame.maxY, field.frame.minY)
            XCTAssertTrue(check.isHittable)
            if app.keyboards.firstMatch.exists {
                XCTAssertLessThanOrEqual(check.frame.maxY, app.keyboards.firstMatch.frame.minY + 1)
            }
            app.webViews.buttons["Hide keyboard"].tap()
            XCTAssertTrue(gap.isHittable)
        }
        XCTAssertEqual(field.value as? String, "zz")
        field.tap()
        check.tap()
        XCTAssertTrue(app.staticTexts["Try another name."].waitForExistence(timeout: 10))
        let dismiss = app.webViews.buttons["Hide keyboard"]
        if dismiss.isHittable { dismiss.tap() }
        reveal.tap()
        XCTAssertTrue(app.staticTexts["Remaining places"].waitForExistence(timeout: 10))
        app.buttons["Hide answers"].tap()
        XCTAssertTrue(gap.isHittable)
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
        capture("Landscape pin")
        check.tap()
        let good = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "Good")).firstMatch
        XCTAssertTrue(good.waitForExistence(timeout: 10), app.debugDescription)
        XCUIDevice.shared.orientation = .portrait
        XCTAssertTrue(good.isHittable)
        XCTAssertFalse(app.buttons["Hide sidebar"].exists)
    }

    func testTabletStudyPanelPlacement() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad)
        defer { XCUIDevice.shared.orientation = .portrait }
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        app.launchEnvironment["BUNNYGEO_TEST_PROFILE"] = UUID().uuidString
        app.launch()
        let start = app.buttons["Start studying"]
        XCTAssertTrue(start.waitForExistence(timeout: 40))
        let startFrame = start.frame
        assertTabletStartLayout(in: app)
        capture("Portrait ready to study")
        // The attribution link sits at the map's bottom-right corner in every card state.
        let edge = app.links["Leaflet"]
        XCTAssertGreaterThan(edge.frame.maxX, app.frame.maxX - 20)
        XCTAssertLessThan(edge.frame.maxY, start.frame.minY)
        let portraitMapBottom = edge.frame.maxY
        app.buttons["settings"].tap()
        app.descendants(matching: .any)["Map → place"].firstMatch.tap()
        app.buttons["study"].tap()
        start.tap()
        let pin = app.buttons["Select map center"]
        XCTAssertTrue(pin.waitForExistence(timeout: 20))
        let state = app.staticTexts["New"].frame
        let kind = app.staticTexts["Country"].frame
        XCTAssertEqual(state.midY, kind.midY, accuracy: 2)
        XCTAssertGreaterThan(kind.minX, state.maxX)
        XCTAssertLessThan(kind.minX - state.maxX, 24)
        XCTAssertTrue(app.staticTexts["Tap the map to place a pin"].isHittable)
        XCTAssertFalse(app.staticTexts["Your answer"].exists)
        pin.tap()
        XCTAssertTrue(app.staticTexts["Drag to adjust"].isHittable)
        XCTAssertFalse(app.staticTexts["Your answer"].exists)
        let check = app.buttons["Check pin"]
        XCTAssertTrue(check.isEnabled)
        XCTAssertGreaterThan(check.frame.minX, kind.maxX)
        XCTAssertEqual(startFrame.maxX, app.buttons["Show answer"].frame.maxX, accuracy: 2)
        XCTAssertEqual(edge.frame.maxY, portraitMapBottom, accuracy: 2)

        XCUIDevice.shared.orientation = .landscapeLeft
        let below = app.buttons["Move controls below map"]
        let beside = app.buttons["Move controls to the side"]
        if beside.exists { beside.tap() }
        XCTAssertTrue(below.waitForExistence(timeout: 5))
        let sideMap = edge.frame
        capture("Landscape question with sidebar")
        below.tap()
        XCTAssertTrue(beside.waitForExistence(timeout: 5))
        XCTAssertGreaterThan(edge.frame.maxX, sideMap.maxX + 150)
        XCTAssertLessThan(edge.frame.maxY, sideMap.maxY - 120)
        XCTAssertLessThan(edge.frame.maxY, check.frame.minY)
        XCTAssertTrue(check.isEnabled)
        let landscapeMapBottom = edge.frame.maxY
        let show = app.buttons["Show answer"]
        XCTAssertTrue(app.staticTexts["Drag to adjust"].isHittable)
        XCTAssertFalse(app.staticTexts["Your answer"].exists)
        let actionBounds = check.frame.union(show.frame)
        capture("Landscape question with bottom bar")
        check.tap()
        let good = app.buttons.containing(NSPredicate(format: "label BEGINSWITH 'Good'")).firstMatch
        XCTAssertTrue(good.waitForExistence(timeout: 15))
        assertRatingGrid(in: app, replacing: actionBounds)
        XCTAssertEqual(edge.frame.maxY, landscapeMapBottom, accuracy: 2)
        XCTAssertTrue(good.isHittable)
        capture("Landscape grading with bottom bar")
        XCUIDevice.shared.orientation = .portrait
        XCTAssertEqual(edge.frame.maxY, portraitMapBottom, accuracy: 2)
        XCTAssertTrue(good.isHittable)
        XCUIDevice.shared.orientation = .landscapeLeft
        XCTAssertTrue(beside.waitForExistence(timeout: 5))
        app.terminate()
        app.launch()
        XCTAssertTrue(beside.waitForExistence(timeout: 40))
        assertTabletStartLayout(in: app)
        beside.tap()
        XCTAssertEqual(edge.frame.maxX, sideMap.maxX, accuracy: 2)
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
        capture("Landscape typing")
        dismiss.tap()
        XCTAssertEqual(field.value as? String, "Peru")
        XCTAssertFalse(app.keyboards.firstMatch.exists)
        let check = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "Check answer")).firstMatch
        XCTAssertTrue(check.isEnabled)
        let below = app.buttons["Move controls below map"]
        if below.exists {
            below.tap()
            XCTAssertEqual(field.value as? String, "Peru")
            field.tap()
            XCTAssertTrue(dismiss.waitForExistence(timeout: 10))
            capture("Landscape typing with bottom bar")
            XCTAssertTrue(app.buttons["Show world"].isHittable)
            XCTAssertTrue(field.isHittable)
            dismiss.tap()
            XCTAssertTrue(check.isEnabled)
            let show = app.buttons["Show answer"]
            let input = field.frame
            XCTAssertGreaterThan(input.minX, app.frame.width * 0.35)
            XCTAssertGreaterThan(check.frame.minY, input.maxY)
            XCTAssertEqual(check.frame.minX, input.minX, accuracy: 2)
            XCTAssertEqual(show.frame.minY, check.frame.minY, accuracy: 2)
            XCTAssertEqual(show.frame.maxX, input.maxX, accuracy: 2)
            capture("Landscape answer field and actions")
            show.tap()
            let again = app.buttons.containing(NSPredicate(format: "label BEGINSWITH 'Again'")).firstMatch
            XCTAssertTrue(again.waitForExistence(timeout: 10))
            XCTAssertEqual(again.frame.minY, input.minY, accuracy: 2)
            assertRatingGrid(in: app, replacing: input)
            capture("Landscape ratings replacing the answer field")
            app.buttons["Move controls to the side"].tap()
        }
    }
}
