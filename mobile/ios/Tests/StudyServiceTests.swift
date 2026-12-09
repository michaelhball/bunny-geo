import XCTest
@testable import BunnyGeo

final class StudyServiceTests: XCTestCase {
    private var directory: URL!

    override func setUp() {
        directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    }
    override func tearDownWithError() throws {
        if FileManager.default.fileExists(atPath: directory.path) { try FileManager.default.removeItem(at: directory) }
    }

    // Signing in and out switches the open collection; each keeps its own settings and screen state.
    func testSwitchingCollectionsKeepsEachOnesProgress() async throws {
        let first = directory.appendingPathComponent("first"), second = directory.appendingPathComponent("second")
        let service = StudyService(directory: first)
        _ = try await service.object("settings", method: "PATCH", body: ["newPerDay": 7])
        service.save("session", ["token": "first"])
        service.use(directory: second)
        let fresh = try await service.object("settings").int("newPerDay")
        XCTAssertNotEqual(fresh, 7)
        XCTAssertNil(service.saved("session"))
        service.use(directory: first)
        let kept = try await service.object("settings").int("newPerDay")
        XCTAssertEqual(kept, 7)
        XCTAssertEqual(service.saved("session")?.text("token"), "first")
    }

    // The account's collection queues its settings and card changes from these reports.
    func testChangesAreReportedOnTheMainQueue() async throws {
        let service = StudyService(directory: directory)
        let reported = expectation(description: "Change reported")
        service.onChange = { route, method, body in
            XCTAssertTrue(Thread.isMainThread)
            XCTAssertEqual(route, "settings")
            XCTAssertEqual(method, "PATCH")
            XCTAssertEqual((body["newPerDay"] as? NSNumber)?.intValue, 5)
            reported.fulfill()
        }
        _ = try await service.object("stats")
        _ = try await service.object("settings", method: "PATCH", body: ["newPerDay": 5])
        await fulfillment(of: [reported], timeout: 5)
    }
}
