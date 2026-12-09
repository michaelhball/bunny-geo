import UIKit

/// The browse tab: every place in the collection, searchable and filtered by type, shown on the map.
/// A tap on the map names the country or territory under it.
final class BrowseViewController: UIViewController, UITableViewDataSource, UITableViewDelegate, UISearchBarDelegate {
    private let service: StudyService
    private let pane = MapPane()
    private var map: AtlasMapView { pane.map }
    private let search = UISearchBar()
    private let typeButton = Theme.button("All types") {}
    private let details = Theme.button("Details and cards") {}
    private let terrain = Theme.button("Terrain") {}
    private let surface = Theme.button("3D terrain") {}
    private let table = UITableView(frame: .zero, style: .plain)
    private let layout = Theme.stack(spacing: 0)
    private var places: [JSON] = []
    private var shown: [JSON] = []
    private var kind = ""
    private var selected: JSON?

    init(service: StudyService = .shared) {
        self.service = service
        super.init(nibName: nil, bundle: nil)
        title = "browse"
        tabBarItem = UITabBarItem(title: "browse", image: UIImage(systemName: "map"), tag: 1)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Theme.paper
        search.placeholder = "Search places"
        search.searchBarStyle = .minimal
        search.delegate = self
        search.accessibilityIdentifier = "Search places"
        typeButton.showsMenuAsPrimaryAction = true
        details.isHidden = true
        details.addAction(UIAction { [weak self] _ in self?.openDetails() }, for: .primaryActionTriggered)
        terrain.addAction(UIAction { [weak self] _ in self?.toggleTerrain() }, for: .primaryActionTriggered)
        surface.isHidden = true
        surface.addAction(UIAction { [weak self] _ in self?.showSurface() }, for: .primaryActionTriggered)
        let filters = Theme.stack([typeButton, terrain, surface, details], axis: .horizontal, spacing: 8)
        filters.distribution = .fillEqually
        filters.isLayoutMarginsRelativeArrangement = true
        filters.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 0, leading: 16, bottom: 8, trailing: 16)
        table.dataSource = self
        table.delegate = self
        table.keyboardDismissMode = .onDrag
        table.accessibilityIdentifier = "places"
        [pane, search, filters, table].forEach(layout.addArrangedSubview)
        layout.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(layout)
        NSLayoutConstraint.activate([
            layout.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            layout.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            layout.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            layout.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
            pane.heightAnchor.constraint(equalTo: layout.heightAnchor, multiplier: 0.45),
        ])
        map.onTap = { [weak self] lon, lat in self?.map.pointAt(longitude: lon, latitude: lat) }
        AtlasStore.shared.load { [weak self] shapes in self?.map.setAtlas(shapes) }
        map.frame(point: nil, bounds: nil)
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        Task { @MainActor in
            do {
                places = try await service.object("browse").objects("places")
                filter()
            } catch { showError(error) }
        }
    }

    private func filter() {
        let needle = (search.text ?? "").trimmingCharacters(in: .whitespaces).folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
        shown = places.filter { place in
            (kind.isEmpty || place.text("kind") == kind) && (needle.isEmpty ||
                place.text("name").folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil).contains(needle))
        }
        table.reloadData()
        // The types the places have, in the shared order, then any the table does not name.
        let labels = Labels.shared
        var types = Set(places.map { $0.text("kind") })
        var kinds = labels.kinds.map(\.id).filter { types.remove($0) != nil }
        kinds += types.sorted()
        typeButton.configuration?.title = kind.isEmpty ? "All types" : labels.kind(kind, many: true)
        typeButton.menu = UIMenu(title: "Place type", children: [UIAction(title: "All types") { [weak self] _ in self?.choose(kind: "") }]
            + kinds.map { id in UIAction(title: labels.kind(id, many: true)) { [weak self] _ in self?.choose(kind: id) } })
    }

    private func choose(kind id: String) {
        kind = id
        selected = nil
        details.isHidden = true
        map.highlight(nil, center: nil, color: Theme.green)
        filter()
    }

    private func toggleTerrain() {
        map.relief.toggle()
        terrain.configuration?.title = map.relief ? "Hide terrain" : "Terrain"
        surface.isHidden = !map.relief
    }

    private func showSurface() {
        let view = map.viewport
        guard view.degrees <= 150 else {
            showError(StudyError("Select a place or zoom in to see regional terrain."), title: "3D terrain")
            return
        }
        Task { @MainActor in
            do {
                let geometry = try await Task.detached(priority: .userInitiated) {
                    try Terrain3DViewController.mesh(longitude: view.longitude, latitude: view.latitude, degrees: view.degrees)
                }.value
                navigationController?.pushViewController(Terrain3DViewController(geometry: geometry), animated: true)
            } catch { showError(error) }
        }
    }

    func searchBar(_ searchBar: UISearchBar, textDidChange searchText: String) { filter() }
    func searchBarSearchButtonClicked(_ searchBar: UISearchBar) { searchBar.resignFirstResponder() }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { shown.count }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let place = shown[indexPath.row]
        let cell = UITableViewCell(style: .subtitle, reuseIdentifier: nil)
        cell.textLabel?.text = place.text("name")
        cell.detailTextLabel?.text = "\(Labels.shared.kind(place.text("kind"))) · \(place.text("region"))"
        cell.detailTextLabel?.textColor = Theme.muted
        return cell
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        let id = shown[indexPath.row].text("id")
        search.resignFirstResponder()
        map.clearLabel()
        Task { @MainActor in
            do {
                // Place ids are letters, digits, underscores and hyphens, which a path carries as they are.
                let place = try await service.object("places/" + id)
                selected = place
                details.isHidden = false
                map.highlight(place.object("geometry"), center: place.point("center"), color: Theme.green)
                map.fitPlace(point: place.point("center"))
            } catch { showError(error) }
        }
    }

    private func openDetails() {
        guard let place = selected else { return }
        navigationController?.pushViewController(PlaceViewController(place: place, service: service), animated: true)
    }
}

/// A place's description, the names it accepts, and its cards, each of which can be paused.
final class PlaceViewController: UIViewController {
    private let place: JSON
    private let service: StudyService
    private let panel = Theme.stack(spacing: 10)

    init(place: JSON, service: StudyService) {
        self.place = place
        self.service = service
        super.init(nibName: nil, bundle: nil)
        title = place.text("name")
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Theme.paper
        let scroll = UIScrollView()
        scroll.translatesAutoresizingMaskIntoConstraints = false
        panel.translatesAutoresizingMaskIntoConstraints = false
        panel.isLayoutMarginsRelativeArrangement = true
        panel.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 16, leading: 16, bottom: 24, trailing: 16)
        view.addSubview(scroll)
        scroll.addSubview(panel)
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: view.topAnchor), scroll.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor), scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            panel.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
            panel.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
            panel.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor),
            panel.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor),
        ])
        load()
    }

    private var id: String { place.text("id").addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "" }

    private func load() {
        Task { @MainActor in
            do { render(try await service.list("cards?placeId=" + id)) } catch { showError(error) }
        }
    }

    private func render(_ cards: [JSON]) {
        panel.arrangedSubviews.forEach { $0.removeFromSuperview() }
        let labels = Labels.shared
        panel.addArrangedSubview(Theme.label("\(place.text("region")) · \(labels.kind(place.text("kind")))", size: 15, color: Theme.muted))
        // The description is short HTML; the screen shows its text.
        let info = place.text("info").replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
        if !info.isEmpty { panel.addArrangedSubview(Theme.label(info)) }
        if let aliases = place["aliases"] as? [String], !aliases.isEmpty {
            panel.addArrangedSubview(Theme.label("Also accepts " + aliases.joined(separator: ", "), size: 15))
        }
        let states = ["New", "Learning", "Review", "Relearning"]
        for card in cards {
            let paused = card.bool("suspended")
            let state = states[max(0, min(3, card.int("state")))]
            panel.addArrangedSubview(Theme.label("\(labels.mode(card.text("mode"))) · \(paused ? "Paused" : state)", bold: true))
            if let due = card["dueDay"] as? String { panel.addArrangedSubview(Theme.label(due, size: 14, color: Theme.muted)) }
            let cardId = card.text("id").addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
            panel.addArrangedSubview(Theme.button(paused ? "Resume card" : "Pause card") { [weak self] in
                guard let self else { return }
                Task { @MainActor in
                    do {
                        _ = try await self.service.request("cards/" + cardId, method: "PATCH", body: ["suspended": !paused])
                        self.load()
                    } catch { self.showError(error) }
                }
            })
        }
        panel.addArrangedSubview(Theme.label(place.text("source"), size: 14, color: Theme.muted))
    }
}
