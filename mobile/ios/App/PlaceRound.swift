import UIKit

/// The deserts and mountain ranges games: the player picks a place's name from the list and taps
/// its place on the map. A tap on another place names that place, and the picked name stays picked
/// for another try. Places overlap, so the answer lists every place under the tap. The games screen
/// owns the map and the panel the round draws into.
@MainActor final class PlaceRound {
    /// A game's ID in the games list, its route, the reply field that lists its places, the answer
    /// field that names the picked place, and the words for one and for several of its places.
    struct Kind {
        let id, route, list, pick, one, many: String
        static let deserts = Kind(id: "deserts", route: "desert-game", list: "deserts", pick: "desertId", one: "desert", many: "deserts")
        static let ranges = Kind(id: "ranges", route: "range-game", list: "ranges", pick: "rangeId", one: "range", many: "ranges")
    }
    private weak var host: GamesViewController?
    private let kind: Kind
    private var places: [String: JSON] = [:]
    private var progress: JSON = [:]
    private var placed: Set<String> = []
    private var picked = "", wrong = "", message = ""
    private var revealed = false

    init(host: GamesViewController, kind: Kind) {
        self.host = host
        self.kind = kind
    }

    private var complete: Bool { progress.bool("complete") }

    func load() {
        host?.call(kind.route) { [weak self] response in
            guard let self, let host = self.host, host.game == self.kind.id else { return }
            let list = response.objects(self.kind.list)
            self.places = Dictionary(list.map { ($0.text("id"), $0) }, uniquingKeysWith: { a, _ in a })
            host.map.setCountries(list.map { GameCountry(id: $0.text("id"), geometry: $0.object("geometry") ?? [:]) })
            self.picked = ""
            self.wrong = ""
            self.message = ""
            self.revealed = false
            // The engine sends the game's frame: west, south, east and north, in degrees.
            if let bounds = response["bounds"] as? [NSNumber] { host.fitMap(bounds.map(\.doubleValue)) }
            self.update(response)
        }
    }

    /// Answers a tap on the map with the places under it.
    func tap(_ ids: [String]) {
        guard let host, !ids.isEmpty else { return }
        if picked.isEmpty || revealed || complete {
            let known = ids.first { revealed || placed.contains($0) }
            wrong = ""
            message = known != nil || revealed || complete ? "" : "Pick a name from the list first."
            render(naming: known)
            return
        }
        let place = picked
        host.call(kind.route + "/answer", method: "POST", body: ["round": progress.text("round"), kind.pick: place, "placeIds": ids]) { [weak self] r in
            guard let self else { return }
            let correct = r.bool("correct")
            let tapped = ids.first { !self.placed.contains($0) } ?? ids[0]
            if correct { self.picked = "" }
            self.wrong = correct ? "" : tapped
            self.message = correct ? "\(self.name(place)) placed." : "You tapped \(self.name(tapped)). Try another \(self.kind.one)."
            self.update(r, naming: correct ? place : tapped)
        }
    }

    private func update(_ data: JSON, naming id: String? = nil) {
        progress = data
        placed = Set(data["placed"] as? [String] ?? [])
        if complete { picked = "" }
        render(naming: id)
    }

    private func name(_ id: String) -> String { places[id]?.text("name") ?? id }

    /// Picks a name to place, or in a finished or revealed round names its place on the map.
    private func pick(_ id: String) {
        if revealed || complete {
            show(id)
            return
        }
        picked = picked == id ? "" : id
        wrong = ""
        message = ""
        render()
    }

    /// Names a place on the map without picking it.
    private func show(_ id: String) {
        wrong = ""
        render(naming: id)
    }

    private func restart() {
        host?.call(kind.route + "/restart", method: "POST", body: ["round": progress.text("round")]) { [weak self] r in
            guard let self else { return }
            self.revealed = false
            self.picked = ""
            self.wrong = ""
            self.message = ""
            self.update(r)
        }
    }

    private func confirmRestart() {
        guard !placed.isEmpty else { restart(); return }
        let alert = UIAlertController(title: nil, message: "Clear your placed \(kind.many)?", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        alert.addAction(UIAlertAction(title: "Restart", style: .destructive) { [weak self] _ in self?.restart() })
        host?.present(alert, animated: true)
    }

    /// Draws the round, and names one place on the map when given one.
    private func render(naming id: String? = nil) {
        guard let host else { return }
        let map = host.map, panel = host.panel
        map.gameProgress(solved: placed, selected: wrong)
        if let id, let point = places[id]?.point("center") {
            map.showLabel(name(id), longitude: point[0], latitude: point[1])
        } else {
            map.clearLabel()
        }
        panel.arrangedSubviews.forEach { $0.removeFromSuperview() }
        panel.addArrangedSubview(host.backButton())
        panel.addArrangedSubview(Theme.label(Labels.shared.game(kind.id), size: 22, bold: true))
        let restart = Theme.button("Restart") { [weak self] in self?.confirmRestart() }
        panel.addArrangedSubview(Theme.stack([restart, UIView()], axis: .horizontal, spacing: 8))
        panel.addArrangedSubview(Theme.label("\(placed.count) of \(progress.int("total")) placed", bold: true))
        panel.addArrangedSubview(legend())
        if complete {
            panel.addArrangedSubview(Theme.label("All \(kind.many) placed", size: 20, bold: true))
        } else if !revealed {
            let prompt = Theme.label("Pick a name, then tap its \(kind.one) on the map.", size: 18)
            if !picked.isEmpty {
                let text = NSMutableAttributedString(string: "Tap ")
                text.append(NSAttributedString(string: name(picked), attributes: [.font: UIFont.systemFont(ofSize: 18, weight: .semibold)]))
                text.append(NSAttributedString(string: " on the map."))
                prompt.attributedText = text
            }
            panel.addArrangedSubview(prompt)
        }
        if !message.isEmpty { panel.addArrangedSubview(Theme.label(message, color: wrong.isEmpty ? Theme.ink : Theme.red)) }
        if !complete {
            let reveal = Theme.button(revealed ? "Hide answers" : "Reveal remaining") { [weak self] in
                guard let self else { return }
                self.revealed.toggle()
                self.picked = ""
                self.wrong = ""
                self.message = ""
                self.render()
            }
            panel.addArrangedSubview(reveal)
        }
        let byName = { (a: JSON, b: JSON) in a.text("name").localizedStandardCompare(b.text("name")) == .orderedAscending }
        let remaining = places.values.filter { !placed.contains($0.text("id")) }.sorted(by: byName)
        let done = places.values.filter { placed.contains($0.text("id")) }.sorted(by: byName)
        if !complete { nameList(revealed ? "Remaining \(kind.many)" : "Names to place", remaining) { [weak self] in self?.pick($0) } }
        if !done.isEmpty { nameList("Placed", done) { [weak self] in self?.show($0) } }
    }

    private func legend() -> UILabel {
        let key = NSMutableAttributedString()
        func swatch(_ color: UIColor, _ name: String) {
            if key.length > 0 { key.append(NSAttributedString(string: "     ")) }
            key.append(NSAttributedString(string: "●  ", attributes: [.foregroundColor: color]))
            key.append(NSAttributedString(string: name, attributes: [.foregroundColor: Theme.ink]))
        }
        if placed.count < progress.int("total") { swatch(AtlasMapView.gameEdge, revealed ? "Not placed" : "To place") }
        if !wrong.isEmpty { swatch(AtlasMapView.pickedEdge, "Your tap") }
        if !placed.isEmpty { swatch(AtlasMapView.namedEdge, "Placed") }
        let label = Theme.label("", size: 13)
        label.attributedText = key
        return label
    }

    private func nameList(_ title: String, _ rows: [JSON], choose: @escaping (String) -> Void) {
        let heading = NSMutableAttributedString(string: title + "  ", attributes: [.foregroundColor: Theme.ink])
        heading.append(NSAttributedString(string: "\(rows.count)", attributes: [.foregroundColor: Theme.muted]))
        let label = Theme.label("", size: 17, bold: true)
        label.attributedText = heading
        host?.panel.addArrangedSubview(label)
        for place in rows {
            let id = place.text("id")
            var config = UIButton.Configuration.plain()
            config.title = place.text("name")
            config.baseForegroundColor = Theme.ink
            config.background.backgroundColor = id == picked ? UIColor(hex: 0xf7eddb) : .clear
            let row = UIButton(configuration: config, primaryAction: UIAction { _ in choose(id) })
            row.contentHorizontalAlignment = .leading
            host?.panel.addArrangedSubview(row)
        }
    }
}
