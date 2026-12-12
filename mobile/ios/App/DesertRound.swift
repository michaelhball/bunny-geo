import UIKit

/// The deserts game: the player picks a desert's name from the list and taps its desert on the map.
/// A tap on another desert names that desert, and the picked name stays picked for another try.
/// Deserts overlap, so the answer lists every desert under the tap. The games screen owns the map
/// and the panel the round draws into.
@MainActor final class DesertRound {
    private weak var host: GamesViewController?
    private var deserts: [String: JSON] = [:]
    private var progress: JSON = [:]
    private var placed: Set<String> = []
    private var picked = "", wrong = "", message = ""
    private var revealed = false

    init(host: GamesViewController) { self.host = host }

    private var complete: Bool { progress.bool("complete") }

    func load() {
        host?.call("desert-game") { [weak self] response in
            guard let self, let host = self.host, host.game == "deserts" else { return }
            let list = response.objects("deserts")
            self.deserts = Dictionary(list.map { ($0.text("id"), $0) }, uniquingKeysWith: { a, _ in a })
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

    /// Answers a tap on the map with the deserts under it.
    func tap(_ ids: [String]) {
        guard let host, !ids.isEmpty else { return }
        if picked.isEmpty || revealed || complete {
            let known = ids.first { revealed || placed.contains($0) }
            wrong = ""
            message = known != nil || revealed || complete ? "" : "Pick a name from the list first."
            render(naming: known)
            return
        }
        let desert = picked
        host.call("desert-game/answer", method: "POST", body: ["round": progress.text("round"), "desertId": desert, "placeIds": ids]) { [weak self] r in
            guard let self else { return }
            let correct = r.bool("correct")
            let tapped = ids.first { !self.placed.contains($0) } ?? ids[0]
            if correct { self.picked = "" }
            self.wrong = correct ? "" : tapped
            self.message = correct ? "\(self.name(desert)) placed." : "You tapped \(self.name(tapped)). Try another desert."
            self.update(r, naming: correct ? desert : tapped)
        }
    }

    private func update(_ data: JSON, naming id: String? = nil) {
        progress = data
        placed = Set(data["placed"] as? [String] ?? [])
        if complete { picked = "" }
        render(naming: id)
    }

    private func name(_ id: String) -> String { deserts[id]?.text("name") ?? id }

    /// Picks a name to place, or in a finished or revealed round names its desert on the map.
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

    /// Names a desert on the map without picking it.
    private func show(_ id: String) {
        wrong = ""
        render(naming: id)
    }

    private func restart() {
        host?.call("desert-game/restart", method: "POST", body: ["round": progress.text("round")]) { [weak self] r in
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
        let alert = UIAlertController(title: nil, message: "Clear your placed deserts?", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        alert.addAction(UIAlertAction(title: "Restart", style: .destructive) { [weak self] _ in self?.restart() })
        host?.present(alert, animated: true)
    }

    /// Draws the round, and names one desert on the map when given one.
    private func render(naming id: String? = nil) {
        guard let host else { return }
        let map = host.map, panel = host.panel
        map.gameProgress(solved: placed, selected: wrong)
        if let id, let point = deserts[id]?.point("center") {
            map.showLabel(name(id), longitude: point[0], latitude: point[1])
        } else {
            map.clearLabel()
        }
        panel.arrangedSubviews.forEach { $0.removeFromSuperview() }
        panel.addArrangedSubview(host.backButton())
        panel.addArrangedSubview(Theme.label(Labels.shared.game("deserts"), size: 22, bold: true))
        let restart = Theme.button("Restart") { [weak self] in self?.confirmRestart() }
        panel.addArrangedSubview(Theme.stack([restart, UIView()], axis: .horizontal, spacing: 8))
        panel.addArrangedSubview(Theme.label("\(placed.count) of \(progress.int("total")) placed", bold: true))
        panel.addArrangedSubview(legend())
        if complete {
            panel.addArrangedSubview(Theme.label("All deserts placed", size: 20, bold: true))
        } else if !revealed {
            let prompt = Theme.label("Pick a name, then tap its desert on the map.", size: 18)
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
        let remaining = deserts.values.filter { !placed.contains($0.text("id")) }.sorted(by: byName)
        let done = deserts.values.filter { placed.contains($0.text("id")) }.sorted(by: byName)
        if !complete { nameList(revealed ? "Remaining deserts" : "Names to place", remaining) { [weak self] in self?.pick($0) } }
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

    private func nameList(_ title: String, _ places: [JSON], choose: @escaping (String) -> Void) {
        let heading = NSMutableAttributedString(string: title + "  ", attributes: [.foregroundColor: Theme.ink])
        heading.append(NSAttributedString(string: "\(places.count)", attributes: [.foregroundColor: Theme.muted]))
        let label = Theme.label("", size: 17, bold: true)
        label.attributedText = heading
        host?.panel.addArrangedSubview(label)
        for place in places {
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
