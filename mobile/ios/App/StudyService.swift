import Foundation

typealias JSON = [String: Any]

/// Answers the screens' requests from the study collection on this phone. The engine runs on one
/// serial queue, and the screen state a relaunch resumes is saved beside the collection.
final class StudyService: @unchecked Sendable {
    static let shared = StudyService()
    static let resources = Bundle.main.bundleURL.appendingPathComponent("Study")
    private let queue = DispatchQueue(label: "com.agiantbunny.geo.study", qos: .userInitiated)
    private var engine: StudyEngine?
    /// The open collection's folder. Cloud switches it when a sign-in opens another collection.
    private(set) var directory: URL
    /// Told of every request that changed the collection, on the main queue: route, method, body.
    var onChange: ((String, String, JSON) -> Void)?

    init(directory: URL? = nil) {
        if let directory {
            self.directory = directory
            return
        }
        var support = (try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                                     appropriateFor: nil, create: true))
            ?? FileManager.default.temporaryDirectory
        #if DEBUG
        // The interface tests start each run with a new collection.
        if let id = ProcessInfo.processInfo.environment["BUNNYGEO_TEST_PROFILE"].flatMap(UUID.init(uuidString:)) {
            support = FileManager.default.temporaryDirectory.appendingPathComponent(id.uuidString)
        }
        #endif
        self.directory = support
    }

    /// Closes the open collection; the next request opens the one in the given folder.
    func use(directory: URL) {
        queue.sync {
            engine = nil
            self.directory = directory
        }
    }

    /// Sends a request to the engine, such as "study/next" or "settings", and returns its decoded reply.
    func request(_ route: String, method: String = "GET", body: JSON = [:]) async throws -> Any {
        try await withCheckedThrowingContinuation { continuation in
            queue.async {
                continuation.resume(with: Result {
                    if self.engine == nil {
                        self.engine = try StudyEngine(directory: self.directory, resources: Self.resources)
                    }
                    let text = try self.engine!.request("/api/" + route, method: method, body: body)
                    if method != "GET", let hook = self.onChange {
                        DispatchQueue.main.async { hook(route, method, body) }
                    }
                    return try JSONSerialization.jsonObject(with: Data(text.utf8), options: [.fragmentsAllowed])
                })
            }
        }
    }

    func object(_ route: String, method: String = "GET", body: JSON = [:]) async throws -> JSON {
        try await request(route, method: method, body: body) as? JSON ?? [:]
    }

    func list(_ route: String) async throws -> [JSON] {
        let reply = try await request(route)
        return reply as? [JSON] ?? (reply as? JSON)?["items"] as? [JSON] ?? []
    }

    private func stateFile(_ key: String) -> URL {
        directory.appendingPathComponent("screen-state").appendingPathComponent(key + ".json")
    }

    /// The screen state saved under a key, such as the question on screen.
    func saved(_ key: String) -> JSON? {
        guard let data = try? Data(contentsOf: stateFile(key)) else { return nil }
        return (try? JSONSerialization.jsonObject(with: data)) as? JSON
    }

    func save(_ key: String, _ value: JSON?) {
        let file = stateFile(key)
        guard let value, let data = try? JSONSerialization.data(withJSONObject: value) else {
            try? FileManager.default.removeItem(at: file)
            return
        }
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? data.write(to: file, options: .atomic)
    }
}

extension Dictionary where Key == String, Value == Any {
    /// The text at a key, or an empty text when the reply leaves it out or sends null.
    func text(_ key: String) -> String { self[key] as? String ?? "" }
    func int(_ key: String) -> Int { (self[key] as? NSNumber)?.intValue ?? 0 }
    func double(_ key: String) -> Double? { (self[key] as? NSNumber)?.doubleValue }
    func bool(_ key: String) -> Bool { (self[key] as? NSNumber)?.boolValue ?? false }
    func object(_ key: String) -> JSON? { self[key] as? JSON }
    func objects(_ key: String) -> [JSON] { self[key] as? [JSON] ?? [] }
    /// A longitude and latitude pair.
    func point(_ key: String) -> [Double]? {
        guard let values = self[key] as? [NSNumber], values.count >= 2 else { return nil }
        return [values[0].doubleValue, values[1].doubleValue]
    }
}
