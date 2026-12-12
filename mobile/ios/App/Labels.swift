import Foundation

/// The decks, card modes, place types and ratings, with the words the screens show for them.
/// The build writes labels.json from server/card-modes.mjs, so the website and both apps share them.
/// An id the file does not name shows as the id itself.
struct Labels {
    /// A deck, its directions and the directions settings fall back to, which are all of them unless the table lists defaults.
    struct Deck { let id: String, name: String, modes: [String], defaults: [String] }
    struct Kind { let id: String, one: String, many: String, selectable: Bool }
    /// A map game, in the order the games list shows them.
    struct Game { let id: String, name: String }

    let decks: [Deck]
    let kinds: [Kind]
    let ratingQuestion: String
    let ratings: [String]
    let namePrompt: String
    let namePlaceholder: String
    /// The heading and answer label of the US states game's question.
    let statePrompt: String
    let statePlaceholder: String
    let games: [Game]
    private let modeNames: [String: String]
    private let ratingOffers: [String: [Int]]
    private let ratingButtons: [String: String]

    static let shared = Labels(file: StudyService.resources.appendingPathComponent("labels.json"))

    init(file: URL) {
        let table = (try? Data(contentsOf: file)).flatMap { try? JSONSerialization.jsonObject(with: $0) as? JSON } ?? [:]
        decks = table.objects("decks").map {
            let modes = $0["modes"] as? [String] ?? []
            return Deck(id: $0.text("id"), name: $0.text("name"), modes: modes, defaults: $0["defaults"] as? [String] ?? modes)
        }
        kinds = table.objects("kinds").map {
            Kind(id: $0.text("id"), one: $0.text("one"), many: $0.text("many"), selectable: $0["selectable"] as? Bool ?? true)
        }
        ratingQuestion = table.text("ratingQuestion")
        ratings = table["ratings"] as? [String] ?? []
        let name = table.object("nameCountry") ?? [:]
        namePrompt = name.text("prompt")
        namePlaceholder = name.text("placeholder")
        let state = table.object("nameState") ?? [:]
        statePrompt = state.text("prompt")
        statePlaceholder = state.text("placeholder")
        games = table.objects("games").map { Game(id: $0.text("id"), name: $0.text("name")) }
        modeNames = table["modeNames"] as? [String: String] ?? [:]
        ratingOffers = table["ratingOffers"] as? [String: [Int]] ?? [:]
        ratingButtons = table["ratingButtons"] as? [String: String] ?? [:]
    }

    func mode(_ id: String) -> String { modeNames[id] ?? id }
    func game(_ id: String) -> String { games.first { $0.id == id }?.name ?? id }
    func kind(_ id: String, many: Bool = false) -> String {
        guard let kind = kinds.first(where: { $0.id == id }) else { return id }
        return many ? kind.many : kind.one
    }
    /// The ratings, from 1 for Again to 4 for Easy, that an answer's result offers: Again alone after a
    /// wrong or shown answer, Hard, Good, and Easy after a right one, Again, Hard, and Good after a
    /// close spelling, and all four after a result without a grade, which the player judges.
    func ratingChoices(_ result: JSON) -> [Int] {
        let kind: String
        if let correct = result["correct"] as? Bool {
            kind = (result["spellingHint"] as? Bool) == true ? "closeSpelling"
                : correct && (result["revealed"] as? Bool) != true ? "right" : "wrong"
        } else {
            kind = "selfGraded"
        }
        return ratingOffers[kind] ?? [1, 2, 3, 4]
    }
    /// The word on the button for rating `grade` when an answer offers `choices`: rating 1 reads Next
    /// as the only button and Missed among several.
    func ratingButton(_ grade: Int, choices: [Int]) -> String {
        guard grade == 1 else { return rating(grade) }
        return ratingButtons[choices.count == 1 ? "next" : "missed"] ?? rating(1)
    }
    func rating(_ grade: Int) -> String { ratings.indices.contains(grade - 1) ? ratings[grade - 1] : String(grade) }
}
