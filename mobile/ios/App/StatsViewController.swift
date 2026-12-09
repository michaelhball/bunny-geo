import UIKit

/// The stats tab: the selected cards still unseen, recall over a period, reviews by day and the
/// review details behind them.
final class StatsViewController: UIViewController {
    private let service: StudyService
    private let scroll = UIScrollView()
    private let panel = Theme.stack(spacing: 12)
    private var days = 0
    private var stats: JSON = [:]
    private var report: JSON = [:]

    init(service: StudyService = .shared) {
        self.service = service
        super.init(nibName: nil, bundle: nil)
        title = "stats"
        tabBarItem = UITabBarItem(title: "stats", image: UIImage(systemName: "chart.bar"), tag: 3)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Theme.back
        scroll.translatesAutoresizingMaskIntoConstraints = false
        panel.translatesAutoresizingMaskIntoConstraints = false
        panel.isLayoutMarginsRelativeArrangement = true
        panel.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 14, leading: 16, bottom: 24, trailing: 16)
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
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        load()
        if observer == nil {
            observer = NotificationCenter.default.addObserver(forName: .studyCollectionChanged, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { if self?.viewIfLoaded?.window != nil { self?.load() } }
            }
        }
    }
    private var observer: NSObjectProtocol?

    private func load() {
        Task { @MainActor in
            do {
                stats = try await service.object("stats")
                var route = "analytics"
                if days > 0, let today = Self.day.date(from: stats.text("studyDay")),
                   let from = Calendar(identifier: .gregorian).date(byAdding: .day, value: 1 - days, to: today) {
                    route += "?from=\(Self.day.string(from: from))&to=\(stats.text("studyDay"))"
                }
                report = try await service.object(route)
                render()
            } catch { showError(error) }
        }
    }

    private static let day: DateFormatter = {
        let format = DateFormatter()
        format.calendar = Calendar(identifier: .gregorian)
        format.locale = Locale(identifier: "en_US_POSIX")
        format.timeZone = TimeZone(identifier: "UTC")
        format.dateFormat = "yyyy-MM-dd"
        return format
    }()

    private static func percent(_ r: JSON, _ key: String) -> String {
        r.double(key).map { "\(Int($0.rounded()))%" } ?? "—"
    }
    private static func time(_ r: JSON, _ key: String) -> String {
        r.double(key).map { String(format: "%.1f s", $0 / 1000) } ?? "—"
    }

    private func render() {
        panel.arrangedSubviews.forEach { $0.removeFromSuperview() }
        if let pool = stats.object("studyPool"), pool["unseen"] != nil {
            let cards = pool.int("cards")
            panel.addArrangedSubview(Theme.label("\(pool.int("unseen").formatted()) unseen of \(cards.formatted()) selected \(cards == 1 ? "card" : "cards")", bold: true))
            let groups = pool.objects("byKind")
            if !groups.isEmpty {
                panel.addArrangedSubview(Theme.button("By place type") { [weak self] in
                    self?.list("By place type", groups.map {
                        "\(Labels.shared.kind($0.text("kind"), many: true))\n\($0.int("unseen").formatted()) unseen of \($0.int("cards").formatted()) selected"
                    })
                })
            }
        }
        let ranges = ["All time", "Last 7 days", "Last 30 days", "Last 90 days"], periods = [0, 7, 30, 90]
        let period = Theme.button(days == 0 ? ranges[0] : "Last \(days) days") {}
        period.menu = UIMenu(title: "Report period", children: ranges.enumerated().map { i, name in
            UIAction(title: name) { [weak self] _ in self?.days = periods[i]; self?.load() }
        })
        period.showsMenuAsPrimaryAction = true
        panel.addArrangedSubview(period)
        let summary = report.object("summary") ?? [:]
        for pair in [[("Total reviews", "\(summary.int("reviews"))"), ("First-try recall", Self.percent(summary, "firstAccuracy"))],
                     [("Rated recall", Self.percent(summary, "ratedRecall")), ("Median answer time", Self.time(summary, "medianResponseMs"))]] {
            let row = Theme.stack(pair.map(metric), axis: .horizontal, spacing: 8)
            row.distribution = .fillEqually
            panel.addArrangedSubview(row)
        }
        panel.addArrangedSubview(Theme.label("\(stats.int("learned")) review cards · \(stats.int("learning")) learning cards", size: 14, color: Theme.muted))
        let daily = report.objects("daily")
        if !daily.isEmpty {
            panel.addArrangedSubview(Theme.label("Reviews by day", size: 17, bold: true))
            let chart = DailyReviewsView(days: daily)
            chart.heightAnchor.constraint(equalToConstant: 160).isActive = true
            panel.addArrangedSubview(chart)
            panel.addArrangedSubview(Theme.label("Dark blue · new cards     Light blue · repeats", size: 14, color: Theme.muted))
        }
        panel.addArrangedSubview(Theme.label("Review details", size: 17, bold: true))
        let patterns = ["Question direction", "Place type", "Part of the world", "Learning stage", "Tag"]
        let groups = ["byMode", "byKind", "byRegion", "byStage", "byTag"]
        let patternsButton = Theme.button("Patterns") {}
        patternsButton.menu = UIMenu(title: "Group reviews by", children: patterns.enumerated().map { i, name in
            UIAction(title: name) { [weak self] _ in self?.rows(name, groups[i]) }
        })
        patternsButton.showsMenuAsPrimaryAction = true
        for view in [Theme.button("Reviews by day") { [weak self] in self?.rows("Reviews by day", "daily") },
                     Theme.button("Recall after an interval") { [weak self] in self?.rows("Recall after an interval", "intervals") },
                     patternsButton,
                     Theme.button("Reviewed cards") { [weak self] in self?.cards() },
                     Theme.button("Wrong names entered") { [weak self] in self?.rows("Wrong names entered", "confusions") },
                     Theme.button("Export statistics") { [weak self] in self?.export() }] {
            view.contentHorizontalAlignment = .leading
            panel.addArrangedSubview(view)
        }
    }

    private func metric(_ item: (String, String)) -> UIView {
        let tile = Theme.stack([Theme.label(item.0, size: 13, color: Theme.muted), Theme.label(item.1, size: 24, bold: true)], spacing: 2)
        tile.backgroundColor = Theme.paper
        tile.layer.cornerRadius = 8
        tile.layer.borderColor = Theme.line.cgColor
        tile.layer.borderWidth = 1
        tile.isLayoutMarginsRelativeArrangement = true
        tile.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 8, leading: 12, bottom: 8, trailing: 12)
        return tile
    }

    private func list(_ title: String, _ lines: [String]) {
        navigationController?.pushViewController(ReferenceViewController(title: title, lines: lines.isEmpty ? ["No entries in this period."] : lines),
                                                 animated: true)
    }

    private func rows(_ title: String, _ key: String) {
        var entries = report.objects(key)
        if key == "daily" { entries.reverse() }
        let labels = Labels.shared
        list(title, entries.map { r in
            let id = r.text("id")
            let heading = key == "byMode" ? labels.mode(id) : key == "byKind" ? labels.kind(id, many: true) : (r["label"] as? String ?? id)
            if key == "confusions" { return "\(r.text("name")) → \(r.text("answer")) · \(r.int("count"))" }
            if key == "daily" {
                return "\(heading) · \(r.int("reviews")) reviews\n\(r.int("introduced")) new · \(r.int("reviews") - r.int("introduced")) repeats"
            }
            return "\(heading) · \(r.int("reviews")) reviews\nFirst try \(Self.percent(r, "firstAccuracy")) · Rated \(Self.percent(r, "ratedRecall")) · \(Self.time(r, "medianResponseMs"))"
        })
    }

    private func cards() {
        let labels = Labels.shared
        let cards = report.objects("cards")
        let lines = cards.map { "\($0.text("name")) · \(labels.mode($0.text("mode")))\n\($0.int("reviews")) reviews · \(Self.percent($0, "firstAccuracy")) first try" }
        let chooser = SearchListViewController(title: "Reviewed cards", lines: lines, prompt: "Filter reviewed cards") { [weak self] index in
            self?.history(cards[index])
        }
        navigationController?.pushViewController(chooser, animated: true)
    }

    private func history(_ card: JSON) {
        let id = card.text("id").addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
        Task { @MainActor in
            do {
                let data = try await service.object("analytics?cardId=\(id)")
                let labels = Labels.shared
                let lines = data.objects("history").reversed().map { r -> String in
                    let answer = r.object("answer"), first = r.object("first")
                    let what = answer == nil ? "" : answer!.bool("reveal") ? "Revealed" : answer!.text("text")
                    let outcome = first == nil ? "" : first!.bool("revealed") ? "Revealed"
                        : first!["correct"] is NSNull || first!["correct"] == nil ? "Self-graded" : first!.bool("correct") ? "Correct" : "Incorrect"
                    return "\(r.text("at")) · \(labels.rating(r.int("rating")))\n\(what) · \(outcome) · \(Self.time(r, "responseMs"))"
                }
                list("\(card.text("name")) · \(labels.mode(card.text("mode")))", lines)
            } catch { showError(error) }
        }
    }

    private func export() {
        do {
            let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let file = directory.appendingPathComponent("bunnygeo-statistics.json")
            try JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted]).write(to: file, options: .atomic)
            let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
            sheet.popoverPresentationController?.sourceView = view
            sheet.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 0, height: 0)
            sheet.completionWithItemsHandler = { _, _, _, _ in try? FileManager.default.removeItem(at: directory) }
            present(sheet, animated: true)
        } catch { showError(error, title: "Could not export statistics") }
    }
}

/// Places each study day on a calendar axis, including gaps between reviews.
final class DailyReviewsView: UIView {
    private var dates: [Int] = [], totals: [Int] = [], introduced: [Int] = []
    private var peak = 1
    private var first = "", last = ""

    init(days: [JSON]) {
        super.init(frame: .zero)
        backgroundColor = .clear
        let iso = DateFormatter()
        iso.locale = Locale(identifier: "en_US_POSIX")
        iso.timeZone = TimeZone(identifier: "UTC")
        iso.dateFormat = "yyyy-MM-dd"
        for (i, day) in days.enumerated() {
            let date = iso.date(from: day.text("id")).map { Int($0.timeIntervalSince1970 / 86400) }
            dates.append(date ?? (i == 0 ? 0 : dates[i - 1] + 1))
            totals.append(day.int("reviews"))
            introduced.append(day.int("introduced"))
            peak = max(peak, day.int("reviews"))
        }
        first = days.first?.text("id") ?? ""
        last = days.last?.text("id") ?? ""
        isAccessibilityElement = true
        accessibilityLabel = "Daily reviews from \(first) to \(last). Peak \(peak). Open Reviews by day for exact counts."
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func draw(_ rect: CGRect) {
        guard let c = UIGraphicsGetCurrentContext(), let start = dates.first, let end = dates.last else { return }
        let left: CGFloat = 32, right = bounds.width - 4, top: CGFloat = 18, bottom = bounds.height - 26
        guard right > left, bottom > top else { return }
        let text: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: 11), .foregroundColor: UIColor(hex: 0x726a5e)]
        ("\(peak)" as NSString).draw(at: CGPoint(x: 0, y: top - 6), withAttributes: text)
        ("0" as NSString).draw(at: CGPoint(x: 0, y: bottom - 12), withAttributes: text)
        (first as NSString).draw(at: CGPoint(x: left, y: bounds.height - 18), withAttributes: text)
        if first != last {
            let width = (last as NSString).size(withAttributes: text).width
            (last as NSString).draw(at: CGPoint(x: right - width, y: bounds.height - 18), withAttributes: text)
        }
        c.setStrokeColor(UIColor(hex: 0xe5e1db).cgColor)
        c.strokeLineSegments(between: [CGPoint(x: left, y: top), CGPoint(x: right, y: top),
                                       CGPoint(x: left, y: bottom), CGPoint(x: right, y: bottom)])
        let step = (right - left) / CGFloat(end - start + 1)
        let width = max(1, min(step * 0.78, 22))
        for i in dates.indices {
            let x = left + (CGFloat(dates[i] - start) + 0.5) * step
            let height = (bottom - top) * CGFloat(totals[i]) / CGFloat(peak)
            c.setFillColor(UIColor(hex: 0xb9d3df).cgColor)
            c.fill(CGRect(x: x - width / 2, y: bottom - height, width: width, height: height))
            let fresh = (bottom - top) * CGFloat(introduced[i]) / CGFloat(peak)
            c.setFillColor(Theme.accent.cgColor)
            c.fill(CGRect(x: x - width / 2, y: bottom - fresh, width: width, height: fresh))
        }
    }
}

/// A list with a search field; a tap on a row calls back with its index in the full list.
final class SearchListViewController: UITableViewController, UISearchResultsUpdating {
    private let lines: [String]
    private var shown: [Int]
    private let chosen: (Int) -> Void

    init(title: String, lines: [String], prompt: String, chosen: @escaping (Int) -> Void) {
        self.lines = lines
        self.shown = Array(lines.indices)
        self.chosen = chosen
        super.init(style: .plain)
        self.title = title
        let search = UISearchController(searchResultsController: nil)
        search.searchResultsUpdater = self
        search.obscuresBackgroundDuringPresentation = false
        search.searchBar.placeholder = prompt
        navigationItem.searchController = search
        navigationItem.hidesSearchBarWhenScrolling = false
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    func updateSearchResults(for controller: UISearchController) {
        let filter = controller.searchBar.text ?? ""
        shown = lines.indices.filter { filter.isEmpty || lines[$0].localizedCaseInsensitiveContains(filter) }
        tableView.reloadData()
    }

    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { shown.count }

    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = UITableViewCell(style: .default, reuseIdentifier: nil)
        cell.textLabel?.text = lines[shown[indexPath.row]]
        cell.textLabel?.numberOfLines = 0
        return cell
    }

    override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        chosen(shown[indexPath.row])
    }
}
