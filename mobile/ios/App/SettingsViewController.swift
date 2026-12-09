import UIKit

/// The settings tab: the study schedule, the places to study, the study decks and reference lists.
final class SettingsViewController: UITableViewController {
    private struct Row {
        let title: String
        var detail = ""
        var toggle: Bool?
        let action: () -> Void
    }
    private let service: StudyService
    private var settings: JSON = [:]
    private var regions: [String] = []
    private var sections: [(title: String, rows: [Row])] = []

    init(service: StudyService = .shared) {
        self.service = service
        super.init(style: .insetGrouped)
        title = "settings"
        tabBarItem = UITabBarItem(title: "settings", image: UIImage(systemName: "gearshape"), tag: 4)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    private var observer: NSObjectProtocol?

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        reload()
        if observer == nil {
            observer = NotificationCenter.default.addObserver(forName: .studyCollectionChanged, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.reload() }
            }
        }
    }

    private func reload() {
        Task { @MainActor in
            do {
                let overview = try await service.object("study/overview")
                regions = overview["regions"] as? [String] ?? []
                show(overview.object("settings") ?? [:])
            } catch { showError(error) }
        }
    }

    private func save(_ key: String, _ value: Any) {
        Task { @MainActor in
            do { show(try await service.object("settings", method: "PATCH", body: [key: value])) } catch { showError(error) }
        }
    }

    private func selections(_ key: String) -> [String] { settings[key] as? [String] ?? [] }

    private func show(_ data: JSON) {
        settings = data
        let labels = Labels.shared
        let retention = Int(((settings.double("retention") ?? 0.9) * 100).rounded())
        var schedule = [number("New cards per day", "newPerDay", max: 500), number("Reviews per day", "reviewsPerDay", max: 5000)]
        schedule.append(Row(title: "Target retention", detail: "\(retention)%") { [weak self] in self?.chooseRetention() })
        let bury = settings.bool("burySiblings")
        schedule.append(Row(title: "Separate reverse cards", toggle: bury) { [weak self] in self?.save("burySiblings", !bury) })
        let kinds = labels.kinds.filter(\.selectable)
        var places = [multi("Parts of the world", "regions", regions, regions),
                      multi("Place types", "kinds", kinds.map(\.id), kinds.map(\.many))]
        places.append(Row(title: "Cities by country", detail: "\(selections("cityCountries").count)") { [weak self] in self?.chooseCities() })
        // The first deck, the map deck, is always offered. Other decks are switched on and off whole.
        let modes = Set(selections("modes"))
        let enabled = labels.decks.indices.filter { !modes.isDisjoint(with: labels.decks[$0].modes) }
        let directions = labels.decks.indices.filter { enabled.contains($0) || $0 == 0 }.flatMap { labels.decks[$0].modes }
        var decks = [Row(title: "Other study decks") { [weak self] in self?.chooseDecks(enabled: enabled) },
                     multi("Question directions", "modes", directions, directions.map(labels.mode))]
        if enabled.count > 1 {
            let active = labels.decks.first { $0.id == settings.text("activeDeck") }?.name ?? settings.text("activeDeck")
            decks.append(Row(title: "Active study deck", detail: active) { [weak self] in
                self?.pick("Study deck", enabled.map { labels.decks[$0].name }) { i in self?.save("activeDeck", labels.decks[enabled[i]].id) }
            })
        }
        let reference = [
            Row(title: "Words and definitions") { [weak self] in self?.showReference(lakes: false) },
            Row(title: "Review lake sizes") { [weak self] in self?.showReference(lakes: true) },
            number("Large lake cutoff (km²)", "lakeCutoffKm2", max: Int(Int32.max)),
            number("Minimum lake size (km²)", "lakeMinimumKm2", max: Int(Int32.max)),
        ]
        sections = [("Study schedule", schedule), ("Places", places), ("Study decks", decks), ("Reference", reference), ("Cloud", cloud())]
        tableView.reloadData()
    }

    private func number(_ title: String, _ key: String, max: Int) -> Row {
        let value = settings.int(key)
        return Row(title: title, detail: "\(value)") { [weak self] in
            let alert = UIAlertController(title: title, message: "Enter a number from 0 to \(max).", preferredStyle: .alert)
            alert.addTextField { field in
                field.keyboardType = .numberPad
                field.text = "\(value)"
            }
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
            alert.addAction(UIAlertAction(title: "Save", style: .default) { _ in
                guard let n = Int(alert.textFields?.first?.text ?? ""), n >= 0, n <= max else { return }
                self?.save(key, n)
            })
            self?.present(alert, animated: true)
        }
    }

    private func multi(_ title: String, _ key: String, _ keys: [String], _ names: [String]) -> Row {
        Row(title: title, detail: "\(selections(key).count)") { [weak self] in self?.choose(title, key, keys, names) }
    }

    private func choose(_ title: String, _ key: String, _ keys: [String], _ names: [String]) {
        let chooser = ChoiceViewController(title: title, keys: keys, names: names, selected: Set(selections(key))) { [weak self] chosen in
            guard !(key == "modes" && chosen.isEmpty) else { return }
            self?.save(key, keys.filter(chosen.contains))
        }
        navigationController?.pushViewController(chooser, animated: true)
    }

    private func chooseDecks(enabled: [Int]) {
        let decks = Labels.shared.decks
        let others = Array(decks.dropFirst())
        let chooser = ChoiceViewController(title: "Other study decks", keys: others.map(\.id), names: others.map(\.name),
                                           selected: Set(enabled.filter { $0 > 0 }.map { decks[$0].id })) { [weak self] chosen in
            guard let self else { return }
            var next = Set(self.selections("modes"))
            for deck in others {
                if !chosen.contains(deck.id) { next.subtract(deck.modes) } else if next.isDisjoint(with: deck.modes) { next.formUnion(deck.modes) }
            }
            if next.isEmpty { next.formUnion(decks.first?.defaults ?? []) }
            let order = decks.flatMap(\.modes)
            self.save("modes", order.filter(next.contains))
        }
        navigationController?.pushViewController(chooser, animated: true)
    }

    private func chooseRetention() {
        let rates = [80, 85, 90, 95, 97]
        pick("Target retention", rates.map { "\($0)%" }) { [weak self] i in self?.save("retention", Double(rates[i]) / 100) }
    }

    private func chooseCities() {
        let file = Bundle.main.bundleURL.appendingPathComponent("cityCountries.json")
        guard let data = try? Data(contentsOf: file), let codes = try? JSONSerialization.jsonObject(with: data) as? [String] else { return }
        let english = Locale(identifier: "en")
        let countries = codes.map { (code: $0, name: english.localizedString(forRegionCode: $0) ?? $0) }.sorted { $0.name < $1.name }
        choose("Cities by country", "cityCountries", countries.map(\.code), countries.map(\.name))
    }

    private func pick(_ title: String, _ options: [String], _ chosen: @escaping (Int) -> Void) {
        let sheet = UIAlertController(title: title, message: nil, preferredStyle: .actionSheet)
        for (i, option) in options.enumerated() { sheet.addAction(UIAlertAction(title: option, style: .default) { _ in chosen(i) }) }
        sheet.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        sheet.popoverPresentationController?.sourceView = view
        sheet.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 0, height: 0)
        present(sheet, animated: true)
    }

    private func showReference(lakes: Bool) {
        Task { @MainActor in
            do {
                let reply = try await service.object(lakes ? "lake-review" : "vocabulary")
                var rows = reply.objects(lakes ? "lakes" : "items")
                if lakes { rows.sort { ($0.double("area") ?? 0) > ($1.double("area") ?? 0) } }
                let lines = rows.map { lakes ? "\($0.text("name")) · \(Int(($0.double("area") ?? 0).rounded())) km²"
                    : "\($0.text("term"))\n\($0.text("definition"))" }
                navigationController?.pushViewController(ReferenceViewController(title: lakes ? "Lake areas" : "Words and definitions",
                                                                                 lines: lines), animated: true)
            } catch { showError(error) }
        }
    }

    private static let privacy = "https://github.com/michaelhball/bunny-geo/blob/main/PRIVACY.md"

    private func cloud() -> [Row] {
        let cloud = Cloud.shared
        var rows: [Row]
        if cloud.signedIn {
            rows = [Row(title: "Signed in", detail: cloud.email) {},
                    Row(title: "Sync now") { [weak self] in self?.syncNow() },
                    Row(title: "Sign out") { [weak self] in self?.confirmSignOut() }]
        } else {
            rows = [Row(title: "Link an invited account") { [weak self] in
                self?.navigationController?.pushViewController(SignInViewController(), animated: true)
            }]
        }
        rows.append(Row(title: "Privacy policy") { UIApplication.shared.open(URL(string: Self.privacy)!) })
        rows.append(Row(title: "Request account deletion") {
            UIApplication.shared.open(URL(string: Self.privacy + "#delete-your-account-and-synced-data")!)
        })
        return rows
    }

    private func syncNow() {
        Task { @MainActor in
            do {
                let overlaps = try await Cloud.shared.sync(pull: true)
                let alert = UIAlertController(title: nil, message: overlaps == 0 ? "Synced."
                    : "Synced. Another device had already rated \(overlaps) of these cards; the account keeps that schedule.",
                    preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: "OK", style: .default))
                present(alert, animated: true)
            } catch { showError(error, title: "Could not sync") }
        }
    }

    private func confirmSignOut() {
        let alert = UIAlertController(title: nil, message: "Sign out? This phone keeps the account's reviews until you sign in again.",
                                      preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        alert.addAction(UIAlertAction(title: "Sign out", style: .destructive) { _ in Cloud.shared.signOut() })
        present(alert, animated: true)
    }

    override func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? {
        guard sections[section].title == "Cloud", !Cloud.shared.signedIn else { return nil }
        return "Your study history is saved on this device. Link an invited account to add these reviews to your cloud history."
    }

    override func numberOfSections(in tableView: UITableView) -> Int { sections.count }
    override func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? { sections[section].title }
    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { sections[section].rows.count }

    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let row = sections[indexPath.section].rows[indexPath.row]
        let cell = UITableViewCell(style: .value1, reuseIdentifier: nil)
        cell.textLabel?.text = row.title
        cell.textLabel?.numberOfLines = 0
        cell.detailTextLabel?.text = row.detail
        if let on = row.toggle {
            let toggle = UISwitch()
            toggle.isOn = on
            toggle.addAction(UIAction { _ in row.action() }, for: .valueChanged)
            toggle.accessibilityLabel = row.title
            cell.accessoryView = toggle
            cell.selectionStyle = .none
        } else {
            cell.accessoryType = .disclosureIndicator
        }
        return cell
    }

    override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        let row = sections[indexPath.section].rows[indexPath.row]
        if row.toggle == nil { row.action() }
    }
}

/// A list of options with checkmarks, saved with the Save button.
final class ChoiceViewController: UITableViewController {
    private let keys: [String], names: [String]
    private var selected: Set<String>
    private let saved: (Set<String>) -> Void

    init(title: String, keys: [String], names: [String], selected: Set<String>, saved: @escaping (Set<String>) -> Void) {
        self.keys = keys
        self.names = names
        self.selected = selected
        self.saved = saved
        super.init(style: .insetGrouped)
        self.title = title
        navigationItem.rightBarButtonItem = UIBarButtonItem(title: "Save", primaryAction: UIAction { [weak self] _ in
            guard let self else { return }
            self.saved(self.selected)
            self.navigationController?.popViewController(animated: true)
        })
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { keys.count }

    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = UITableViewCell(style: .default, reuseIdentifier: nil)
        cell.textLabel?.text = names[indexPath.row]
        cell.accessoryType = selected.contains(keys[indexPath.row]) ? .checkmark : .none
        return cell
    }

    override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        let key = keys[indexPath.row]
        if selected.contains(key) { selected.remove(key) } else { selected.insert(key) }
        tableView.reloadRows(at: [indexPath], with: .none)
    }
}

/// A read-only list, such as the words and definitions.
final class ReferenceViewController: UITableViewController {
    private let lines: [String]

    init(title: String, lines: [String]) {
        self.lines = lines
        super.init(style: .plain)
        self.title = title
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { lines.count }

    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = UITableViewCell(style: .default, reuseIdentifier: nil)
        cell.textLabel?.text = lines[indexPath.row]
        cell.textLabel?.numberOfLines = 0
        cell.selectionStyle = .none
        return cell
    }
}
