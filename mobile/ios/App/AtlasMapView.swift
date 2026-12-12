import UIKit

/// A country in the continent game: its polygons and, for a small one, the marker drawn in its place.
final class GameCountry {
    let id: String
    let shapes: [AtlasShape]
    let geometry: [Any]
    var span: CGFloat = 0
    var marker = CGPoint.zero

    init(id: String, geometry: JSON) {
        self.id = id
        let coordinates = geometry["coordinates"] as? [Any] ?? []
        self.geometry = geometry.text("type") == "Polygon" ? [coordinates] : coordinates
        shapes = Atlas.areas(self.geometry)
        for shape in shapes {
            let size = max(shape.bounds.width, shape.bounds.height)
            if size > span {
                span = size
                marker = CGPoint(x: shape.bounds.midX, y: shape.bounds.midY)
            }
        }
    }
}

/// A country's colour on a desert's countries card: not tapped, tapped, and after the check
/// right, missed (in the desert but not tapped) or wrong (tapped but not in the desert).
enum CountryTone {
    case none, tapped, right, missed, wrong

    var edge: UIColor {
        switch self {
        case .none: AtlasMapView.gameEdge
        case .tapped: AtlasMapView.pickedEdge
        case .right: UIColor(hex: 0x307058)
        case .missed, .wrong: UIColor(hex: 0xbc4141)
        }
    }
    var fill: UIColor {
        switch self {
        case .none: AtlasMapView.gameFill
        case .tapped: AtlasMapView.pickedFill
        case .right: UIColor(hex: 0x76a489)
        case .missed: UIColor(hex: 0xf3d0cc)
        case .wrong: UIColor(hex: 0xdf7771)
        }
    }
}

/// The world map: the packed map file drawn in tiles off the main thread, with the question's
/// place, pins, labels and game countries drawn live on top. The map repeats across the Pacific.
final class AtlasMapView: UIView {
    var onTap: ((Double, Double) -> Void)?
    /// Set while a pin question lets the player drag a pin: the pin's index and its new position.
    var onMovePin: ((Int, Double, Double) -> Void)?
    /// Set while a line question takes a line drawn with one finger, and given each finished stroke
    /// as longitude and latitude pairs. Two fingers then move and zoom the map.
    var onStroke: (([[Double]]) -> Void)? {
        didSet {
            oneFinger.forEach { $0.isEnabled = onStroke == nil }
            twoFingerPan?.isEnabled = onStroke != nil
            if onStroke == nil { dropStroke() }
        }
    }
    // The drawn line's colour, the colour of its stretches too far from the river or crest, and the
    // crest's colour, as on the website.
    static let lineColor = UIColor(hex: 0xa45631), apartColor = UIColor(hex: 0xe3a336, alpha: 0.55)
    static let crestColor = UIColor(hex: 0x2f4f5c)

    private(set) var lon: CGFloat = 0, south: CGFloat = -10, zoom: CGFloat = 1
    private var atlas: [AtlasShape] = []
    private var tiles: AtlasTiles?
    private var target: [AtlasShape] = []
    private var answerPoint: CGPoint?
    /// A large desert's centre and the distance from it, in km, that a pin may land.
    private var pinTarget: (center: CGPoint, km: Double)?
    private var tone = Theme.green
    private var pins: [[Double]] = []
    private var pointed: [AtlasShape] = []
    private var label: (text: String, at: CGPoint)?
    private var countries: [GameCountry] = []
    private var solved: Set<String> = []
    private var selected = ""
    /// A countries card's colours, in place of the game's, and the question its countries belong to.
    private var countryTones: [String: CountryTone]?
    private var countriesKey: String?
    /// A place drawn dashed over the countries: the desert, river or range on a checked countries card.
    private var overlay: [AtlasShape] = []
    private var grabbedPin: Int?
    private var pinOffset = CGPoint.zero
    private var tapNamed: Set<String> = []
    private var lastTap: (at: CGPoint, view: CGRect)?
    private var oneFinger: [UIGestureRecognizer] = []
    private var twoFingerPan: UIPanGestureRecognizer?
    // A drawn line's finished strokes, and a checked line's stretches too far apart and its crest,
    // in map coordinates.
    private var drawnLines: [CGPath] = [], apartLines: [CGPath] = [], crestLines: [CGPath] = []
    // The stroke under the finger: its touch, its points in the view, and the layer that shows it,
    // so drawing it redraws no map.
    private var strokeTouch: UITouch?
    private var strokePoints: [CGPoint] = []
    private let ink = CAShapeLayer()

    static let gameEdge = UIColor(hex: 0x175c69), gameFill = UIColor(hex: 0x9bd3d9)
    static let pickedEdge = UIColor(hex: 0x804b11), pickedFill = UIColor(hex: 0xf6c56a)
    static let namedEdge = UIColor(hex: 0x4e6d50), namedFill = UIColor(hex: 0xa8bb98)

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = Theme.ocean
        isOpaque = true
        contentMode = .redraw
        isAccessibilityElement = true
        accessibilityLabel = "World map"
        accessibilityIdentifier = "map"
        let pan = UIPanGestureRecognizer(target: self, action: #selector(panned(_:)))
        pan.maximumNumberOfTouches = 1
        let pinch = UIPinchGestureRecognizer(target: self, action: #selector(pinched(_:)))
        let doubleTap = UITapGestureRecognizer(target: self, action: #selector(doubleTapped(_:)))
        doubleTap.numberOfTapsRequired = 2
        let tap = UITapGestureRecognizer(target: self, action: #selector(tapped(_:)))
        tap.require(toFail: doubleTap)
        let movePan = UIPanGestureRecognizer(target: self, action: #selector(movedWithTwoFingers(_:)))
        movePan.minimumNumberOfTouches = 2
        movePan.isEnabled = false
        // A drawn stroke ends the moment the finger lifts.
        [pinch, movePan].forEach {
            $0.delegate = self
            $0.delaysTouchesEnded = false
        }
        [pan, pinch, doubleTap, tap, movePan].forEach(addGestureRecognizer)
        oneFinger = [pan, doubleTap, tap]
        twoFingerPan = movePan
        isMultipleTouchEnabled = true
        ink.fillColor = nil
        ink.strokeColor = Self.lineColor.cgColor
        ink.lineWidth = 3
        ink.lineCap = .round
        ink.lineJoin = .round
        ink.actions = ["path": NSNull(), "bounds": NSNull(), "position": NSNull()]
        layer.addSublayer(ink)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        ink.frame = bounds
        // A layer the view does not own draws at one pixel per point unless told the screen's scale.
        ink.contentsScale = traitCollection.displayScale
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    /// The middle of the view and the degrees of longitude it shows.
    var viewport: (longitude: Double, latitude: Double, degrees: Double) {
        (Double(Atlas.wrap(lon)), Double(-south), Double(bounds.width / max(scale, 0.0001)))
    }

    /// Shades the land by its relief, from the terrain tiles the website draws.
    var relief = false {
        didSet {
            if relief && reliefTiles == nil { reliefTiles = ReliefTiles { [weak self] in self?.setNeedsDisplay() } }
            setNeedsDisplay()
        }
    }
    private var reliefTiles: ReliefTiles?

    func setAtlas(_ shapes: [AtlasShape]) {
        atlas = shapes
        tiles = AtlasTiles(shapes: shapes) { [weak self] in self?.setNeedsDisplay() }
        setNeedsDisplay()
    }

    // MARK: Geometry

    var scale: CGFloat { max(0.01, min(bounds.width / 360, bounds.height / 180)) * zoom }

    private func limit(_ n: CGFloat, _ low: CGFloat, _ high: CGFloat) -> CGFloat { min(high, max(low, n)) }

    /// The map point under a point in the view.
    func mapPoint(_ point: CGPoint) -> CGPoint {
        CGPoint(x: lon + (point.x - bounds.midX) / scale, y: south + (point.y - bounds.midY) / scale)
    }

    func zoom(by factor: CGFloat, at point: CGPoint) {
        let before = scale
        zoom = limit(zoom * factor, 1, 2048)
        lon = Atlas.wrap(lon + (point.x - bounds.midX) * (1 / before - 1 / scale))
        south = limit(south + (point.y - bounds.midY) * (1 / before - 1 / scale), -90, 90)
        setNeedsDisplay()
    }

    /// Shows a region's bounds (west, south, east, north), or a point at a regional zoom, or the world.
    func frame(point: [Double]?, bounds box: [Double]?) {
        lon = 0; south = -10; zoom = 1
        if let box, box.count == 4 {
            let span = CGFloat(box[2] - box[0])
            lon = Atlas.wrap(CGFloat(box[0]) + span / 2)
            south = -CGFloat(box[1] + box[3]) / 2
            zoom = limit(min(285 / max(1, span), 140 / max(1, CGFloat(box[3] - box[1]))), 1, 32)
        } else if let point {
            lon = CGFloat(point[0]); south = -CGFloat(point[1]); zoom = 2.6
        }
        setNeedsDisplay()
    }

    /// Centres the highlighted place and shows it with about as much surrounding land again on each side.
    func fitPlace(point: [Double]?, maxZoom: CGFloat = 64) {
        frame(point: point, bounds: nil)
        guard point != nil, bounds.width > 0, bounds.height > 0 else { return }
        var dx: CGFloat = 0, dy: CGFloat = 0
        for shape in target {
            let b = shape.bounds
            dx = max(dx, abs(Atlas.wrap(b.minX - lon)), abs(Atlas.wrap(b.maxX - lon)))
            dy = max(dy, abs(b.minY - south), abs(b.maxY - south))
        }
        let base = min(bounds.width / 360, bounds.height / 180)
        zoom = limit(min(bounds.width / (base * 2.5 * max(dx, 1)), bounds.height / (base * 2.5 * max(dy, 1))), 1, maxZoom)
        setNeedsDisplay()
    }

    /// Moves the map as little as possible so the highlighted answer and the pins show in full.
    /// The map zooms out only when they cannot fit at the current zoom, and never zooms in.
    func showAnswer() {
        guard bounds.width > 0, bounds.height > 0 else { return }
        var box = CGRect.null
        for shape in target { box = box.union(shape.bounds) }
        if target.isEmpty, let answerPoint { box = box.union(CGRect(origin: answerPoint, size: .zero)) }
        for pin in pins { box = box.union(CGRect(x: pin[0], y: -pin[1], width: 0, height: 0)) }
        guard !box.isNull else { return }
        let margin: CGFloat = 28, s = scale
        let halfWidth = (bounds.width / 2 - margin) / s, halfHeight = (bounds.height / 2 - margin) / s
        if box.width > 2 * halfWidth || box.height > 2 * halfHeight {
            let base = min(bounds.width / 360, bounds.height / 180)
            zoom = limit(min((bounds.width - 2 * margin) / (base * max(box.width, 0.01)),
                             (bounds.height - 2 * margin) / (base * max(box.height, 0.01))), 1, zoom)
            lon = Atlas.wrap(box.midX)
            south = box.midY
        } else {
            if box.minX < lon - halfWidth { lon = box.minX + halfWidth } else if box.maxX > lon + halfWidth { lon = box.maxX - halfWidth }
            if box.minY < south - halfHeight { south = box.minY + halfHeight } else if box.maxY > south + halfHeight { south = box.maxY - halfHeight }
        }
        setNeedsDisplay()
    }

    // MARK: Content

    /// Shows a place's shape, or a dot at its centre, in a colour; nil clears it.
    func highlight(_ geometry: JSON?, center point: [Double]?, color: UIColor) {
        tone = color
        target = Atlas.shapes(of: geometry)
        if geometry?.text("type") == "Point", let coordinates = geometry?.point("coordinates") {
            answerPoint = CGPoint(x: coordinates[0], y: -coordinates[1])
        } else {
            answerPoint = point.map { CGPoint(x: $0[0], y: -$0[1]) }
        }
        setNeedsDisplay()
    }

    /// Shows a dashed circle of a radius in km around a centre, with the centre; nil clears it.
    func setTarget(center point: [Double]?, km: Double) {
        pinTarget = point.flatMap { km > 0 ? (center: CGPoint(x: $0[0], y: -$0[1]), km: km) : nil }
        setNeedsDisplay()
    }

    func setPins(_ values: [[Double]]) {
        if values.count != pins.count { grabbedPin = nil }
        pins = values
        setNeedsDisplay()
    }

    /// Draws a drawn line's finished strokes, given as lists of longitude and latitude pairs.
    func setStrokes(_ lines: [[[Double]]]) {
        drawnLines = Self.paths(lines)
        setNeedsDisplay()
    }

    /// Shows a checked line's stretches too far from the river or crest, and the crest; nil clears them.
    func setTraceResult(_ trace: JSON?) {
        let lines = { (key: String) in trace?[key] as? [[[Double]]] ?? [] }
        apartLines = Self.paths(lines("off") + lines("missed"))
        crestLines = Self.paths(lines("crest"))
        setNeedsDisplay()
    }

    /// A path for each line of longitude and latitude pairs, continuing across 180°.
    private static func paths(_ lines: [[[Double]]]) -> [CGPath] {
        lines.compactMap { line in
            guard line.count >= 2 else { return nil }
            let path = CGMutablePath()
            var previous: CGFloat = 0
            for (i, point) in line.enumerated() where point.count >= 2 {
                var x = CGFloat(point[0])
                if i > 0 { x += 360 * ((previous - x) / 360).rounded() }
                if i == 0 { path.move(to: CGPoint(x: x, y: -point[1])) } else { path.addLine(to: CGPoint(x: x, y: -point[1])) }
                previous = x
            }
            return path
        }
    }

    func setCountries(_ list: [GameCountry]) {
        countries = list.sorted { $0.span > $1.span }
        solved = []
        selected = ""
        clearLabel()
    }

    /// Shows a countries card's countries to tap, unless the map shows the same question's already.
    func showCountries(_ list: [JSON], key: String) {
        guard key != countriesKey else { return }
        setCountries(list.map { GameCountry(id: $0.text("id"), geometry: $0.object("geometry") ?? [:]) })
        countriesKey = key
    }

    /// Clears the countries of a countries card.
    func clearCardCountries() {
        guard countriesKey != nil else { return }
        countries = []
        countriesKey = nil
        countryTones = nil
        overlay = []
        setNeedsDisplay()
    }

    /// Colours countries by tone; a country the map leaves out is not tapped.
    func setCountryTones(_ tones: [String: CountryTone]) {
        countryTones = tones
        setNeedsDisplay()
    }

    /// Draws a place's outline dashed over the countries; nil clears it.
    func setOverlay(_ geometry: JSON?) {
        overlay = Atlas.shapes(of: geometry)
        setNeedsDisplay()
    }

    func gameProgress(solved ids: Set<String>, selected id: String) {
        solved = ids
        selected = id
        setNeedsDisplay()
    }

    /// The game country at a map point, cycling through the targets under it on repeated taps.
    func pickCountry(at point: CGPoint, includeNamed: Bool) -> String? {
        let matches = targets(at: point, includeNamed: includeNamed)
        guard !matches.isEmpty else { return nil }
        return matches[((matches.firstIndex(of: selected) ?? -1) + 1) % matches.count]
    }

    /// Every target at a map point, named or not, smallest first. Deserts overlap, so a tap can land on several.
    func pickAll(at point: CGPoint) -> [String] {
        targets(at: point, includeNamed: true)
    }

    private func targets(at point: CGPoint, includeNamed: Bool) -> [String] {
        var matches: [String] = []
        for country in countries.reversed() {
            if !includeNamed && solved.contains(country.id) { continue }
            let dx = Atlas.wrap(point.x - country.marker.x), dy = point.y - country.marker.y
            var hit = country.span * scale < 19 && hypot(dx, dy) * scale <= 14
            if !hit { hit = country.shapes.contains { $0.contains(CGPoint(x: Atlas.wrap(point.x), y: point.y)) } }
            if hit { matches.append(country.id) }
        }
        return matches
    }

    func centerOn(_ point: [Double]) {
        lon = Atlas.wrap(CGFloat(point[0]))
        south = -CGFloat(point[1])
        setNeedsDisplay()
    }

    func fitRegion(_ box: [Double]) {
        guard box.count == 4, bounds.width > 0, bounds.height > 0 else { return }
        lon = Atlas.wrap(CGFloat(box[0] + box[2]) / 2)
        south = -CGFloat(box[1] + box[3]) / 2
        let perDegree = min((bounds.width - 24) / CGFloat(box[2] - box[0]), (bounds.height - 24) / CGFloat(box[3] - box[1]))
        zoom = limit(perDegree / min(bounds.width / 360, bounds.height / 180), 1, 32)
        setNeedsDisplay()
    }

    /// Shades the country or territory at a point and labels it there. A tap in the sea names the place
    /// whose outline lies within 16 points on screen. Further taps within 8 points of the last one, with
    /// the map unmoved, name the other places in reach one after another.
    @discardableResult
    func pointAt(longitude: Double, latitude: Double) -> String? {
        pointed = []
        label = nil
        let at = CGPoint(x: longitude, y: -latitude)
        let view = CGRect(x: lon, y: south, width: scale, height: 0)
        if let last = lastTap, last.view == view, hypot(Atlas.wrap(at.x - last.at.x), at.y - last.at.y) * scale <= 8 {
        } else {
            tapNamed = []
        }
        lastTap = (at, view)
        let names = placesNear(at, reach: 16 / scale)
        var hit = names.first { !tapNamed.contains($0) }
        if hit == nil {
            tapNamed = []
            hit = names.first
        }
        if let hit {
            tapNamed.insert(hit)
            pointed = atlas.filter { $0.name == hit }
            showLabel(hit, longitude: longitude, latitude: latitude)
        }
        setNeedsDisplay()
        return hit
    }

    private func placesNear(_ point: CGPoint, reach: CGFloat) -> [String] {
        var inside: [AtlasShape] = []
        var distances: [String: CGFloat] = [:]
        for shape in atlas {
            guard let name = shape.name else { continue }
            if shape.contains(point) {
                inside.append(shape)
            } else {
                let distance = shape.distance(to: point, reach: reach)
                if distance <= reach { distances[name] = min(distances[name] ?? .infinity, distance) }
            }
        }
        inside.sort { $0.bounds.width * $0.bounds.height < $1.bounds.width * $1.bounds.height }
        var names: [String] = []
        for name in inside.compactMap(\.name) + distances.sorted(by: { $0.value < $1.value }).map(\.key) where !names.contains(name) {
            names.append(name)
        }
        return names
    }

    func showLabel(_ text: String, longitude: Double, latitude: Double) {
        label = (text, CGPoint(x: longitude, y: -latitude))
        UIAccessibility.post(notification: .announcement, argument: text)
        setNeedsDisplay()
    }

    func clearLabel() {
        pointed = []
        tapNamed = []
        label = nil
        setNeedsDisplay()
    }

    // MARK: Gestures

    @objc private func panned(_ gesture: UIPanGestureRecognizer) {
        let location = gesture.location(in: self)
        if gesture.state == .began {
            grabbedPin = onMovePin == nil ? nil : findPin(location - gesture.translation(in: self))
        }
        if grabbedPin != nil {
            movePin(to: location)
        } else if gesture.state == .began || gesture.state == .changed {
            let moved = gesture.translation(in: self)
            lon = Atlas.wrap(lon - moved.x / scale)
            south = limit(south - moved.y / scale, -85, 85)
            gesture.setTranslation(.zero, in: self)
            setNeedsDisplay()
        }
        if gesture.state == .ended || gesture.state == .cancelled { grabbedPin = nil }
    }

    private func findPin(_ point: CGPoint) -> Int? {
        let touch = mapPoint(point)
        var closest: CGFloat = 24, hit: Int?
        for (i, pin) in pins.enumerated() {
            let dx = Atlas.wrap(CGFloat(pin[0]) - touch.x) * scale, dy = (-CGFloat(pin[1]) - touch.y) * scale
            let distance = hypot(dx, dy)
            if distance <= closest {
                closest = distance
                hit = i
                pinOffset = CGPoint(x: dx, y: dy)
            }
        }
        return hit
    }

    private func movePin(to point: CGPoint) {
        guard let index = grabbedPin, let onMovePin else { return }
        let at = mapPoint(CGPoint(x: point.x + pinOffset.x, y: point.y + pinOffset.y))
        onMovePin(index, Double(Atlas.wrap(at.x)), Double(limit(-at.y, -90, 90)))
    }

    @objc private func movedWithTwoFingers(_ gesture: UIPanGestureRecognizer) {
        guard gesture.state == .began || gesture.state == .changed else { return }
        let moved = gesture.translation(in: self)
        lon = Atlas.wrap(lon - moved.x / scale)
        south = limit(south - moved.y / scale, -85, 85)
        gesture.setTranslation(.zero, in: self)
        setNeedsDisplay()
    }

    // MARK: Drawing a line

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard onStroke != nil else { return super.touchesBegan(touches, with: event) }
        if strokeTouch == nil, (event?.touches(for: self)?.count ?? touches.count) == 1, let touch = touches.first {
            strokeTouch = touch
            strokePoints = [touch.location(in: self)]
        } else {
            // A second finger moves the map, so the stroke begun is dropped.
            dropStroke()
        }
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard onStroke != nil else { return super.touchesMoved(touches, with: event) }
        guard let touch = strokeTouch, touches.contains(touch) else { return }
        for sample in event?.coalescedTouches(for: touch) ?? [touch] { addStrokePoint(sample.location(in: self)) }
        // The points iOS predicts the finger reaches next show at once and are not kept.
        let predicted = event?.predictedTouches(for: touch)?.map { $0.location(in: self) } ?? []
        showInk(strokePoints + predicted)
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard onStroke != nil else { return super.touchesEnded(touches, with: event) }
        guard let touch = strokeTouch, touches.contains(touch) else { return }
        addStrokePoint(touch.location(in: self))
        finishStroke()
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard onStroke != nil else { return super.touchesCancelled(touches, with: event) }
        dropStroke()
    }

    /// Adds a point under the finger to the stroke, once the finger has moved 2 points.
    private func addStrokePoint(_ point: CGPoint) {
        if let last = strokePoints.last, hypot(point.x - last.x, point.y - last.y) < 2 { return }
        strokePoints.append(point)
    }

    private func showInk(_ points: [CGPoint]) {
        let path = CGMutablePath()
        path.addLines(between: points)
        ink.path = path
    }

    /// Hands a stroke at least 8 points long to onStroke, keeping the points that move it by over 1 point.
    private func finishStroke() {
        let points = strokePoints
        dropStroke()
        let length = zip(points, points.dropFirst()).reduce(CGFloat(0)) { $0 + hypot($1.1.x - $1.0.x, $1.1.y - $1.0.y) }
        guard length >= 8, let onStroke else { return }
        onStroke(Self.simplify(points, tolerance: 1).map {
            let at = mapPoint($0)
            return [(Double(Atlas.wrap(at.x)) * 1e4).rounded() / 1e4, (Double(limit(-at.y, -90, 90)) * 1e4).rounded() / 1e4]
        })
    }

    private func dropStroke() {
        strokeTouch = nil
        strokePoints = []
        ink.path = nil
    }

    /// The points of a line that move it by more than tolerance (Douglas–Peucker).
    static func simplify(_ points: [CGPoint], tolerance: CGFloat) -> [CGPoint] {
        guard points.count > 2 else { return points }
        var keep = [Bool](repeating: false, count: points.count)
        keep[0] = true
        keep[points.count - 1] = true
        var stack = [(0, points.count - 1)]
        while let (first, last) = stack.popLast() {
            let a = points[first], dx = points[last].x - a.x, dy = points[last].y - a.y, length = hypot(dx, dy)
            var worst = tolerance, farthest = -1
            for i in (first + 1)..<last {
                let px = points[i].x - a.x, py = points[i].y - a.y
                let distance = length == 0 ? hypot(px, py) : abs(px * dy - py * dx) / length
                if distance > worst {
                    worst = distance
                    farthest = i
                }
            }
            guard farthest >= 0 else { continue }
            keep[farthest] = true
            stack.append((first, farthest))
            stack.append((farthest, last))
        }
        return points.indices.filter { keep[$0] }.map { points[$0] }
    }

    @objc private func pinched(_ gesture: UIPinchGestureRecognizer) {
        zoom(by: gesture.scale, at: gesture.location(in: self))
        gesture.scale = 1
    }

    @objc private func doubleTapped(_ gesture: UITapGestureRecognizer) {
        zoom(by: 2, at: gesture.location(in: self))
    }

    @objc private func tapped(_ gesture: UITapGestureRecognizer) {
        let at = mapPoint(gesture.location(in: self))
        guard abs(at.y) <= 90 else { return }
        onTap?(Double(Atlas.wrap(at.x)), Double(-at.y))
    }

    // MARK: Drawing

    override func draw(_ rect: CGRect) {
        guard let c = UIGraphicsGetCurrentContext() else { return }
        c.setFillColor(Theme.ocean.cgColor)
        c.fill(bounds)
        let s = scale, halfWidth = bounds.width / (2 * s), halfHeight = bounds.height / (2 * s)
        c.saveGState()
        c.translateBy(x: bounds.midX, y: bounds.midY)
        c.scaleBy(x: s, y: s)
        c.translateBy(x: -lon, y: -south)
        let first = Int(floor((lon - halfWidth + 180) / 360)), last = Int(floor((lon + halfWidth + 180) / 360))
        for world in first...last {
            c.saveGState()
            c.translateBy(x: CGFloat(world) * 360, y: 0)
            let visible = CGRect(x: lon - halfWidth - CGFloat(world) * 360, y: south - halfHeight,
                                 width: 2 * halfWidth, height: 2 * halfHeight)
            tiles?.draw(in: c, visible: visible, scale: s, zoom: zoom, screen: traitCollection.displayScale)
            if relief { reliefTiles?.draw(in: c, visible: visible, pixelsPerDegree: s * traitCollection.displayScale) }
            for shape in pointed where shape.bounds.intersects(visible) {
                fill(c, shape, UIColor(hex: 0x82a58e, alpha: 0.25))
            }
            for country in countries where country.id != selected { drawCountry(c, country, visible, s) }
            if let active = countries.first(where: { $0.id == selected }) { drawCountry(c, active, visible, s) }
            for shape in overlay where shape.bounds.intersects(visible) {
                // A river is a line (style 2) and takes no fill.
                if shape.style != 2 { fill(c, shape, UIColor(hex: 0x98763c, alpha: 0.3)) }
                c.saveGState()
                c.setLineDash(phase: 0, lengths: [6 / s, 5 / s])
                stroke(c, shape.stroke, UIColor(hex: 0x5b3c11), 2 / s)
                c.restoreGState()
            }
            drawLines(c, apartLines, Self.apartColor, 12 / s)
            var large = false
            for shape in target {
                // Over relief shading, a lighter fill keeps the terrain under the answer visible.
                if shape.style != 2 { fill(c, shape, tone.withAlphaComponent(relief ? 0.13 : 0.47)) }
                stroke(c, shape.stroke, tone, 2 / s)
                if max(shape.bounds.width, shape.bounds.height) * s > 12 { large = true }
            }
            if !large, let answerPoint { dot(c, answerPoint, tone, 5 / s) }
            if let pinTarget { drawTarget(c, pinTarget.center, pinTarget.km, s) }
            drawLines(c, crestLines, Self.crestColor, 3 / s, dotted: true)
            for (i, pin) in pins.enumerated() {
                let point = CGPoint(x: pin[0], y: -pin[1])
                if i > 0 {
                    let previous = CGPoint(x: pins[i - 1][0], y: -pins[i - 1][1])
                    c.setStrokeColor(Theme.pin.cgColor)
                    c.setLineWidth(2 / s)
                    c.strokeLineSegments(between: [previous, point])
                }
                dot(c, point, Theme.pin, 4 / s)
            }
            drawLines(c, drawnLines, Self.lineColor, 3 / s)
            c.restoreGState()
        }
        c.restoreGState()
        if let label { drawLabel(c, label.text, at: label.at) }
    }

    /// Draws lines with round ends, as dots when dotted is set.
    private func drawLines(_ c: CGContext, _ lines: [CGPath], _ color: UIColor, _ width: CGFloat, dotted: Bool = false) {
        guard !lines.isEmpty else { return }
        c.saveGState()
        lines.forEach(c.addPath)
        c.setStrokeColor(color.cgColor)
        c.setLineWidth(width)
        c.setLineCap(.round)
        c.setLineJoin(.round)
        if dotted { c.setLineDash(phase: 0, lengths: [0, width * 5 / 3]) }
        c.strokePath()
        c.restoreGState()
    }

    private func fill(_ c: CGContext, _ shape: AtlasShape, _ color: UIColor) {
        c.addPath(shape.path)
        c.setFillColor(color.cgColor)
        c.fillPath(using: .evenOdd)
    }

    private func stroke(_ c: CGContext, _ path: CGPath, _ color: UIColor, _ width: CGFloat) {
        c.addPath(path)
        c.setStrokeColor(color.cgColor)
        c.setLineWidth(width)
        c.setLineJoin(.round)
        c.strokePath()
    }

    /// Draws the target circle, an ellipse on this map's longitude and latitude grid.
    private func drawTarget(_ c: CGContext, _ point: CGPoint, _ km: Double, _ s: CGFloat) {
        let north = CGFloat(km / 111.195), east = north / CGFloat(max(0.05, cos(point.y * .pi / 180)))
        c.saveGState()
        c.setStrokeColor(tone.cgColor)
        c.setLineWidth(2 / s)
        c.setLineDash(phase: 0, lengths: [6 / s, 5 / s])
        c.strokeEllipse(in: CGRect(x: point.x - east, y: point.y - north, width: 2 * east, height: 2 * north))
        c.restoreGState()
        dot(c, point, tone, 5 / s)
    }

    private func dot(_ c: CGContext, _ point: CGPoint, _ color: UIColor, _ radius: CGFloat) {
        let outer = radius * 1.25
        c.setFillColor(UIColor.white.cgColor)
        c.fillEllipse(in: CGRect(x: point.x - outer, y: point.y - outer, width: 2 * outer, height: 2 * outer))
        c.setFillColor(color.cgColor)
        c.fillEllipse(in: CGRect(x: point.x - radius, y: point.y - radius, width: 2 * radius, height: 2 * radius))
    }

    private func drawCountry(_ c: CGContext, _ country: GameCountry, _ visible: CGRect, _ s: CGFloat) {
        let tone = countryTones.map { $0[country.id] ?? CountryTone.none }
        let current = tone.map { $0 != .none } ?? (country.id == selected), named = solved.contains(country.id)
        let edge = tone?.edge ?? (current ? Self.pickedEdge : named ? Self.namedEdge : Self.gameEdge)
        let fillColor = tone?.fill ?? (current ? Self.pickedFill : named ? Self.namedFill : Self.gameFill)
        for shape in country.shapes where shape.bounds.intersects(visible) {
            fill(c, shape, fillColor)
            stroke(c, shape.stroke, edge, (current ? 2.4 : 1.35) / s)
        }
        if country.span * s < 19 {
            let r: CGFloat = 1 / s
            c.setFillColor(UIColor.white.cgColor)
            c.fillEllipse(in: CGRect(x: country.marker.x - 8 * r, y: country.marker.y - 8 * r, width: 16 * r, height: 16 * r))
            c.setFillColor(edge.cgColor)
            c.fillEllipse(in: CGRect(x: country.marker.x - 7 * r, y: country.marker.y - 7 * r, width: 14 * r, height: 14 * r))
            let inner = (current ? 4 : 5) * r
            c.setFillColor(fillColor.cgColor)
            c.fillEllipse(in: CGRect(x: country.marker.x - inner, y: country.marker.y - inner, width: 2 * inner, height: 2 * inner))
        }
    }

    /// Draws the label beside its point like the website's map tooltip, kept inside the view.
    private func drawLabel(_ c: CGContext, _ text: String, at point: CGPoint) {
        let x = bounds.midX + Atlas.wrap(point.x - lon) * scale, y = bounds.midY + (point.y - south) * scale
        let attributes: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: 14, weight: .medium),
                                                         .foregroundColor: UIColor(hex: 0x315565)]
        let size = (text as NSString).size(withAttributes: attributes)
        var box = CGRect(x: x + 10, y: y - size.height / 2 - 6, width: size.width + 16, height: size.height + 12)
        box.origin.x = min(max(4, box.minX), bounds.width - box.width - 4)
        box.origin.y = min(max(4, box.minY), bounds.height - box.height - 4)
        let shape = UIBezierPath(roundedRect: box, cornerRadius: 6)
        c.setFillColor(UIColor.white.withAlphaComponent(0.95).cgColor)
        c.addPath(shape.cgPath)
        c.fillPath()
        c.setStrokeColor(Theme.line.cgColor)
        c.addPath(shape.cgPath)
        c.strokePath()
        (text as NSString).draw(at: CGPoint(x: box.minX + 8, y: box.minY + 6), withAttributes: attributes)
    }
}

private func - (a: CGPoint, b: CGPoint) -> CGPoint { CGPoint(x: a.x - b.x, y: a.y - b.y) }

extension AtlasMapView: UIGestureRecognizerDelegate {
    /// Two fingers move and zoom the map together while a line is drawn.
    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
        (gesture === twoFingerPan && other is UIPinchGestureRecognizer) || (other === twoFingerPan && gesture is UIPinchGestureRecognizer)
    }
}

/// Draws the map file's land, lakes and borders into images off the main thread, nearest tiles first.
/// Pins and question overlays stay live vectors.
final class AtlasTiles {
    private static let size: CGFloat = 256
    private let shapes: [AtlasShape]
    private let changed: () -> Void
    private let worker = DispatchQueue(label: "com.agiantbunny.geo.map-tiles", qos: .userInitiated)
    private let cache = NSCache<NSString, CGImage>()
    private var overview: CGImage?
    private var loading = false
    private var current = (level: -1, band: -1)
    // The worker skips tiles for a zoom the map has left.
    private let lock = NSLock()
    private var latest = 0
    private var generation: Int {
        get { lock.lock(); defer { lock.unlock() }; return latest }
        set { lock.lock(); latest = newValue; lock.unlock() }
    }

    init(shapes: [AtlasShape], changed: @escaping () -> Void) {
        self.shapes = shapes
        self.changed = changed
        cache.totalCostLimit = 24 * 1024 * 1024
        worker.async { [weak self] in
            guard let self else { return }
            let low = self.render(west: -180, north: -90, scale: 1024 / 360, width: 1024, height: 512, pixels: 1, band: 1)
            DispatchQueue.main.async { self.overview = low; self.changed() }
        }
    }

    func draw(in c: CGContext, visible: CGRect, scale: CGFloat, zoom: CGFloat, screen: CGFloat) {
        if let overview { image(c, overview, CGRect(x: -180, y: -90, width: 360, height: 180)) }
        let level = max(1, Int((log2(scale * 360 / Self.size)).rounded()))
        let band = Int(floor(log2(zoom + 0.01))) + 1
        if level != current.level || band != current.band {
            current = (level, band)
            generation += 1
        }
        let columns = 1 << level, span = 360 / CGFloat(columns)
        let left = max(0, Int(floor((visible.minX + 180) / span))), right = min(columns - 1, Int(floor((visible.maxX + 180) / span)))
        let top = max(0, Int(floor((visible.minY + 90) / span))), bottom = min(columns / 2 - 1, Int(floor((visible.maxY + 90) / span)))
        var missing: [(x: Int, y: Int, distance: CGFloat)] = []
        if left <= right && top <= bottom {
            for y in top...bottom {
                for x in left...right {
                    let area = CGRect(x: CGFloat(x) * span - 180, y: CGFloat(y) * span - 90, width: span, height: span)
                    if let tile = cache.object(forKey: "\(level)/\(band)/\(x)/\(y)" as NSString) {
                        image(c, tile, area)
                    } else {
                        missing.append((x, y, hypot(area.midX - visible.midX, area.midY - visible.midY)))
                    }
                }
            }
        }
        guard !missing.isEmpty, !loading else { return }
        loading = true
        let batch = missing.sorted { $0.distance < $1.distance }.prefix(4)
        let requested = generation
        worker.async { [weak self] in
            guard let self else { return }
            var made: [(String, CGImage)] = []
            for tile in batch {
                if requested != self.generation { break }
                let image = self.render(west: CGFloat(tile.x) * span - 180, north: CGFloat(tile.y) * span - 90,
                                        scale: Self.size / span, width: Int(Self.size), height: Int(Self.size),
                                        pixels: screen, band: band)
                if let image { made.append(("\(level)/\(band)/\(tile.x)/\(tile.y)", image)) }
            }
            DispatchQueue.main.async {
                for (key, image) in made { self.cache.setObject(image, forKey: key as NSString, cost: image.bytesPerRow * image.height) }
                self.loading = false
                self.changed()
            }
        }
    }

    /// Draws an image into a map rectangle, upright: map y grows southward, like image rows.
    private func image(_ c: CGContext, _ image: CGImage, _ area: CGRect) {
        c.saveGState()
        c.translateBy(x: area.minX, y: area.maxY)
        c.scaleBy(x: 1, y: -1)
        c.interpolationQuality = .medium
        c.draw(image, in: CGRect(origin: .zero, size: area.size))
        c.restoreGState()
    }

    private func render(west: CGFloat, north: CGFloat, scale: CGFloat, width: Int, height: Int, pixels: CGFloat, band: Int) -> CGImage? {
        let pw = Int(CGFloat(width) * pixels), ph = Int(CGFloat(height) * pixels)
        guard let c = CGContext(data: nil, width: pw, height: ph, bitsPerComponent: 8, bytesPerRow: 0,
                                space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
        // Map y grows southward; the bitmap's rows start at the bottom.
        c.translateBy(x: 0, y: CGFloat(ph))
        c.scaleBy(x: pixels * scale, y: -pixels * scale)
        c.translateBy(x: -west, y: -north)
        c.setFillColor(Theme.ocean.cgColor)
        c.fill(CGRect(x: west, y: north, width: CGFloat(width) / scale, height: CGFloat(height) / scale))
        let margin = 2 / scale
        let area = CGRect(x: west - margin, y: north - margin, width: CGFloat(width) / scale + 2 * margin,
                          height: CGFloat(height) / scale + 2 * margin)
        c.setLineJoin(.round)
        for shape in shapes where Int(shape.minZoom) <= band && shape.bounds.intersects(area) {
            if shape.style == 0 || shape.style == 1 || shape.style == 4 {
                c.addPath(shape.path)
                c.setFillColor((shape.style == 4 ? Theme.ocean : Theme.land).cgColor)
                c.fillPath(using: .evenOdd)
            }
            if shape.style != 1 {
                c.addPath(shape.stroke)
                c.setStrokeColor((shape.style == 3 ? UIColor(hex: 0xbbc4bd) : Theme.edge).cgColor)
                c.setLineWidth((shape.style == 3 ? 0.5 : 0.7) / scale)
                c.strokePath()
            }
        }
        return c.makeImage()
    }
}

/// The map with its zoom buttons in the top left corner.
final class MapPane: UIView {
    let map = AtlasMapView()

    override init(frame: CGRect) {
        super.init(frame: frame)
        clipsToBounds = true
        map.translatesAutoresizingMaskIntoConstraints = false
        addSubview(map)
        let controls = Theme.stack(spacing: 0)
        controls.backgroundColor = Theme.paper
        controls.layer.cornerRadius = 7
        controls.layer.borderColor = Theme.line.cgColor
        controls.layer.borderWidth = 1
        controls.clipsToBounds = true
        for (symbol, name, factor) in [("+", "Zoom in", CGFloat(2)), ("−", "Zoom out", CGFloat(0.5))] {
            let button = UIButton(type: .system, primaryAction: UIAction { [weak map] _ in
                guard let map else { return }
                map.zoom(by: factor, at: CGPoint(x: map.bounds.midX, y: map.bounds.midY))
            })
            button.setTitle(symbol, for: .normal)
            button.titleLabel?.font = .systemFont(ofSize: 22)
            button.tintColor = Theme.accent
            button.accessibilityLabel = name
            button.widthAnchor.constraint(equalToConstant: 44).isActive = true
            button.heightAnchor.constraint(equalToConstant: 44).isActive = true
            controls.addArrangedSubview(button)
        }
        controls.translatesAutoresizingMaskIntoConstraints = false
        addSubview(controls)
        NSLayoutConstraint.activate([
            map.leadingAnchor.constraint(equalTo: leadingAnchor), map.trailingAnchor.constraint(equalTo: trailingAnchor),
            map.topAnchor.constraint(equalTo: topAnchor), map.bottomAnchor.constraint(equalTo: bottomAnchor),
            controls.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 10),
            controls.topAnchor.constraint(equalTo: topAnchor, constant: 10),
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }
}
