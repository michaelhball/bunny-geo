import UIKit

/// The games tab: the list of map games, and the game the player opened from it. The countries
/// game and the US states game run here: the player selects a place on the map and types its name.
/// The deserts and mountain ranges games run in PlaceRound.
final class GamesViewController: UIViewController, UITextFieldDelegate {
    private let service: StudyService
    private let pane = MapPane()
    var map: AtlasMapView { pane.map }
    private let scroll = UIScrollView()
    let panel = Theme.stack(spacing: 10)
    /// The open game's ID from the games list, or empty while the list shows.
    private(set) var game = ""
    private lazy var deserts = PlaceRound(host: self, kind: .deserts)
    private lazy var ranges = PlaceRound(host: self, kind: .ranges)
    private let layout = Theme.stack(spacing: 0)
    private var region = "americas"
    private var regions: [JSON] = []
    private var roster: [String: JSON] = [:]
    private var progress: JSON = [:]
    private var remaining: [JSON]?
    private var solved: Set<String> = []
    // A finished round (complete, or with its answers shown) lets the player look up every name.
    private var names: [String: String] = [:]
    private var selected = ""
    private var draft = ""
    private var message = ""

    init(service: StudyService = .shared) {
        self.service = service
        super.init(nibName: nil, bundle: nil)
        title = "games"
        tabBarItem = UITabBarItem(title: "games", image: UIImage(systemName: "globe.americas"), tag: 2)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Theme.paper
        panel.translatesAutoresizingMaskIntoConstraints = false
        panel.isLayoutMarginsRelativeArrangement = true
        panel.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 12, leading: 16, bottom: 16, trailing: 16)
        scroll.addSubview(panel)
        scroll.keyboardDismissMode = .interactive
        [pane, scroll].forEach(layout.addArrangedSubview)
        layout.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(layout)
        NSLayoutConstraint.activate([
            layout.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            layout.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            layout.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            layout.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
            pane.heightAnchor.constraint(equalTo: layout.heightAnchor, multiplier: 0.5),
            panel.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
            panel.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
            panel.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor),
            panel.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor),
        ])
        map.onTap = { [weak self] lon, lat in
            guard let self else { return }
            let point = CGPoint(x: lon, y: -lat)
            switch self.game {
            case "": break
            case "deserts": self.deserts.tap(self.map.pickAll(at: point))
            case "ranges": self.ranges.tap(self.map.pickAll(at: point))
            default: self.choose(self.map.pickCountry(at: point, includeNamed: self.finished), center: false)
            }
        }
        AtlasStore.shared.load { [weak self] shapes in self?.map.setAtlas(shapes) }
        showList()
        NotificationCenter.default.addObserver(forName: .studyCollectionChanged, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.play(self?.game ?? "") }
        }
    }

    private var states: Bool { game == "states" }
    private var route: String { states ? "state-game" : "continent-game/" + region }
    private var finished: Bool { progress.bool("complete") || remaining != nil }

    func call(_ route: String, method: String = "GET", body: JSON = [:], then: @escaping (JSON) -> Void) {
        Task { @MainActor in
            do { then(try await service.object(route, method: method, body: body)) } catch { showError(error) }
        }
    }

    /// Shows the list of games.
    private func showList() {
        game = ""
        map.setCountries([])
        map.gameProgress(solved: [], selected: "")
        panel.arrangedSubviews.forEach { $0.removeFromSuperview() }
        for entry in Labels.shared.games {
            let button = Theme.button(entry.name + "  ›") { [weak self] in self?.play(entry.id) }
            button.accessibilityLabel = entry.name
            button.contentHorizontalAlignment = .leading
            panel.addArrangedSubview(button)
        }
    }

    private func play(_ id: String) {
        game = id
        switch id {
        case "continents", "states": loadRegion()
        case "deserts": deserts.load()
        case "ranges": ranges.load()
        default: showList()
        }
    }

    /// A button that returns to the list of games.
    func backButton() -> UIView {
        let back = Theme.button("‹  All games") { [weak self] in self?.showList() }
        return Theme.stack([back, UIView()], axis: .horizontal)
    }

    /// Frames the map on a box of west, south, east and north, in degrees.
    func fitMap(_ bounds: [Double]) {
        view.layoutIfNeeded()
        map.fitRegion(bounds)
    }

    private func loadRegion() {
        let opened = game
        call(states ? "state-game" : "continent-game?region=" + region) { [weak self] response in
            guard let self, self.game == opened else { return }
            // The countries game sends its regions and the game of one region; the US states game sends its game alone.
            let data = self.states ? response : response.object("game") ?? [:]
            let places = data.objects(self.states ? "states" : "countries")
            let chosen = response.object("region") ?? [:]
            if !self.states {
                self.regions = response.objects("regions")
                self.region = chosen.text("id")
            }
            self.map.setCountries(places.map { GameCountry(id: $0.text("id"), geometry: $0.object("geometry") ?? [:]) })
            self.roster = Dictionary(places.map { ($0.text("id"), $0) }, uniquingKeysWith: { a, _ in a })
            self.selected = ""
            self.draft = ""
            self.message = ""
            self.remaining = nil
            // The engine sends the game's frame: west, south, east and north, in degrees.
            if let bounds = (self.states ? response["bounds"] : chosen["bounds"]) as? [NSNumber] {
                self.fitMap(bounds.map(\.doubleValue))
            }
            self.update(data)
        }
    }

    private func update(_ data: JSON) {
        progress = data
        solved = Set(data.objects("solved").map { $0.text("id") })
        render()
    }

    private func choose(_ id: String?, center: Bool) {
        guard let id else { return }
        if finished {
            guard let name = names[id], let point = roster[id]?.point("center") else { return }
            selected = id
            map.gameProgress(solved: solved, selected: id)
            if center { map.centerOn(point) }
            map.showLabel(name, longitude: point[0], latitude: point[1])
            render()
            return
        }
        if solved.contains(id) { return }
        selected = id
        draft = ""
        message = ""
        if center, let point = roster[id]?.point("center") { map.centerOn(point) }
        render()
    }

    private func render() {
        panel.arrangedSubviews.forEach { $0.removeFromSuperview() }
        let complete = progress.bool("complete")
        let named = progress.objects("solved")
        names = [:]
        if finished {
            for place in named + (remaining ?? []) { names[place.text("id")] = place.text("name") }
            if names[selected] == nil { selected = "" }
        } else {
            map.clearLabel()
        }
        map.gameProgress(solved: solved, selected: selected)
        let labels = Labels.shared
        let state = labels.kind("usState"), stateNames = labels.kind("usState", many: true)
        panel.addArrangedSubview(backButton())
        panel.addArrangedSubview(Theme.label(labels.game(game), size: 22, bold: true))
        var controls: [UIView] = []
        if !states {
            let title = regions.first { $0.text("id") == region }?.text("name") ?? region
            let regionButton = Theme.button(title + "  ▾") {}
            regionButton.accessibilityLabel = "Region, " + title
            regionButton.menu = UIMenu(title: "Region", children: regions.map { r in
                UIAction(title: r.text("name")) { [weak self] _ in self?.region = r.text("id"); self?.loadRegion() }
            })
            regionButton.showsMenuAsPrimaryAction = true
            controls.append(regionButton)
        }
        controls.append(Theme.button("Restart") { [weak self] in self?.confirmRestart() })
        panel.addArrangedSubview(Theme.stack(controls + [UIView()], axis: .horizontal, spacing: 8))
        panel.addArrangedSubview(Theme.label("\(solved.count) of \(progress.int("total")) named", bold: true))
        panel.addArrangedSubview(legend(complete: complete))
        if complete {
            panel.addArrangedSubview(Theme.label(states ? "All contiguous \(stateNames) named" : "Region complete", size: 20, bold: true))
        } else if !finished {
            if selected.isEmpty {
                panel.addArrangedSubview(Theme.label(states ? "Tap a \(state) on the map." : "Tap teal land or an island circle."))
            } else {
                panel.addArrangedSubview(Theme.label(states ? labels.statePrompt : labels.namePrompt, size: 18, bold: true))
                let answer = UITextField()
                answer.borderStyle = .roundedRect
                answer.placeholder = states ? labels.statePlaceholder : labels.namePlaceholder
                answer.text = draft
                answer.autocorrectionType = .no
                answer.returnKeyType = .done
                answer.delegate = self
                answer.accessibilityIdentifier = "country name"
                answer.addAction(UIAction { [weak self, weak answer] _ in self?.draft = answer?.text ?? "" }, for: .editingChanged)
                answer.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
                panel.addArrangedSubview(answer)
                panel.addArrangedSubview(Theme.button("Check answer", primary: true) { [weak self] in self?.submit() })
                if !message.isEmpty { panel.addArrangedSubview(Theme.label(message, color: Theme.red)) }
            }
        } else {
            panel.addArrangedSubview(Theme.label(states ? "Tap a \(state) or a name to see where it is." : "Tap a country or a name to see where it is."))
        }
        var actions: [UIView] = []
        if !finished {
            actions.append(Theme.button("Find a gap") { [weak self] in
                guard let self else { return }
                var gaps = Set(self.roster.keys).subtracting(self.solved)
                if gaps.count > 1 { gaps.remove(self.selected) }
                self.choose(gaps.randomElement(), center: true)
            })
        }
        if !complete {
            actions.append(Theme.button(remaining == nil ? "Reveal remaining" : "Hide answers") { [weak self] in
                guard let self else { return }
                if self.remaining != nil {
                    self.remaining = nil
                    self.selected = ""
                    self.render()
                    return
                }
                self.call(self.route + "/remaining") { r in
                    self.selected = ""
                    self.draft = ""
                    self.remaining = r.objects("remaining")
                    self.update(r)
                }
            })
        }
        if !actions.isEmpty {
            let row = Theme.stack(actions, axis: .horizontal, spacing: 8)
            row.distribution = .fillEqually
            panel.addArrangedSubview(row)
        }
        if let remaining, !remaining.isEmpty { placeList("Remaining places", remaining, selectable: true) }
        if !named.isEmpty { placeList("Named places", named, selectable: finished) }
    }

    private func legend(complete: Bool) -> UILabel {
        let key = NSMutableAttributedString()
        func swatch(_ color: UIColor, _ name: String) {
            if key.length > 0 { key.append(NSAttributedString(string: "     ")) }
            key.append(NSAttributedString(string: "●  ", attributes: [.foregroundColor: color]))
            key.append(NSAttributedString(string: name, attributes: [.foregroundColor: Theme.ink]))
        }
        if !complete { swatch(AtlasMapView.gameEdge, finished ? "Not named" : "To name") }
        swatch(AtlasMapView.pickedEdge, "Selected")
        if !solved.isEmpty { swatch(AtlasMapView.namedEdge, "Named") }
        let label = Theme.label("", size: 13)
        label.attributedText = key
        return label
    }

    private func placeList(_ title: String, _ places: [JSON], selectable: Bool) {
        let heading = NSMutableAttributedString(string: title + "  ", attributes: [.foregroundColor: Theme.ink])
        heading.append(NSAttributedString(string: "\(places.count)", attributes: [.foregroundColor: Theme.muted]))
        let label = Theme.label("", size: 17, bold: true)
        label.attributedText = heading
        panel.addArrangedSubview(label)
        for place in places {
            let id = place.text("id")
            if selectable {
                var config = UIButton.Configuration.plain()
                config.title = place.text("name")
                config.baseForegroundColor = Theme.ink
                config.background.backgroundColor = id == selected ? UIColor(hex: 0xf7eddb) : .clear
                let row = UIButton(configuration: config, primaryAction: UIAction { [weak self] _ in self?.choose(id, center: true) })
                row.contentHorizontalAlignment = .leading
                panel.addArrangedSubview(row)
            } else {
                panel.addArrangedSubview(Theme.label(place.text("name")))
            }
        }
    }

    private func confirmRestart() {
        let question = states ? "Clear your named \(Labels.shared.kind("usState", many: true))?" : "Restart this region and clear its named places?"
        let alert = UIAlertController(title: nil, message: question, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        alert.addAction(UIAlertAction(title: "Restart", style: .destructive) { [weak self] _ in
            guard let self else { return }
            self.call(self.route + "/restart", method: "POST", body: ["round": self.progress.text("round")]) { r in
                self.remaining = nil
                self.selected = ""
                self.draft = ""
                self.update(r)
            }
        })
        present(alert, animated: true)
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        submit()
        return true
    }

    private func submit() {
        let text = draft.trimmingCharacters(in: .whitespaces)
        guard !text.isEmpty else { return }
        view.endEditing(true)
        call(route + "/answer", method: "POST", body: ["round": progress.text("round"), states ? "stateId" : "countryId": selected, "text": text]) { [weak self] r in
            guard let self else { return }
            let correct = r.bool("correct")
            if correct {
                self.selected = ""
                self.draft = ""
                self.message = ""
            } else {
                self.message = r.bool("spellingHint") ? "Check the spelling." : "Try another name."
            }
            self.update(r)
        }
    }
}
