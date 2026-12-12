import UIKit

/// The games tab: name every country of a region on the map, in any order.
final class GamesViewController: UIViewController, UITextFieldDelegate {
    private let service: StudyService
    private let pane = MapPane()
    private var map: AtlasMapView { pane.map }
    private let scroll = UIScrollView()
    private let panel = Theme.stack(spacing: 10)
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
            self.choose(self.map.pickCountry(at: CGPoint(x: lon, y: -lat), includeNamed: self.finished), center: false)
        }
        AtlasStore.shared.load { [weak self] shapes in self?.map.setAtlas(shapes) }
        loadRegion()
        NotificationCenter.default.addObserver(forName: .studyCollectionChanged, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.loadRegion() }
        }
    }

    private var route: String { "continent-game/" + region }
    private var finished: Bool { progress.bool("complete") || remaining != nil }

    private func call(_ route: String, method: String = "GET", body: JSON = [:], then: @escaping (JSON) -> Void) {
        Task { @MainActor in
            do { then(try await service.object(route, method: method, body: body)) } catch { showError(error) }
        }
    }

    private func loadRegion() {
        call("continent-game?region=" + region) { [weak self] response in
            guard let self else { return }
            self.regions = response.objects("regions")
            let chosen = response.object("region") ?? [:]
            self.region = chosen.text("id")
            let game = response.object("game") ?? [:]
            let countries = game.objects("countries")
            self.map.setCountries(countries.map { GameCountry(id: $0.text("id"), geometry: $0.object("geometry") ?? [:]) })
            self.roster = Dictionary(countries.map { ($0.text("id"), $0) }, uniquingKeysWith: { a, _ in a })
            self.selected = ""
            self.draft = ""
            self.remaining = nil
            // The engine sends the region's frame: west, south, east and north, in degrees.
            if let bounds = chosen["bounds"] as? [NSNumber] {
                self.view.layoutIfNeeded()
                self.map.fitRegion(bounds.map(\.doubleValue))
            }
            self.update(game)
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
        let title = regions.first { $0.text("id") == region }?.text("name") ?? region
        panel.addArrangedSubview(Theme.label(Labels.shared.game("continents"), size: 22, bold: true))
        let regionButton = Theme.button(title + "  ▾") {}
        regionButton.accessibilityLabel = "Region, " + title
        regionButton.menu = UIMenu(title: "Region", children: regions.map { r in
            UIAction(title: r.text("name")) { [weak self] _ in self?.region = r.text("id"); self?.loadRegion() }
        })
        regionButton.showsMenuAsPrimaryAction = true
        let restart = Theme.button("Restart") { [weak self] in self?.confirmRestart() }
        let controls = Theme.stack([regionButton, restart, UIView()], axis: .horizontal, spacing: 8)
        panel.addArrangedSubview(controls)
        panel.addArrangedSubview(Theme.label("\(solved.count) of \(progress.int("total")) named", bold: true))
        panel.addArrangedSubview(legend(complete: complete))
        if complete {
            panel.addArrangedSubview(Theme.label("Region complete", size: 20, bold: true))
        } else if !finished {
            if selected.isEmpty {
                panel.addArrangedSubview(Theme.label("Tap teal land or an island circle."))
            } else {
                let labels = Labels.shared
                panel.addArrangedSubview(Theme.label(labels.namePrompt, size: 18, bold: true))
                let answer = UITextField()
                answer.borderStyle = .roundedRect
                answer.placeholder = labels.namePlaceholder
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
            panel.addArrangedSubview(Theme.label("Tap a country or a name to see where it is."))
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
        let alert = UIAlertController(title: nil, message: "Restart this region and clear its named places?", preferredStyle: .alert)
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
        call(route + "/answer", method: "POST", body: ["round": progress.text("round"), "countryId": selected, "text": text]) { [weak self] r in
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
