import UIKit

/// The terrain table shared with the website and Android (data/terrain.json): the relief tile sets,
/// how the 3D terrain frames a view, and the colours of its heights.
struct TerrainTable {
    struct TileSet {
        let folder: String
        let west: CGFloat, south: CGFloat, east: CGFloat, north: CGFloat
        let minZoom: Int, maxZoom: Int

        /// Whether a tile overlaps the set, with the tile's top measured in degrees south of the equator.
        func overlaps(left: CGFloat, top: CGFloat, side: CGFloat) -> Bool {
            left < east && left + side > west && top < -south && top + side > -north
        }
    }

    /// The 3D terrain around a view: the degrees of longitude and latitude it covers, the latitude of its
    /// north edge, its north-south length in mesh units (the mesh is 2 units wide), and mesh units per metre.
    struct Frame { let width, depth, north, length, heightScale: Double }

    let world: TileSet, regional: TileSet
    private let frameTable: JSON
    private let heights: [Double]
    private let colours: [UIColor]

    static let shared = TerrainTable(file: Bundle.main.bundleURL.appendingPathComponent("terrain.json"))

    init(file: URL) {
        let table = (try? Data(contentsOf: file)).flatMap { try? JSONSerialization.jsonObject(with: $0) as? JSON } ?? [:]
        let tiles = table.object("tiles") ?? [:]
        func set(_ folder: String) -> TileSet {
            let entry = tiles.object(folder) ?? [:]
            let extent = (entry["extent"] as? [NSNumber])?.map { CGFloat($0.doubleValue) } ?? [-180, -90, 180, 90]
            return TileSet(folder: folder, west: extent[0], south: extent[1], east: extent[2], north: extent[3],
                           minZoom: entry.int("minZoom"), maxZoom: entry.int("maxZoom"))
        }
        world = set("world")
        regional = set("nz")
        frameTable = table.object("frame") ?? [:]
        let stops = table["meshColours"] as? [[Any]] ?? []
        heights = stops.compactMap { ($0.first as? NSNumber)?.doubleValue }
        colours = stops.compactMap { ($0.last as? String).map { UIColor(hex: UInt32($0.dropFirst(), radix: 16) ?? 0) } }
    }

    /// Frames the 3D terrain around a view centred on a latitude and some degrees wide, as the website's
    /// terrainFrame does. tests/fixtures/terrain-frames.json holds examples the website and Android check.
    func frame(latitude: Double, degrees: Double) -> Frame {
        let f = { (key: String) in frameTable.double(key) ?? 0 }
        let cosine = max(f("minimumCosine"), cos(latitude * .pi / 180))
        let width = min(f("maximumWidth"), max(f("minimumWidth") / cosine, degrees))
        let depth = min(f("maximumDepth"), width * cosine * f("depthPerWidth"))
        let north = min(90, max(-90 + depth, latitude + depth / 2))
        let km = width * cosine * f("kmPerDegree")
        return Frame(width: width, depth: depth, north: north, length: 2 * depth / (width * cosine),
                     heightScale: 2 / (1000 * km) * min(f("maximumExaggeration"), km / f("kmPerExaggeration")))
    }

    /// The terrain colour at a height in metres, blended between the two stops around it, as on the website.
    func meshColour(_ height: Double) -> (r: CGFloat, g: CGFloat, b: CGFloat) {
        guard heights.count > 1 else { return (0.6, 0.7, 0.5) }
        var band = 1
        while band < heights.count - 1 && height > heights[band] { band += 1 }
        let t = CGFloat(max(0, min(1, (height - heights[band - 1]) / (heights[band] - heights[band - 1]))))
        var (r0, g0, b0, a0): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
        var (r1, g1, b1, a1): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
        colours[band - 1].getRed(&r0, green: &g0, blue: &b0, alpha: &a0)
        colours[band].getRed(&r1, green: &g1, blue: &b1, alpha: &a1)
        return (r0 + (r1 - r0) * t, g0 + (g1 - g0) * t, b0 + (b1 - b0) * t)
    }
}

/// The relief shading drawn over the map: the website's EPSG:4326 terrain tiles, decoded off the main
/// thread. Levels count rows of tiles: level z has 2^z rows and twice as many columns.
final class ReliefTiles {
    private let table = TerrainTable.shared
    private let cache = NSCache<NSString, UIImage>()
    private var pending = Set<String>(), absent = Set<String>()
    private let queue = DispatchQueue(label: "com.agiantbunny.geo.relief", qos: .userInitiated)
    private let folder = Bundle.main.bundleURL.appendingPathComponent("terrain")
    private let changed: () -> Void
    private var worldLevel = -1, regionalLevel = -1

    init(changed: @escaping () -> Void) {
        self.changed = changed
        cache.totalCostLimit = 24 * 1024 * 1024
    }

    /// Draws the tiles that cover the visible map. pixelsPerDegree picks the level whose tiles match
    /// the screen's resolution.
    func draw(in c: CGContext, visible: CGRect, pixelsPerDegree: CGFloat) {
        let level = Int(log2(pixelsPerDegree * 180 / 256).rounded())
        worldLevel = min(table.world.maxZoom, max(table.world.minZoom, level))
        regionalLevel = level >= table.regional.minZoom ? min(table.regional.maxZoom, level) : -1
        UIGraphicsPushContext(c)
        defer { UIGraphicsPopContext() }
        band(visible, 0, table.world)
        if worldLevel > 0 { band(visible, worldLevel, table.world) }
        if regionalLevel >= 0 { band(visible, regionalLevel, table.regional) }
    }

    private func band(_ visible: CGRect, _ z: Int, _ set: TerrainTable.TileSet) {
        let rows = 1 << z
        let side = 180 / CGFloat(rows)
        let x0 = max(0, Int(floor((visible.minX + 180) / side))), x1 = min(rows * 2 - 1, Int(floor((visible.maxX + 180) / side)))
        let y0 = max(0, Int(floor((visible.minY + 90) / side))), y1 = min(rows - 1, Int(floor((visible.maxY + 90) / side)))
        guard x0 <= x1, y0 <= y1 else { return }
        for x in x0...x1 {
            for y in y0...y1 {
                let left = CGFloat(x) * side - 180, top = CGFloat(y) * side - 90
                if set.folder != table.world.folder && !set.overlaps(left: left, top: top, side: side) { continue }
                let key = "\(set.folder)/\(z)/\(x)/\(y).webp"
                if let image = cache.object(forKey: key as NSString) {
                    image.draw(in: CGRect(x: left, y: top, width: side, height: side))
                } else if !absent.contains(key), !pending.contains(key) {
                    load(key, level: z, regional: set.folder != table.world.folder)
                }
            }
        }
    }

    private func load(_ key: String, level: Int, regional: Bool) {
        pending.insert(key)
        let file = folder.appendingPathComponent(key)
        queue.async { [weak self] in
            // A tile of a level the map has left by now is not decoded.
            let current = DispatchQueue.main.sync { regional ? self?.regionalLevel : self?.worldLevel }
            let image = level == 0 || level == current ? UIImage(contentsOfFile: file.path)?.preparingForDisplay() : nil
            DispatchQueue.main.async {
                guard let self else { return }
                self.pending.remove(key)
                if let image {
                    self.cache.setObject(image, forKey: key as NSString, cost: Int(image.size.width * image.size.height * 4))
                    self.changed()
                } else if level == 0 || level == (regional ? self.regionalLevel : self.worldLevel) {
                    // Regional coverage ends at the coast.
                    self.absent.insert(key)
                }
            }
        }
    }
}
