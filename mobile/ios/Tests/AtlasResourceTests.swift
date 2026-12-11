import SceneKit
import UIKit
import XCTest
@testable import BunnyGeo

final class AtlasResourceTests: XCTestCase {
    private var bundle: URL { Bundle(for: AtlasShape.self).bundleURL }

    func testPackedMapLoadsAndLeavesOnlyTheCutEdgesOut() throws {
        let shapes = try Atlas.load(Data(contentsOf: bundle.appendingPathComponent("world.bin")))
        let named = Set(shapes.compactMap(\.name))
        XCTAssertGreaterThan(named.count, 150)
        XCTAssertTrue(named.isSuperset(of: ["France", "Brazil", "Russian Federation", "Fiji"]))
        // The places cut at 180° on both sides draw outlines without the cut edges, as on the website.
        XCTAssertEqual(Set(shapes.filter { $0.outline != nil }.compactMap(\.name)), ["Antarctica", "Fiji", "Russian Federation"])
    }

    func testFlagsKeepTheirOwnShape() throws {
        let brazil = try XCTUnwrap(UIImage(contentsOfFile: bundle.appendingPathComponent("flags/ug-flag-brazil.svg.png").path))
        XCTAssertEqual(brazil.size.width / brazil.size.height, 1.43, accuracy: 0.02)
        let flags = try FileManager.default.contentsOfDirectory(atPath: bundle.appendingPathComponent("flags").path)
        XCTAssertGreaterThan(flags.filter { $0.hasSuffix(".svg.png") }.count, 200)
    }

    func testTerrainFramesMatchTheRecordedExamples() throws {
        let file = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "terrain-frames", withExtension: "json"))
        let examples = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [[String: Any]])
        XCTAssertFalse(examples.isEmpty)
        for example in examples {
            let view = try XCTUnwrap(example["view"] as? [String: Any]), expected = try XCTUnwrap(example["frame"] as? [String: Any])
            let frame = TerrainTable.shared.frame(latitude: view.double("lat") ?? .nan, degrees: view.double("width") ?? .nan)
            XCTAssertEqual(frame.width, expected.double("width") ?? .nan, accuracy: 1e-12, "\(view)")
            XCTAssertEqual(frame.depth, expected.double("depth") ?? .nan, accuracy: 1e-12, "\(view)")
            XCTAssertEqual(frame.north, expected.double("north") ?? .nan, accuracy: 1e-12, "\(view)")
            XCTAssertEqual(frame.length, expected.double("length") ?? .nan, accuracy: 1e-12, "\(view)")
            XCTAssertEqual(frame.heightScale, expected.double("heightScale") ?? .nan, accuracy: 1e-15, "\(view)")
        }
    }

    func testReliefTilesAreBundled() throws {
        let table = TerrainTable.shared
        XCTAssertEqual(table.world.maxZoom, 4)
        XCTAssertNotNil(UIImage(contentsOfFile: bundle.appendingPathComponent("terrain/world/0/0/0.webp").path))
        XCTAssertTrue(table.regional.overlaps(left: 172, top: 40, side: 2))
        XCTAssertFalse(table.regional.overlaps(left: 0, top: 0, side: 2))
    }

    func testTerrainMeshCoversTheViewWithItsMountains() throws {
        // The Southern Alps, around Aoraki / Mount Cook.
        let geometry = try Terrain3DViewController.mesh(longitude: 170.5, latitude: -43.6, degrees: 6)
        XCTAssertEqual(geometry.sources(for: .vertex).first?.vectorCount, 141 * 105)
        XCTAssertEqual(geometry.elements.first?.primitiveCount, 140 * 104 * 2)
        XCTAssertGreaterThan(geometry.boundingBox.max.y, 0.01)
        XCTAssertEqual(geometry.boundingBox.min.x, -1, accuracy: 1e-6)
        XCTAssertEqual(geometry.boundingBox.max.x, 1, accuracy: 1e-6)
    }

    func testSimplifyingAStrokeKeepsTheEndsAndTheBends() {
        let points = [(0, 0), (1, 0.01), (2, 0), (3, 2), (4, 4)].map { CGPoint(x: $0.0, y: $0.1) }
        XCTAssertEqual(AtlasMapView.simplify(points, tolerance: 0.1), [(0, 0), (2, 0), (4, 4)].map { CGPoint(x: $0.0, y: $0.1) })
    }

    func testLabelsComeFromTheSharedCardTable() {
        let labels = Labels.shared
        XCTAssertEqual(labels.ratings.count, 4)
        XCTAssertFalse(labels.ratingQuestion.isEmpty)
        XCTAssertFalse(labels.decks.isEmpty)
    }

    func testARightAnswerOffersHardGoodAndEasyAndAWrongOrShownOneAgain() {
        let labels = Labels.shared
        XCTAssertEqual(labels.ratingChoices(["correct": true]), [2, 3, 4])
        XCTAssertEqual(labels.ratingChoices(["correct": false]), [1])
        XCTAssertEqual(labels.ratingChoices(["correct": false, "revealed": true]), [1])
        XCTAssertEqual(labels.ratingChoices(["correct": NSNull()]), [1, 2, 3, 4])
        XCTAssertEqual(labels.ratingChoices(["correct": false, "spellingHint": true]), [1, 2, 3])
    }

    func testRatingOneReadsNextAloneAndMissedAmongSeveral() {
        let labels = Labels.shared
        XCTAssertEqual(labels.ratingButton(1, choices: [1]), "Next")
        XCTAssertEqual(labels.ratingButton(1, choices: [1, 2, 3]), "Missed")
        XCTAssertEqual(labels.ratingButton(1, choices: [1, 2, 3, 4]), "Missed")
        XCTAssertEqual(labels.ratingButton(3, choices: [2, 3, 4]), "Good")
    }
}
