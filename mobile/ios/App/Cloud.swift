import Foundation
import UIKit

extension Notification.Name {
    /// The study collection on screen changed: a sign-in or sign-out opened another one.
    static let studyCollectionChanged = Notification.Name("studyCollectionChanged")
    /// Ratings, schedules or settings from other devices reached the open collection.
    static let studyChangesApplied = Notification.Name("studyChangesApplied")
}

/// Keeps the signed-in account's collection on this phone in step with the server. Signed out,
/// the phone studies a collection of its own, which iOS device backups keep with the app's data.
/// Signing in links that collection to the account: its ratings go to the account once, and from
/// then on the phone studies the account's collection, sending its new ratings and its settings and
/// card changes, and taking what other devices gave the account. Nothing is sent while nothing waits.
@MainActor
final class Cloud {
    static let shared = Cloud()

    /// A collection on this phone. The first lives in the app's data folder; later ones in profiles/.
    struct Profile: Codable {
        var id: String
        var path: String
        /// The account the collection belongs to, or nil for the signed-out collection.
        var account: String?
        /// The last of the collection's ratings the server has.
        var cursor = 0
        /// A linked signed-out collection whose ratings all reached the account.
        var finished = false
        /// Set on the account's own collection only: the last of the account's changes it has taken.
        var pulled: Int?
        var linked = false
        var pullTime: Double?
    }
    private struct Registry: Codable {
        var profiles: [Profile]
        var open: String
    }
    private struct SignIn: Codable {
        let config: Identity.Configuration
        var tokens: Identity.Tokens
        let account: String
        let email: String
    }
    struct ServerError: LocalizedError {
        let status: Int
        let errorDescription: String?
        let retry: Bool
    }

    private static let pullInterval: TimeInterval = 10 * 60
    private let service: StudyService
    private let base: URL
    private var registry: Registry
    private var signIn: SignIn?
    private var syncing: Task<Int, Error>?
    private var uploadSoon: Task<Void, Never>?
    private let session: URLSession

    var signedIn: Bool { signIn != nil }
    var email: String { signIn?.email ?? "" }

    private init(service: StudyService = .shared) {
        self.service = service
        base = service.directory
        session = URLSession(configuration: .ephemeral, delegate: NoRedirects(), delegateQueue: nil)
        Keychain.service = "com.agiantbunny.geo.signin:" + base.lastPathComponent
        let file = base.appendingPathComponent("profiles.json")
        if let data = try? Data(contentsOf: file), let saved = try? JSONDecoder().decode(Registry.self, from: data) {
            registry = saved
        } else {
            let first = Profile(id: UUID().uuidString.lowercased(), path: "")
            registry = Registry(profiles: [first], open: first.id)
        }
        signIn = Keychain.load().flatMap { try? JSONDecoder().decode(SignIn.self, from: $0) }
        // A collection opens only with its own account's sign-in; otherwise the signed-out one opens.
        if open.account != nil && open.account != signIn?.account {
            openSignedOut()
        } else {
            service.use(directory: directory(open))
        }
        persist()
        service.onChange = { [weak self] route, method, body in self?.changed(route, method, body) }
    }

    private var open: Profile { registry.profiles.first { $0.id == registry.open }! }

    private func directory(_ profile: Profile) -> URL {
        profile.path.isEmpty ? base : base.appendingPathComponent(profile.path)
    }

    private func update(_ id: String, _ change: (inout Profile) -> Void) {
        guard let i = registry.profiles.firstIndex(where: { $0.id == id }) else { return }
        change(&registry.profiles[i])
        persist()
    }

    private func persist() {
        guard let data = try? JSONEncoder().encode(registry) else { return }
        try? data.write(to: base.appendingPathComponent("profiles.json"), options: .atomic)
    }

    private func openSignedOut() {
        if let unlinked = registry.profiles.first(where: { $0.account == nil }) {
            registry.open = unlinked.id
        } else {
            let id = UUID().uuidString.lowercased()
            registry.profiles.append(Profile(id: id, path: "profiles/" + id))
            registry.open = id
        }
        persist()
        service.use(directory: directory(open))
    }

    /// Opens the account's collection. The first time, the collection linked at this sign-in becomes it.
    private func openAccount(_ account: String) {
        let own = registry.profiles.filter { $0.account == account }
        guard let chosen = own.last(where: { $0.pulled != nil }) ?? own.last else { return }
        registry.open = chosen.id
        update(chosen.id) {
            $0.pulled = $0.pulled ?? 0
            $0.finished = false
        }
        service.use(directory: directory(open))
    }

    // MARK: Signing in and out

    func signIn(email: String, password: String) async throws {
        let config = try await Identity.configuration()
        let tokens = try await Identity.password(config, email: email, password: password)
        // The study API names the account for these tokens before any collection is linked.
        let (_, response) = try await send("stats", method: "GET", body: nil, token: tokens.id, account: nil)
        guard response.statusCode == 200 else {
            throw Identity.Failure(response.statusCode == 401 || response.statusCode == 403
                ? "Access denied. Verify your invited email and sign in again." : "Could not open your study account. Please try again.")
        }
        guard let account = response.value(forHTTPHeaderField: "X-Bunny-Geo-Account"), !account.isEmpty else {
            throw Identity.Failure("Could not open your study account. Please try again.")
        }
        let saved = SignIn(config: config, tokens: tokens, account: account, email: email)
        try Keychain.save(JSONEncoder().encode(saved))
        // The signed-out collection's ratings now belong to the account. A later sign-out starts afresh.
        if open.account == nil { update(open.id) { $0.account = account } }
        signIn = saved
        openAccount(account)
        NotificationCenter.default.post(name: .studyCollectionChanged, object: nil)
        // The study screen opens without waiting for the account's progress; a failure is retried later.
        Task { _ = try? await sync(pull: true) }
    }

    func signOut() {
        Keychain.clear()
        signIn = nil
        uploadSoon?.cancel()
        openSignedOut()
        NotificationCenter.default.post(name: .studyCollectionChanged, object: nil)
    }

    private func token() async throws -> String {
        guard var current = signIn else { throw Identity.Failure("Sign in to sync with bunnygeo.") }
        if current.tokens.expires > Date().timeIntervalSince1970 + 60 { return current.tokens.id }
        do {
            current.tokens = try await Identity.renew(current.config, current.tokens)
        } catch let failure as Identity.Failure where Identity.ended.contains(failure.code) {
            signOut()
            throw Identity.Failure("Sign in again with your invited account.")
        }
        try Keychain.save(JSONEncoder().encode(current))
        signIn = current
        return current.tokens.id
    }

    // MARK: Requests to the server

    private func send(_ route: String, method: String, body: JSON?, token: String, account: String?) async throws -> (Data, HTTPURLResponse) {
        var request = URLRequest(url: URL(string: route, relativeTo: Identity.api)!)
        request.httpMethod = method
        request.timeoutInterval = 20
        request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let account { request.setValue(account, forHTTPHeaderField: "X-Bunny-Geo-Account") }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw Identity.Failure("Could not reach bunnygeo.") }
        return (data, http)
    }

    private func server(_ route: String, method: String = "POST", body: JSON?) async throws -> JSON {
        guard let account = signIn?.account else { throw Identity.Failure("Sign in to sync with bunnygeo.") }
        let (data, response) = try await send(route, method: method, body: body, token: try await token(), account: account)
        let reply = try? JSONSerialization.jsonObject(with: data)
        guard response.statusCode == 200 else {
            let error = reply as? JSON ?? [:]
            // Only the sign-in gate, or the server refusing the identity itself, ends the sign-in.
            if response.statusCode == 401 || response.statusCode == 403,
               response.value(forHTTPHeaderField: "X-Goog-IAP-Generated-Response") != nil || error.text("signIn") == "rejected" {
                signOut()
                throw Identity.Failure("Sign in again with your invited account.")
            }
            // The server says whether sending the same request again can succeed; a gateway's page is judged by status.
            let retry = error["retry"] as? Bool ?? ![400, 404, 405, 413, 415].contains(response.statusCode)
            throw ServerError(status: response.statusCode, errorDescription: error["error"] as? String ?? "Request failed", retry: retry)
        }
        guard response.value(forHTTPHeaderField: "X-Bunny-Geo-Account") == account, signIn?.account == account else {
            throw Identity.Failure("The signed-in account does not match these saved reviews.")
        }
        if let items = reply as? [Any] { return ["items": items] }
        return reply as? JSON ?? [:]
    }

    // MARK: Syncing

    /// Sends what waits on this phone and, when pull is set, takes the account's changes. Returns the
    /// number of this phone's ratings for which the server kept the schedule another device had given.
    @discardableResult
    func sync(pull: Bool) async throws -> Int {
        if let running = syncing { _ = try? await running.value }
        let task = Task { try await syncNow(pull: pull) }
        syncing = task
        defer { syncing = nil }
        return try await task.value
    }

    private func syncNow(pull: Bool) async throws -> Int {
        guard let account = signIn?.account, open.account == account else { throw Identity.Failure("Sign in to sync.") }
        let own = open.id
        try await sendChanges(own)
        var conflicts = 0
        // Signed-out collections linked to the account go first, each once, then the account's own.
        let profiles = registry.profiles.filter { $0.account == account && !$0.finished }
        for profile in profiles.filter({ $0.pulled == nil }) + profiles.filter({ $0.pulled != nil }) {
            let journal = profile.id == own ? service : StudyService(directory: directory(profile))
            conflicts += try await upload(profile.id, journal: journal, own: profile.id == own)
        }
        if pull { try await pullChanges(own) }
        return conflicts
    }

    private func upload(_ id: String, journal: StudyService, own: Bool) async throws -> Int {
        guard var cursor = registry.profiles.first(where: { $0.id == id })?.cursor else { return 0 }
        if cursor == 0, registry.profiles.first(where: { $0.id == id })?.linked != true {
            var info = try await journal.object("device/profile")
            info["profile"] = id
            let reply = try await server("study/device/link", body: info)
            guard reply.text("profile") == id else { throw Identity.Failure("Unexpected profile acknowledgement.") }
            update(id) { $0.linked = true }
        }
        var conflicts = 0
        while true {
            let page = try await journal.object("device/reviews", body: ["cursor": cursor])
            let events = page.objects("events")
            if events.isEmpty {
                if !own { update(id) { $0.finished = true } }
                return conflicts
            }
            let reply = try await server("study/device/reviews", body: ["profile": id, "events": events])
            let receipts = reply.objects("receipts")
            guard reply.text("profile") == id, receipts.count == events.count else {
                throw Identity.Failure("Incomplete device review acknowledgement.")
            }
            for (event, receipt) in zip(events, receipts) {
                let status = receipt.text("status")
                guard event.text("id") == receipt.text("id"), ["applied", "conflict", "rejected"].contains(status) else {
                    throw Identity.Failure("Unexpected device review acknowledgement.")
                }
                if status == "conflict" { conflicts += 1 }
                // The server can never accept this review. It stays on the phone, apart from the queue.
                if status == "rejected" { setAside(id, event, receipt) }
            }
            let next = page.int("cursor")
            guard next > cursor else { throw Identity.Failure("Invalid device review cursor.") }
            cursor = next
            update(id) { $0.cursor = max($0.cursor, next) }
        }
    }

    private func setAside(_ profile: String, _ event: JSON, _ receipt: JSON) {
        let file = base.appendingPathComponent("set-aside/\(profile)/\(event.text("id")).json")
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? JSONSerialization.data(withJSONObject: ["event": event, "error": receipt.text("error")]).write(to: file, options: .atomic)
    }

    // Takes the account's changes page by page. The phone's game rounds go with each request.
    private func pullChanges(_ id: String) async throws {
        var since = registry.profiles.first { $0.id == id }?.pulled ?? 0
        var changes: JSON
        repeat {
            // The game rounds this phone has: the countries, deserts, mountain ranges, and US states games'.
            let rounds = try await service.object("device/profile")
            changes = try await server("study/device/changes", body: ["profile": id, "since": since, "games": rounds["games"] ?? [],
                                                                       "desertGame": rounds["desertGame"] ?? [], "rangeGame": rounds["rangeGame"] ?? [],
                                                                       "stateGame": rounds["stateGame"] ?? []])
            let uploaded = registry.profiles.first { $0.id == id }?.cursor ?? 0
            _ = try await service.object("device/apply-changes", method: "POST",
                                         body: ["changes": changes, "uploadedThrough": uploaded, "profileChanges": !outbox(id).isEmpty])
            since = changes.int("cursor")
            update(id) { $0.pulled = max($0.pulled ?? 0, since) }
        } while changes.bool("more")
        update(id) { $0.pullTime = Date().timeIntervalSince1970 }
        NotificationCenter.default.post(name: .studyChangesApplied, object: nil)
        // The account's study day starts at 4am in the zone of the device in use.
        let zone = TimeZone.current.identifier
        if changes.object("settings")?.text("timeZone") != zone {
            do { _ = try await server("settings", method: "PATCH", body: ["timeZone": zone]) } catch let e as ServerError where !e.retry {}
        }
    }

    // MARK: Changes waiting to be sent

    // Settings and card changes on the account's collection wait in the outbox, one entry per route
    // with its fields merged, until the server has them.
    private func outboxFile(_ id: String) -> URL { base.appendingPathComponent("outbox/\(id).json") }

    private func outbox(_ id: String) -> [String: JSON] {
        guard let data = try? Data(contentsOf: outboxFile(id)) else { return [:] }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: JSON] ?? [:]
    }

    private func saveOutbox(_ id: String, _ changes: [String: JSON]) {
        let file = outboxFile(id)
        if changes.isEmpty {
            try? FileManager.default.removeItem(at: file)
            return
        }
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? JSONSerialization.data(withJSONObject: changes).write(to: file, options: .atomic)
    }

    // The account refusing a change ends it: the next pull brings the account's value back.
    private func sendChanges(_ id: String) async throws {
        for (route, change) in outbox(id) {
            do { _ = try await server(route, method: "PATCH", body: change) } catch let e as ServerError where !e.retry {}
            // A change made to the same route while this one was sent stays for the next sync.
            var waiting = outbox(id)
            if (waiting[route] as NSDictionary?)?.isEqual(to: change) == true { waiting[route] = nil }
            saveOutbox(id, waiting)
        }
    }

    private func changed(_ route: String, _ method: String, _ body: JSON) {
        guard let account = signIn?.account, open.account == account else { return }
        if method == "PATCH" && (route == "settings" || route.hasPrefix("cards/")) {
            var waiting = outbox(open.id)
            waiting[route] = (waiting[route] ?? [:]).merging(body) { _, new in new }
            saveOutbox(open.id, waiting)
        }
        if route == "study/rate" || method == "PATCH" { scheduleUpload() }
    }

    /// Whether ratings or changes on this phone still have to reach the account.
    func waiting() async -> Bool {
        guard let account = signIn?.account, open.account == account else { return false }
        if !outbox(open.id).isEmpty { return true }
        if registry.profiles.contains(where: { $0.account == account && !$0.finished && $0.pulled == nil }) { return true }
        let pending = try? await service.object("device/pending", body: ["cursor": open.cursor])
        return (pending?.int("count") ?? 0) > 0
    }

    // New ratings go to the account half a minute after the last one, while the app stays open.
    private func scheduleUpload() {
        uploadSoon?.cancel()
        uploadSoon = Task {
            try? await Task.sleep(nanoseconds: 30_000_000_000)
            guard !Task.isCancelled, await waiting() else { return }
            _ = try? await sync(pull: false)
        }
    }

    /// When the app opens: takes other devices' changes behind the open screen, at most every ten minutes.
    func appOpened() {
        guard signedIn, open.account == signIn?.account else { return }
        let last = open.pullTime ?? 0
        guard Date().timeIntervalSince1970 - last > Self.pullInterval else { return }
        Task { _ = try? await sync(pull: true) }
    }

    /// When the app leaves the screen: sends what waits, while iOS gives the app time to finish.
    func appLeft() {
        guard signedIn else { return }
        let background = UIApplication.shared.beginBackgroundTask(withName: "Upload ratings")
        Task {
            if await waiting() { _ = try? await sync(pull: false) }
            UIApplication.shared.endBackgroundTask(background)
        }
    }
}

/// The study API answers every request itself. A redirect means a sign-in page, never an answer.
private final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest) async -> URLRequest? { nil }
}
