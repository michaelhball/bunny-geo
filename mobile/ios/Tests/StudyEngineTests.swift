import XCTest
@testable import BunnyGeo

final class StudyEngineTests: XCTestCase {
    private var directory: URL!
    private var resources: URL { Bundle(for: StudyEngine.self).bundleURL.appendingPathComponent("Study") }

    override func setUp() {
        directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    }
    override func tearDownWithError() throws {
        if FileManager.default.fileExists(atPath: directory.path) { try FileManager.default.removeItem(at: directory) }
    }
    private func object(_ json: String) throws -> [String: Any] {
        try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
    }

    func testFreshCatalogueAndDefaults() throws {
        let engine = try StudyEngine(directory: directory, resources: resources)
        let overview = try object(engine.request("/api/study/overview"))
        let settings = try XCTUnwrap(overview["settings"] as? [String: Any])
        XCTAssertEqual(settings["kinds"] as? [String], ["country"])
        XCTAssertEqual(settings["newPerDay"] as? Int, 15)
        XCTAssertEqual(settings["reviewsPerDay"] as? Int, 150)
        let browse = try object(engine.request("/api/browse"))
        XCTAssertTrue((browse["places"] as? [[String: Any]])?.contains { $0["id"] as? String == "brazil" } == true)
        XCTAssertThrowsError(try engine.request("https://example.com/api/settings"))
    }

    func testRatingAndSettingsSurviveReopenAndRetry() throws {
        var engine: StudyEngine? = try StudyEngine(directory: directory, resources: resources)
        let question = try object(engine!.request("/api/study/next", method: "POST"))
        let token = try XCTUnwrap(question["token"] as? String)
        _ = try engine!.request("/api/study/check", method: "POST", body: ["token": token, "answer": ["reveal": true]])
        let rating: [String: Any] = ["token": token, "rating": 3]
        _ = try engine!.request("/api/study/rate", method: "POST", body: rating)
        _ = try engine!.request("/api/settings", method: "PATCH", body: ["newPerDay": 9])
        engine = nil
        let reopened = try StudyEngine(directory: directory, resources: resources)
        _ = try reopened.request("/api/study/rate", method: "POST", body: rating)
        let reviews = try JSONSerialization.jsonObject(with: Data(reopened.request("/api/reviews").utf8)) as? [[String: Any]]
        XCTAssertEqual(reviews?.count, 1)
        XCTAssertEqual(try object(reopened.request("/api/settings"))["newPerDay"] as? Int, 9)
        XCTAssertFalse(try object(reopened.request("/api/analytics")).isEmpty)
    }

    func testNamingAndMapAnswersUseTheBundledAtlas() throws {
        let engine = try StudyEngine(directory: directory, resources: resources)
        for mode in ["identify", "locate"] {
            _ = try engine.request("/api/settings", method: "PATCH", body: ["modes": [mode]])
            let question = try object(engine.request("/api/study/next", method: "POST"))
            let card = try XCTUnwrap(question["card"] as? [String: Any])
            XCTAssertEqual(card["mode"] as? String, mode)
            let id = try XCTUnwrap((card["id"] as? String)?.split(separator: ":").first)
            let place = try object(engine.request("/api/places/\(id)"))
            let token = try XCTUnwrap(question["token"] as? String)
            let answer: [String: Any] = mode == "identify" ? ["text": try XCTUnwrap(place["name"])] : ["point": [-135, -45]]
            let checked = try object(engine.request("/api/study/check", method: "POST", body: ["token": token, "answer": answer]))
            XCTAssertEqual(checked["correct"] as? Bool, mode == "identify")
            _ = try engine.request("/api/study/rate", method: "POST", body: ["token": token, "rating": 2])
        }
    }

    func testALineDrawnInTwoStrokesIsGradedAlongTheRiver() throws {
        let engine = try StudyEngine(directory: directory, resources: resources)
        _ = try engine.request("/api/settings", method: "PATCH", body: ["kinds": ["river"], "modes": ["locate"]])
        let question = try object(engine.request("/api/study/next", method: "POST"))
        let card = try XCTUnwrap(question["card"] as? [String: Any])
        XCTAssertEqual(card["trace"] as? Bool, true)
        let id = try XCTUnwrap((card["id"] as? String)?.split(separator: ":").first)
        let geometry = try XCTUnwrap(try object(engine.request("/api/places/\(id)"))["geometry"] as? [String: Any])
        let lines = try XCTUnwrap(geometry["coordinates"] as? [[[Double]]])
        // The river's first line drawn as two strokes that meet in its middle, then its other lines.
        let first = lines[0], middle = first.count / 2
        let strokes = (first.count >= 4 ? [Array(first[...middle]), Array(first[middle...])] : [first]) + lines.dropFirst()
        let token = try XCTUnwrap(question["token"] as? String)
        let checked = try object(engine.request("/api/study/check", method: "POST", body: ["token": token, "answer": ["paths": strokes]]))
        XCTAssertEqual(checked["correct"] as? Bool, true)
        let trace = try XCTUnwrap(checked["trace"] as? [String: Any])
        XCTAssertEqual(trace["covered"] as? Int, 100)
        XCTAssertEqual(trace["onRiver"] as? Int, 100)
    }

    func testContinentGameSurvivesReopen() throws {
        let engine = try StudyEngine(directory: directory, resources: resources)
        let game = try object(engine.request("/api/continent-game/pacific"))
        let countries = try XCTUnwrap(game["countries"] as? [[String: Any]])
        let fiji = try XCTUnwrap(countries.first { $0["id"] as? String == "fiji" })
        let round = try XCTUnwrap(game["round"] as? String)
        _ = try engine.request("/api/continent-game/pacific/answer", method: "POST",
                               body: ["round": round, "countryId": try XCTUnwrap(fiji["id"]), "text": "Fiji"])
        let reopened = try StudyEngine(directory: directory, resources: resources)
        let saved = try object(reopened.request("/api/continent-game/pacific"))
        XCTAssertEqual((saved["solved"] as? [[String: Any]])?.first?["id"] as? String, "fiji")
    }

    func testMigrationBacksUpProgressAndRollsBackOnFailure() throws {
        // A collection one schema version behind, with a row the failing step deletes.
        _ = try StudyEngine(directory: directory, resources: resources)
        let list = resources.appendingPathComponent("migrations.json")
        var steps = try JSONDecoder().decode([[String]].self, from: Data(contentsOf: list))
        var db: StudyDatabase? = try StudyDatabase(directory: directory, resources: resources)
        _ = try db?.query("run", "INSERT INTO meta(key,value) VALUES (?,?)", ["upgrade-test", "kept"])
        _ = try db?.query("run", "PRAGMA user_version=\(steps.count - 1)")
        db = nil
        // The same engine with a last step that fails halfway.
        let upgraded = directory.appendingPathComponent("upgraded")
        try FileManager.default.createDirectory(at: upgraded, withIntermediateDirectories: true)
        for name in ["study.js", "places.db"] {
            try FileManager.default.copyItem(at: resources.appendingPathComponent(name), to: upgraded.appendingPathComponent(name))
        }
        let migrations = upgraded.appendingPathComponent("migrations.json")
        steps[steps.count - 1] = ["DELETE FROM meta WHERE key='upgrade-test'", "INVALID STATEMENT"]
        try JSONEncoder().encode(steps).write(to: migrations)
        XCTAssertThrowsError(try StudyEngine(directory: directory, resources: upgraded))
        XCTAssertTrue(FileManager.default.fileExists(atPath: directory.appendingPathComponent("study.sqlite.before-v\(steps.count)").path))
        steps[steps.count - 1] = ["CREATE TABLE migration_test(id INTEGER PRIMARY KEY)"]
        try JSONEncoder().encode(steps).write(to: migrations)
        _ = try StudyEngine(directory: directory, resources: upgraded)
        let migrated = try StudyDatabase(directory: directory, resources: resources)
        let row = try migrated.query("get", "SELECT value FROM meta WHERE key='upgrade-test'") as? [String: Any]
        XCTAssertEqual(row?["value"] as? String, "kept")
        let version = try migrated.query("get", "PRAGMA user_version") as? [String: Any]
        XCTAssertEqual((version?["user_version"] as? NSNumber)?.intValue, steps.count)
    }

    func testNewerCollectionAsksForANewerApp() throws {
        _ = try StudyEngine(directory: directory, resources: resources)
        let db = try StudyDatabase(directory: directory, resources: resources)
        let steps = try JSONDecoder().decode([[String]].self, from: Data(contentsOf: resources.appendingPathComponent("migrations.json")))
        _ = try db.query("run", "PRAGMA user_version=\(steps.count + 1)")
        XCTAssertThrowsError(try StudyEngine(directory: directory, resources: resources)) { error in
            XCTAssertEqual(error.localizedDescription, "Open this collection with a newer version of bunnygeo.")
        }
    }
}
