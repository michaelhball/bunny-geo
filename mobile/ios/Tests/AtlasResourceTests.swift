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

    func testLabelsComeFromTheSharedCardTable() {
        let labels = Labels.shared
        XCTAssertEqual(labels.ratings.count, 4)
        XCTAssertFalse(labels.ratingQuestion.isEmpty)
        XCTAssertFalse(labels.decks.isEmpty)
    }
}
