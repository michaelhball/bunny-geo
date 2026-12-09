import CoreGraphics
import Foundation

/// A shape on the map, in map coordinates: x is longitude east, y is latitude south.
final class AtlasShape {
    let path = CGMutablePath()
    /// The outline, when it differs from the filled path: a place cut at 180° leaves the cut edges out.
    var outline: CGPath?
    private(set) var bounds = CGRect.null
    let style: UInt8
    let minZoom: UInt8
    /// Land polygons name their country or territory and keep their rings for tap tests.
    var name: String?
    var rings: [[CGPoint]] = []

    init(style: UInt8, minZoom: UInt8 = 0) {
        self.style = style
        self.minZoom = minZoom
    }

    var stroke: CGPath { outline ?? path }

    func add(ring: [CGPoint], closed: Bool, keep: Bool) {
        guard let first = ring.first else { return }
        path.move(to: first)
        for point in ring.dropFirst() { path.addLine(to: point) }
        if closed { path.closeSubpath() }
        if keep { rings.append(ring) }
    }

    func finish() { bounds = path.boundingBoxOfPath }

    func contains(_ point: CGPoint) -> Bool {
        guard !rings.isEmpty, bounds.contains(point) else { return false }
        var inside = false
        for ring in rings {
            var j = ring.count - 1
            for i in ring.indices {
                let a = ring[i], b = ring[j]
                if (a.y > point.y) != (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x {
                    inside.toggle()
                }
                j = i
            }
        }
        return inside
    }

    /// The distance in degrees from a point to the nearest edge, or infinity when the bounds lie
    /// farther than reach. The shape repeats every 360 degrees east and west, as the map draws it.
    func distance(to point: CGPoint, reach: CGFloat) -> CGFloat {
        var nearest = CGFloat.infinity
        guard !rings.isEmpty, point.y >= bounds.minY - reach, point.y <= bounds.maxY + reach else { return nearest }
        for copy in stride(from: -360.0, through: 360.0, by: 360.0) {
            let p = CGPoint(x: point.x - copy, y: point.y)
            if p.x < bounds.minX - reach || p.x > bounds.maxX + reach { continue }
            for ring in rings {
                var j = ring.count - 1
                for i in ring.indices {
                    nearest = min(nearest, Atlas.squaredDistance(p, ring[j], ring[i]))
                    j = i
                }
            }
        }
        return nearest.squareRoot()
    }
}

enum Atlas {
    /// Reads the map file scripts/pack-atlas.mjs writes, the same file the Android app draws.
    static func load(_ data: Data) throws -> [AtlasShape] {
        let bytes = [UInt8](data)
        var offset = 0
        func need(_ count: Int) throws {
            if offset + count > bytes.count { throw StudyError("The map file is incomplete.") }
        }
        func byte() throws -> UInt8 { try need(1); defer { offset += 1 }; return bytes[offset] }
        func int() throws -> Int {
            try need(4)
            defer { offset += 4 }
            return Int(Int32(bitPattern: UInt32(bytes[offset]) << 24 | UInt32(bytes[offset + 1]) << 16
                | UInt32(bytes[offset + 2]) << 8 | UInt32(bytes[offset + 3])))
        }
        func float() throws -> CGFloat {
            try need(4)
            defer { offset += 4 }
            let bits = UInt32(bytes[offset]) << 24 | UInt32(bytes[offset + 1]) << 16
                | UInt32(bytes[offset + 2]) << 8 | UInt32(bytes[offset + 3])
            return CGFloat(Float(bitPattern: bits))
        }
        var shapes: [AtlasShape] = []
        while true {
            let style = try byte()
            if style == 255 { break }
            let shape = AtlasShape(style: style, minZoom: try byte())
            let land = style == 0 || style == 1
            for _ in 0..<(try int()) {
                let count = try int()
                var ring: [CGPoint] = []
                ring.reserveCapacity(count)
                for _ in 0..<count { ring.append(CGPoint(x: try float(), y: try float())) }
                shape.add(ring: ring, closed: style != 2 && style != 3, keep: land)
            }
            shape.finish()
            shapes.append(shape)
        }
        // Land polygons come first, grouped by country or territory in the order listed here.
        var next = 0
        for _ in 0..<(try int()) {
            try need(2)
            let length = Int(bytes[offset]) << 8 | Int(bytes[offset + 1])
            offset += 2
            try need(length)
            let name = String(decoding: bytes[offset..<offset + length], as: UTF8.self)
            offset += length
            var pieces: [AtlasShape] = []
            for _ in 0..<(try int()) {
                guard next < shapes.count else { throw StudyError("The map file names too many shapes.") }
                shapes[next].name = name
                pieces.append(shapes[next])
                next += 1
            }
            hideCuts(pieces)
        }
        return shapes
    }

    /// Builds one shape for each polygon of a place, and leaves cuts at 180° out of their outlines.
    static func areas(_ polygons: [Any]) -> [AtlasShape] {
        let shapes = polygons.compactMap { polygon -> AtlasShape? in
            guard let rings = polygon as? [Any] else { return nil }
            let shape = AtlasShape(style: 0)
            for ring in rings { shape.add(ring: points(ring), closed: true, keep: true) }
            shape.finish()
            return shape
        }
        hideCuts(shapes)
        return shapes
    }

    /// The polygons and lines of a place's GeoJSON geometry.
    static func shapes(of geometry: JSON?) -> [AtlasShape] {
        guard let geometry, let coordinates = geometry["coordinates"] as? [Any] else { return [] }
        switch geometry.text("type") {
        case "Polygon": return areas([coordinates])
        case "MultiPolygon": return areas(coordinates)
        case "LineString", "MultiLineString":
            let lines = geometry.text("type") == "LineString" ? [coordinates] : coordinates
            return lines.map { line in
                let shape = AtlasShape(style: 2)
                shape.add(ring: points(line), closed: false, keep: false)
                shape.finish()
                return shape
            }
        default: return []
        }
    }

    /// Turns GeoJSON longitude, latitude pairs into map points.
    static func points(_ ring: Any) -> [CGPoint] {
        (ring as? [[NSNumber]] ?? []).compactMap { pair in
            pair.count >= 2 ? CGPoint(x: pair[0].doubleValue, y: -pair[1].doubleValue) : nil
        }
    }

    /// A place that crosses the 180° meridian is stored as pieces cut along a meridian next to 180°.
    /// Natural Earth places some cuts slightly short of it, such as 179.99989° or -179.9751°. This marks
    /// the cut edges of a ring: edge i joins point i - 1 to point i, runs along one longitude within 0.1°
    /// of 180°, and that longitude is the ring's farthest on its side. The website and Android use the
    /// same rule.
    static func cuts(_ ring: [CGPoint]) -> [Bool] {
        let east = ring.map(\.x).max() ?? 0, west = ring.map(\.x).min() ?? 0
        return ring.indices.map { i in
            guard i > 0 else { return false }
            let lon = ring[i].x
            return lon == ring[i - 1].x && 180 - abs(lon) < 0.1 && lon == (lon > 0 ? east : west)
        }
    }

    /// Gives the pieces of one place outlines without their cut edges, when the place has cut pieces
    /// on both sides of 180°. A place cut on one side only, such as Asia, keeps the edge.
    static func hideCuts(_ pieces: [AtlasShape]) {
        var east = false, west = false
        for piece in pieces {
            guard let outer = piece.rings.first else { continue }
            for (i, cut) in cuts(outer).enumerated() where cut {
                if outer[i].x > 0 { east = true } else { west = true }
            }
        }
        guard east && west else { return }
        for piece in pieces {
            let outline = CGMutablePath()
            for ring in piece.rings {
                for (i, cut) in cuts(ring).enumerated() {
                    if i == 0 || cut { outline.move(to: ring[i]) } else { outline.addLine(to: ring[i]) }
                }
            }
            piece.outline = outline
        }
    }

    static func squaredDistance(_ p: CGPoint, _ a: CGPoint, _ b: CGPoint) -> CGFloat {
        let dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy
        let t = length == 0 ? 0 : min(1, max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length))
        let ex = p.x - a.x - t * dx, ey = p.y - a.y - t * dy
        return ex * ex + ey * ey
    }

    /// Wraps a longitude into -180 to 180.
    static func wrap(_ x: CGFloat) -> CGFloat {
        let r = (x + 180).truncatingRemainder(dividingBy: 360)
        return r < 0 ? r + 180 : r - 180
    }
}
