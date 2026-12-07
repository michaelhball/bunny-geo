import CryptoKit
import Foundation
import JavaScriptCore

struct StudyRequestError: LocalizedError {
    let message: String
    let status: Int
    var errorDescription: String? { message }
}

/// Create and use each engine on one serial queue. Only the bundled rules can issue SQL.
final class StudyEngine {
    let context: JSContext
    private let requestFunction: JSValue

    init(directory: URL, resources: URL) throws {
        let database = try StudyDatabase(directory: directory, resources: resources)
        guard let js = JSContext() else { throw StudyError("Could not start the study engine.") }
        context = js
        // A host function that fails raises the error in the engine, which can catch it.
        func raise(_ error: Error) {
            let current = JSContext.current()
            let exception = JSValue(newErrorFromMessage: error.localizedDescription, in: current)
            exception?.setValue(500, forProperty: "status")
            current?.exception = exception
        }
        let sql: @convention(block) (String, String, [Any]) -> String = { mode, sql, args in
            do {
                let value = try database.query(mode, sql, args)
                if mode == "run" { return "" }
                let json = try JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed])
                return String(decoding: json, as: UTF8.self)
            } catch {
                raise(error)
                return ""
            }
        }
        let migrations: @convention(block) () -> String = {
            do { return try String(contentsOf: resources.appendingPathComponent("migrations.json"), encoding: .utf8) }
            catch { raise(error); return "" }
        }
        let backup: @convention(block) (Double) -> Void = { version in
            do { try database.backup(version: Int(version)) } catch { raise(error) }
        }
        let uuid: @convention(block) () -> String = { UUID().uuidString.lowercased() }
        let zone: @convention(block) () -> String = { TimeZone.autoupdatingCurrent.identifier }
        let hash: @convention(block) (String) -> String = {
            SHA256.hash(data: Data($0.utf8)).map { String(format: "%02x", $0) }.joined()
        }
        js.setObject(sql, forKeyedSubscript: "deviceSql" as NSString)
        js.setObject(uuid, forKeyedSubscript: "deviceUuid" as NSString)
        js.setObject(zone, forKeyedSubscript: "deviceZone" as NSString)
        js.setObject(hash, forKeyedSubscript: "deviceHash" as NSString)
        js.setObject(migrations, forKeyedSubscript: "deviceMigrations" as NSString)
        js.setObject(backup, forKeyedSubscript: "deviceBackup" as NSString)
        let script = resources.appendingPathComponent("study.js")
        js.evaluateScript(try String(contentsOf: script, encoding: .utf8), withSourceURL: script)
        guard js.exception == nil, let fn = js.objectForKeyedSubscript("bunnyStudy")?.forProperty("request"), !fn.isUndefined else {
            throw StudyError(js.exception?.toString() ?? "Could not load the bundled study rules.")
        }
        requestFunction = fn
        // The engine brings the collection up to its schema before it opens it.
        let migration = js.objectForKeyedSubscript("bunnyStudy")?.forProperty("migrate")?.call(withArguments: [])?.toString() ?? ""
        let reply = try JSONSerialization.jsonObject(with: Data(migration.utf8)) as? [String: Any]
        if let error = reply?["error"] as? String { throw StudyError(error) }
        guard reply?["version"] != nil else { throw StudyError("Could not update the saved study collection.") }
    }

    func request(_ route: String, method: String = "GET", body: [String: Any] = [:]) throws -> String {
        guard let url = URLComponents(string: route), url.scheme == nil, url.host == nil,
              url.path.hasPrefix("/api/"), ["GET", "POST", "PATCH"].contains(method) else {
            throw StudyError("Unknown study operation.")
        }
        var query: [String: String] = [:]
        for item in url.queryItems ?? [] { query[item.name] = item.value ?? "" }
        context.exception = nil
        let path = String(url.percentEncodedPath.dropFirst("/api/".count))
        let value = requestFunction.call(withArguments: [path, query, method, body, false])
        if let exception = context.exception {
            let status = Int(exception.forProperty("status")?.toInt32() ?? 0)
            throw StudyRequestError(message: exception.toString(), status: (400...599).contains(status) ? status : 400)
        }
        guard let value, !value.isUndefined, let json = value.toString() else { throw StudyError("The study engine returned no response.") }
        return json
    }
}
