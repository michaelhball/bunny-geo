import UIKit

/// The study tab: shows the current question from the collection on this phone and its answer,
/// and checks and rates it.
final class StudyViewController: UIViewController, UITextFieldDelegate {
    // About the website's closest zoom for a place shown with its surroundings.
    private static let identifyZoom: CGFloat = 20
    private let service: StudyService
    private let shuffle = UUID().uuidString.lowercased()
    private let pane = MapPane()
    private var map: AtlasMapView { pane.map }
    private let scroll = UIScrollView()
    private let panel = Theme.stack(spacing: 12)
    private let layout = Theme.stack(axis: .vertical, spacing: 0)
    private var session: JSON = [:]
    private var stats: JSON = [:]
    private var draft = ""
    private var pins: [[Double]] = []
    /// A line question's drawn strokes, each a list of longitude and latitude pairs.
    private var strokes: [[[Double]]] = []
    /// The countries tapped on a desert's countries card, for the question with this token.
    private var tapped: [String] = []
    private var tappedFor = ""
    private var answerShown = false
    private weak var check: UIButton?
    private weak var guidance: UILabel?
    private weak var undo: UIButton?
    private var busy = false

    init(service: StudyService = .shared) {
        self.service = service
        super.init(nibName: nil, bundle: nil)
        title = "study"
        tabBarItem = UITabBarItem(title: "study", image: UIImage(systemName: "graduationcap"), tag: 0)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Theme.back
        scroll.backgroundColor = Theme.paper
        scroll.keyboardDismissMode = .interactive
        panel.translatesAutoresizingMaskIntoConstraints = false
        panel.isLayoutMarginsRelativeArrangement = true
        panel.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 14, leading: 16, bottom: 16, trailing: 16)
        scroll.addSubview(panel)
        layout.translatesAutoresizingMaskIntoConstraints = false
        layout.addArrangedSubview(pane)
        layout.addArrangedSubview(scroll)
        view.addSubview(layout)
        NSLayoutConstraint.activate([
            layout.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            layout.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            layout.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            layout.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
            panel.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
            panel.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
            panel.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor),
            panel.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor),
        ])
        AtlasStore.shared.load { [weak self] shapes in self?.map.setAtlas(shapes) }
        resume()
        NotificationCenter.default.addObserver(forName: .studyCollectionChanged, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.resume() }
        }
        // A question on screen stays; the totals beside the start button take other devices' ratings.
        NotificationCenter.default.addObserver(forName: .studyChangesApplied, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.refreshStats() }
        }
    }

    /// Shows the open collection's saved question, or its start screen.
    private func resume() {
        session = service.saved("session") ?? [:]
        pins = (session["pins"] as? [[Double]]) ?? []
        strokes = (session["strokes"] as? [[[Double]]]) ?? []
        render(frame: true)
        refreshStats()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        if session["card"] == nil { refreshStats() }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        arrange()
    }

    /// Puts the map beside the panel on a wide screen and above it on a tall one.
    private func arrange() {
        let wide = view.bounds.width > view.bounds.height && view.bounds.width >= 600
        layout.axis = wide ? .horizontal : .vertical
        sizeConstraint?.isActive = false
        if pane.isHidden {
            sizeConstraint = nil
        } else if wide {
            sizeConstraint = scroll.widthAnchor.constraint(equalToConstant: min(400, view.bounds.width * 0.45))
        } else {
            sizeConstraint = pane.heightAnchor.constraint(equalTo: layout.heightAnchor, multiplier: 0.55)
        }
        sizeConstraint?.isActive = true
    }
    private var sizeConstraint: NSLayoutConstraint?

    // MARK: Requests

    private func work(_ task: @escaping () async throws -> Void) {
        guard !busy else { return }
        busy = true
        Task { @MainActor in
            defer { busy = false }
            do { try await task() } catch { showError(error) }
        }
    }

    private func refreshStats() {
        Task { @MainActor in
            if let totals = try? await service.object("stats") {
                stats = totals
                if session["card"] == nil { render(frame: false) }
            }
        }
    }

    private func saveSession() {
        var saved = session
        saved["pins"] = pins
        saved["strokes"] = strokes
        service.save("session", session["card"] == nil ? nil : saved)
    }

    private func next() {
        view.endEditing(true)
        work { [self] in
            var question = try await service.object("study/next", method: "POST", body: ["shuffle": shuffle, "offline": true])
            if question.object("card") == nil {
                question = [:]
            } else {
                question["receivedAt"] = Date().timeIntervalSince1970 * 1000
            }
            session = question
            draft = ""
            pins = []
            strokes = []
            saveSession()
            if session["card"] == nil { stats = try await service.object("stats") }
            render(frame: true)
        }
    }

    private func checkAnswer(reveal: Bool) {
        guard let card = session.object("card"), session["result"] == nil else { return }
        view.endEditing(true)
        let mode = card.text("mode")
        let answer: JSON
        if reveal {
            answer = ["reveal": true]
        } else if mode == "locate" && card.bool("trace") {
            guard !strokes.isEmpty else { return }
            answer = ["paths": strokes]
        } else if mode == "locate" {
            guard let first = pins.first else { return }
            answer = ["point": first]
        } else if mode == "countries" {
            guard !tapped.isEmpty else { return }
            answer = ["countries": tapped]
        } else {
            guard !draft.trimmingCharacters(in: .whitespaces).isEmpty else { return }
            answer = ["text": draft]
        }
        let received = session.double("receivedAt") ?? Date().timeIntervalSince1970 * 1000
        var request: JSON = ["token": session.text("token"), "answer": answer,
                             // The engine takes whole milliseconds.
                             "elapsedMs": Int(max(0, Date().timeIntervalSince1970 * 1000 - received).rounded()),
                             "checkId": UUID().uuidString.lowercased(),
                             "displayMap": ["identify", "locate", "outline", "countries"].contains(mode)]
        if card["version"] is NSNumber, card.object("geometry") != nil { request["questionGeometryVersion"] = card.int("version") }
        work { [self] in
            let result = try await service.object("device/check", method: "POST", body: request)
            session["result"] = result
            saveSession()
            render(frame: false)
        }
    }

    private func rate(_ grade: Int) {
        work { [self] in
            let saved = try await service.object("study/rate", method: "POST", body: [
                "token": session.text("token"), "rating": grade, "nextShuffle": shuffle, "offline": true])
            var next = saved.object("next") ?? [:]
            if next.object("card") != nil {
                next["receivedAt"] = Date().timeIntervalSince1970 * 1000
            } else {
                next = [:]
            }
            session = next
            stats = saved.object("stats") ?? stats
            draft = ""
            pins = []
            strokes = []
            saveSession()
            render(frame: true)
        }
    }

    private func endSession() {
        session = [:]
        pins = []
        strokes = []
        draft = ""
        saveSession()
        render(frame: true)
        refreshStats()
    }

    // MARK: Screen

    private func clearPanel() {
        panel.arrangedSubviews.forEach { $0.removeFromSuperview() }
        map.onTap = nil
        map.onMovePin = nil
        map.onStroke = nil
        check = nil
        guidance = nil
        undo = nil
    }

    private func add(_ view: UIView, height: CGFloat? = nil) {
        if let height { view.heightAnchor.constraint(equalToConstant: height).isActive = true }
        panel.addArrangedSubview(view)
    }

    private func render(frame: Bool) {
        clearPanel()
        guard let card = session.object("card") else {
            renderStart(frame: frame)
            return
        }
        let result = session.object("result")
        let mode = card.text("mode")
        let locating = mode == "locate", identify = mode == "identify", countries = mode == "countries"
        if session.text("token") != tappedFor {
            tapped = []
            tappedFor = session.text("token")
        }
        pane.isHidden = !(locating || identify || countries)
        arrange()
        let place = result.flatMap { $0.object("place") } ?? card
        var shape = place.object("geometry")
        if result?.bool("reuseQuestionGeometry") == true { shape = card.object("geometry") }
        let good = result == nil || result!.bool("selfGrade") || result!.bool("correct")
        // A countries card draws its desert dashed over the countries instead.
        map.highlight(countries ? nil : shape, center: countries ? nil : place.point("center"), color: good ? Theme.green : Theme.red)
        let targetShown = result != nil && locating && !card.bool("trace")
        map.setTarget(center: targetShown ? place.point("center") : nil, km: place.double("pinRadiusKm") ?? 0)
        if frame && identify && card["mapBounds"] == nil {
            map.fitPlace(point: card.point("center"), maxZoom: Self.identifyZoom)
        } else if frame {
            map.frame(point: card.point("center"), bounds: (card["mapBounds"] as? [NSNumber])?.map(\.doubleValue))
        }
        if countries {
            map.showCountries(card.objects("countryChoices"), key: session.text("token"))
            map.setCountryTones(countryTones(result))
            map.setOverlay(result == nil ? nil : shape)
            if frame, let box = (card["mapBounds"] as? [NSNumber])?.map(\.doubleValue) { map.fitRegion(box) }
        } else {
            map.clearCardCountries()
        }
        let trace = locating && card.bool("trace")
        map.setPins(trace ? [] : pins)
        map.setStrokes(trace ? strokes : [])
        map.setTraceResult(trace ? result?.object("trace") : nil)
        if result == nil {
            answerShown = false
        } else if !answerShown {
            // The answer keeps the player's view unless the answer or the pin is cut off.
            answerShown = true
            map.showAnswer()
        }
        if let result { renderAnswer(card, result, place) } else { renderQuestion(card) }
    }

    private func renderStart(frame: Bool) {
        pane.isHidden = false
        arrange()
        map.highlight(nil, center: nil, color: Theme.green)
        map.setTarget(center: nil, km: 0)
        map.setPins([])
        if frame { map.frame(point: nil, bounds: nil) }
        let heading = Theme.stack([Theme.label("study", size: 23, bold: true)], axis: .horizontal)
        add(heading)
        let counts = stats.object("counts")
        if let counts {
            heading.addArrangedSubview(Theme.label("\(stats.int("today")) reviewed today", size: 13, color: Theme.muted))
            let counters = Theme.stack(axis: .horizontal, spacing: 14)
            for (count, name, color) in [(counts.int("new"), "new", 0x6084a0), (counts.int("learning"), "learning", 0xb67d45),
                                         (counts.int("review"), "due", 0x648a71)] as [(Int, String, UInt32)] {
                let text = NSMutableAttributedString(string: "●  ", attributes: [.foregroundColor: UIColor(hex: color)])
                text.append(NSAttributedString(string: "\(count) \(name)", attributes: [.foregroundColor: Theme.ink]))
                let label = Theme.label("", size: 13)
                label.attributedText = text
                counters.addArrangedSubview(label)
            }
            counters.addArrangedSubview(UIView())
            add(counters)
        }
        if counts == nil || counts!.int("new") + counts!.int("learning") + counts!.int("review") > 0 {
            add(Theme.button("Start studying", primary: true) { [weak self] in self?.next() })
        } else {
            add(Theme.label("All caught up", size: 19, bold: true))
        }
    }

    private func renderQuestion(_ card: JSON) {
        let mode = card.text("mode"), trace = card.bool("trace"), locating = mode == "locate"
        // The question's subject sits above its heading: an outline, a flag, a name or a definition.
        switch mode {
        case "outline": add(OutlineView(card.object("outline")), height: 260)
        case "fromFlag": add(DeckVisuals.flag(card.text("flag"), description: "Flag to identify"), height: 180)
        case "capital", "define": add(Theme.label(card.text("name"), size: 28, bold: true))
        case "fromCapital": add(Theme.label(card.text("capital"), size: 28, bold: true))
        case "term": add(Theme.label(card.text("definition"), size: 20, bold: true))
        case "population":
            add(Theme.label(card.text("name") + ", " + card.text("country"), size: 28, bold: true))
            add(Theme.label(card.text("area") + " · \(card.int("year"))", size: 14, color: Theme.muted))
        default: break
        }
        let heading = Theme.stack([Theme.label(card.text("prompt"), size: 20, bold: true)], axis: .horizontal)
        heading.alignment = .center
        heading.addArrangedSubview(questionMenu(trace: trace))
        add(heading)
        if !locating, !card.text("instructions").isEmpty { add(Theme.label(card.text("instructions"), size: 15, color: Theme.muted)) }
        if !card.text("hint").isEmpty { add(Theme.label(card.text("hint"))) }
        if !card.text("example").isEmpty { add(Theme.label(card.text("example"))) }
        let checkLabel = card["check"] as? String ?? "Check"
        let checkButton = Theme.button(checkLabel, primary: true) { [weak self] in self?.checkAnswer(reveal: false) }
        checkButton.accessibilityIdentifier = "check"
        check = checkButton
        let answerRow = Theme.stack(axis: .horizontal, spacing: 8)
        answerRow.alignment = .center
        if mode == "flag" || mode == "define" {
            let options = mode == "flag" ? card.objects("choices").map { ($0.text("id"), $0.text("flag")) }
                : (card["definitions"] as? [String] ?? []).map { ($0, "") }
            for (i, option) in options.enumerated() {
                let title = mode == "flag" ? "Flag \(i + 1)" : option.0
                var config = UIButton.Configuration.bordered()
                config.title = title
                config.image = UIImage(systemName: option.0 == draft ? "largecircle.fill.circle" : "circle")
                config.imagePadding = 8
                config.baseForegroundColor = Theme.ink
                config.baseBackgroundColor = option.0 == draft ? UIColor(hex: 0xe7f0f3) : Theme.paper
                config.contentInsets = NSDirectionalEdgeInsets(top: 10, leading: 12, bottom: 10, trailing: 12)
                let choice = UIButton(configuration: config, primaryAction: UIAction { [weak self] _ in
                    self?.draft = option.0
                    self?.render(frame: false)
                })
                choice.contentHorizontalAlignment = .leading
                if mode == "flag" { add(DeckVisuals.flag(option.1, description: title), height: 64) }
                add(choice)
            }
        } else if mode == "countries" {
            let note = Theme.label(tappedNames(card), size: 15, color: Theme.muted)
            guidance = note
            answerRow.addArrangedSubview(note)
            map.onTap = { [weak self] lon, lat in
                guard let self, let id = self.map.pickCountry(at: CGPoint(x: lon, y: -lat), includeNamed: true) else { return }
                if let index = self.tapped.firstIndex(of: id) { self.tapped.remove(at: index) } else { self.tapped.append(id) }
                self.map.setCountryTones(self.countryTones(nil))
                self.guidance?.text = self.tappedNames(card)
                self.check?.isEnabled = !self.tapped.isEmpty
            }
        } else if locating && trace {
            let note = Theme.label(strokeGuidance(), size: 15, color: Theme.muted)
            guidance = note
            answerRow.addArrangedSubview(note)
            let undoButton = Theme.button("Undo") { [weak self] in
                guard let self, !self.strokes.isEmpty else { return }
                self.strokes.removeLast()
                self.drawnLineChanged()
            }
            undoButton.setContentHuggingPriority(.required, for: .horizontal)
            undoButton.isHidden = strokes.isEmpty
            undo = undoButton
            answerRow.addArrangedSubview(undoButton)
            map.onStroke = { [weak self] points in
                guard let self else { return }
                // The grader takes up to 1000 points in all.
                guard self.strokes.joined().count + points.count <= 1000 else {
                    self.guidance?.text = "This line has too many points. Undo a stroke."
                    return
                }
                self.strokes.append(points)
                self.drawnLineChanged()
            }
        } else if locating {
            let note = Theme.label(pins.isEmpty ? "Tap the map to place a pin" : "Drag to adjust", size: 15, color: Theme.muted)
            guidance = note
            answerRow.addArrangedSubview(note)
            map.onTap = { [weak self] lon, lat in
                guard let self else { return }
                self.pins = [[lon, lat]]
                self.map.setPins(self.pins)
                self.guidance?.text = "Drag to adjust"
                self.check?.isEnabled = true
                self.saveSession()
            }
            map.onMovePin = { [weak self] index, lon, lat in
                guard let self, index < self.pins.count else { return }
                self.pins[index] = [lon, lat]
                self.map.setPins(self.pins)
            }
        } else {
            let entry = UITextField()
            entry.borderStyle = .roundedRect
            entry.placeholder = card.text("placeholder")
            entry.text = draft
            entry.autocorrectionType = .no
            entry.returnKeyType = .done
            entry.accessibilityIdentifier = "answer"
            entry.delegate = self
            entry.addAction(UIAction { [weak self, weak entry] _ in
                self?.draft = entry?.text ?? ""
                self?.check?.isEnabled = !(self?.draft.trimmingCharacters(in: .whitespaces).isEmpty ?? true)
            }, for: .editingChanged)
            entry.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
            answerRow.addArrangedSubview(entry)
        }
        answerRow.addArrangedSubview(checkButton)
        checkButton.setContentHuggingPriority(.required, for: .horizontal)
        checkButton.isEnabled = locating ? (trace ? !strokes.isEmpty : !pins.isEmpty)
            : mode == "countries" ? !tapped.isEmpty : !draft.trimmingCharacters(in: .whitespaces).isEmpty
        add(answerRow)
    }

    /// How to draw a line, or how to go on once a stroke is drawn.
    private func strokeGuidance() -> String {
        strokes.isEmpty ? "Draw with one finger. Move the map with two." : "Draw more, or undo the last stroke."
    }

    /// Shows the drawn line after a stroke is added or undone, with the guidance, Undo and Check to match.
    private func drawnLineChanged() {
        map.setStrokes(strokes)
        guidance?.text = strokeGuidance()
        undo?.isHidden = strokes.isEmpty
        check?.isEnabled = !strokes.isEmpty
        saveSession()
    }

    /// The tapped countries' names, or how to answer when none is tapped.
    private func tappedNames(_ card: JSON) -> String {
        guard !tapped.isEmpty else { return "Tap the countries on the map" }
        let names = Dictionary(card.objects("countryChoices").map { ($0.text("id"), $0.text("name")) }, uniquingKeysWith: { a, _ in a })
        return tapped.map { names[$0] ?? $0 }.joined(separator: ", ")
    }

    /// The colour of each country on a countries card: the tapped ones before the check, and after
    /// it the desert's countries as right or missed and other tapped countries as right or wrong.
    private func countryTones(_ result: JSON?) -> [String: CountryTone] {
        guard let result else { return Dictionary(tapped.map { ($0, .tapped) }, uniquingKeysWith: { a, _ in a }) }
        var tones: [String: CountryTone] = [:]
        guard let checked = result.object("countries") else {
            // A revealed answer shows the desert's countries.
            for id in result.object("place")?["countries"] as? [String] ?? [] { tones[id] = .right }
            return tones
        }
        let list = { (key: String) in checked[key] as? [String] ?? [] }
        for id in list("required") { tones[id] = list("missing").contains(id) ? .missed : .right }
        for id in list("tapped") where !list("required").contains(id) { tones[id] = list("accepted").contains(id) ? .right : .wrong }
        return tones
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        if check?.isEnabled == true { checkAnswer(reveal: false) }
        return true
    }

    private func questionMenu(trace: Bool) -> UIButton {
        var actions = [UIAction(title: "Show answer") { [weak self] _ in self?.checkAnswer(reveal: true) }]
        if trace && !strokes.isEmpty {
            actions.append(UIAction(title: "Clear line") { [weak self] _ in
                self?.strokes = []
                self?.saveSession()
                self?.render(frame: false)
            })
        }
        actions.append(UIAction(title: "End session", attributes: .destructive) { [weak self] _ in
            let alert = UIAlertController(title: nil, message: "End this session?", preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Keep studying", style: .cancel))
            alert.addAction(UIAlertAction(title: "End session", style: .destructive) { _ in self?.endSession() })
            self?.present(alert, animated: true)
        })
        let more = UIButton(type: .system)
        more.setImage(UIImage(systemName: "ellipsis.circle"), for: .normal)
        more.tintColor = Theme.accent
        more.accessibilityLabel = "Study options"
        more.menu = UIMenu(children: actions)
        more.showsMenuAsPrimaryAction = true
        more.setContentHuggingPriority(.required, for: .horizontal)
        more.widthAnchor.constraint(equalToConstant: 44).isActive = true
        return more
    }

    private func renderAnswer(_ card: JSON, _ result: JSON, _ place: JSON) {
        let mode = card.text("mode")
        let title = result["title"] as? String ?? place.text("name")
        let heading = Theme.label(title, size: 23, bold: true)
        heading.accessibilityIdentifier = "answer title"
        add(heading)
        if !result.text("note").isEmpty { add(Theme.label(result.text("note"))) }
        if mode == "outline" { add(OutlineView(card.object("outline")), height: 200) }
        if !result.text("flag").isEmpty { add(DeckVisuals.flag(result.text("flag"), description: "Correct flag"), height: 120) }
        if mode == "define" || mode == "term" { add(Theme.label(place.text("info"))) }
        if !result.text("example").isEmpty { add(Theme.label(result.text("example"))) }
        if let population = result.object("population") { add(Theme.label(population.text("cue"))) }
        if !result.text("message").isEmpty { add(Theme.label(result.text("message"))) }
        if mode == "countries" {
            let kind = place.text("kind"), line = kind == "river" || kind == "range" ? kind : "desert"
            let spot = line == "river" ? "along the river" : "in the \(line)"
            add(Theme.label("Map: green \(spot), pale red missed, red not \(spot), dashed line the \(line).", size: 13, color: Theme.muted))
        }
        if let trace = result.object("trace") {
            add(Theme.label("Map: brown your line, yellow too far apart" + (trace["crest"] == nil ? "." : ", dotted line the crest."),
                            size: 13, color: Theme.muted))
        }
        let labels = Labels.shared
        add(Theme.label(labels.ratingQuestion, size: 13, color: Theme.muted))
        let fills: [UInt32] = [0xfbf7f3, 0xfbfaf4, 0xf3f7f0, 0xf2f7f7], inks: [UInt32] = [0x915e45, 0x79633a, 0x426c4b, 0x456e74]
        let intervals = result.objects("intervals")
        var row: UIStackView?
        for grade in 1...4 {
            if grade % 2 == 1 {
                row = Theme.stack(axis: .horizontal, spacing: 8)
                row!.distribution = .fillEqually
                add(row!)
            }
            let name = labels.rating(grade)
            var config = UIButton.Configuration.bordered()
            config.title = name
            if intervals.indices.contains(grade - 1) { config.subtitle = Self.interval(intervals[grade - 1]) }
            config.baseBackgroundColor = UIColor(hex: fills[grade - 1])
            config.baseForegroundColor = UIColor(hex: inks[grade - 1])
            config.background.strokeColor = Theme.line
            config.background.strokeWidth = 1
            config.titleAlignment = .leading
            let button = UIButton(configuration: config, primaryAction: UIAction { [weak self] _ in self?.rate(grade) })
            button.contentHorizontalAlignment = .leading
            button.accessibilityIdentifier = name
            row!.addArrangedSubview(button)
        }
    }

    private static func interval(_ i: JSON) -> String {
        if let days = i["days"] as? NSNumber { return "\(days.intValue) d" }
        let seconds = i.int("seconds")
        return seconds < 60 ? "\(seconds) s" : "\(Int((Double(seconds) / 60).rounded())) min"
    }
}

/// Loads the packed map once for every screen that shows it.
final class AtlasStore {
    static let shared = AtlasStore()
    private var shapes: [AtlasShape]?
    private var waiting: [([AtlasShape]) -> Void] = []

    func load(_ done: @escaping ([AtlasShape]) -> Void) {
        if let shapes { done(shapes); return }
        waiting.append(done)
        guard waiting.count == 1 else { return }
        DispatchQueue.global(qos: .userInitiated).async {
            let file = Bundle.main.bundleURL.appendingPathComponent("world.bin")
            let loaded = (try? Data(contentsOf: file, options: .mappedIfSafe)).flatMap { try? Atlas.load($0) } ?? []
            DispatchQueue.main.async {
                self.shapes = loaded
                self.waiting.forEach { $0(loaded) }
                self.waiting = []
            }
        }
    }
}
