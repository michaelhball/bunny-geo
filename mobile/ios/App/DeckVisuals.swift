import UIKit

enum DeckVisuals {
    /// A flag the build rendered from the website's SVG, such as "/flags/ug-flag-brazil.svg".
    static func flag(_ asset: String, description: String) -> UIImageView {
        let view = UIImageView()
        view.contentMode = .scaleAspectFit
        view.isAccessibilityElement = true
        view.accessibilityLabel = description
        let name = (asset as NSString).lastPathComponent
        let file = Bundle.main.bundleURL.appendingPathComponent("flags").appendingPathComponent(name + ".png")
        if asset.hasPrefix("/flags/"), let image = UIImage(contentsOfFile: file.path) {
            view.image = image
        } else {
            view.accessibilityLabel = "Flag unavailable"
        }
        return view
    }
}

/// Draws an outline card's shape as the study engine sends it. A shape with a closer framing opens
/// with it, and a button switches to the full extent and back, as on the website.
final class OutlineView: UIView {
    private var paths: [CGPath] = []
    private var full = CGRect.zero, closer: CGRect?
    private var showAll = false
    private let toggle = UIButton(type: .system)

    init(_ outline: JSON?) {
        super.init(frame: .zero)
        backgroundColor = .clear
        isAccessibilityElement = true
        accessibilityLabel = "Country outline"
        guard let outline, let box = Self.box(outline.text("viewBox")) else { return }
        full = box
        closer = Self.box(outline.text("focusedViewBox"))
        paths = (outline["paths"] as? [String] ?? []).compactMap(Self.path)
        guard closer != nil else { return }
        toggle.setTitle("Show full extent", for: .normal)
        toggle.tintColor = Theme.accent
        toggle.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            self.showAll.toggle()
            self.toggle.setTitle(self.showAll ? "Zoom in" : "Show full extent", for: .normal)
            self.setNeedsDisplay()
        }, for: .primaryActionTriggered)
        toggle.translatesAutoresizingMaskIntoConstraints = false
        addSubview(toggle)
        NSLayoutConstraint.activate([toggle.trailingAnchor.constraint(equalTo: trailingAnchor),
                                     toggle.bottomAnchor.constraint(equalTo: bottomAnchor)])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    /// Four numbers: left, top, width and height.
    private static func box(_ text: String) -> CGRect? {
        let numbers = text.split(separator: " ").compactMap { Double($0) }
        return numbers.count == 4 && numbers[2] > 0 && numbers[3] > 0
            ? CGRect(x: numbers[0], y: numbers[1], width: numbers[2], height: numbers[3]) : nil
    }

    /// The engine writes only numbers and the path commands M, L and Z.
    private static func path(_ d: String) -> CGPath? {
        var spaced = ""
        for character in d {
            if "MLZ".contains(character) { spaced += " \(character) " }
            else if character == "," { spaced += " " }
            else if "-0123456789.e ".contains(character) { spaced.append(character) }
            else { return nil }
        }
        let path = CGMutablePath()
        var command: Substring = "M", numbers: [CGFloat] = []
        for token in spaced.split(separator: " ") {
            if token == "M" || token == "L" { command = token; continue }
            if token == "Z" { path.closeSubpath(); continue }
            guard let value = Double(token) else { return nil }
            numbers.append(CGFloat(value))
            guard numbers.count == 2 else { continue }
            let point = CGPoint(x: numbers[0], y: numbers[1])
            numbers = []
            if command == "M" { path.move(to: point); command = "L" } else { path.addLine(to: point) }
        }
        return path
    }

    override func draw(_ rect: CGRect) {
        guard let c = UIGraphicsGetCurrentContext(), !paths.isEmpty else { return }
        let box = showAll ? full : closer ?? full
        let area = bounds.insetBy(dx: bounds.width * 0.05, dy: bounds.height * 0.05)
        let s = min(area.width / box.width, area.height / box.height)
        c.translateBy(x: area.midX - box.midX * s, y: area.midY - box.midY * s)
        c.scaleBy(x: s, y: s)
        c.setFillColor(Theme.green.cgColor)
        for path in paths { c.addPath(path) }
        c.fillPath(using: .evenOdd)
    }
}
