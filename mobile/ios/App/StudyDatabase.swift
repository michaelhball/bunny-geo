import Foundation
import SQLite3

struct StudyError: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

final class StudyDatabase {
    private let handle: OpaquePointer
    private let file: URL
    private let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

    init(directory: URL, resources: URL) throws {
        let files = FileManager.default
        try files.createDirectory(at: directory, withIntermediateDirectories: true)
        let file = directory.appendingPathComponent("study.sqlite")
        if !files.fileExists(atPath: file.path) {
            let temporary = directory.appendingPathComponent(UUID().uuidString)
            defer { try? files.removeItem(at: temporary) }
            try files.copyItem(at: resources.appendingPathComponent("collection.db"), to: temporary)
            try files.moveItem(at: temporary, to: file)
        }
        var database: OpaquePointer?
        guard sqlite3_open_v2(file.path, &database, SQLITE_OPEN_READWRITE, nil) == SQLITE_OK, let database else {
            sqlite3_close(database)
            throw StudyError("Could not open the saved study collection.")
        }
        handle = database
        self.file = file
        try execute("PRAGMA foreign_keys=ON")
        // The place catalog the app ships, which the collection reads its places from.
        try execute("ATTACH DATABASE ? AS catalog", [resources.appendingPathComponent("places.db").path])
    }

    deinit { sqlite3_close(handle) }

    /// Copies the collection aside before the engine upgrades it, once for each schema version.
    func backup(version: Int) throws {
        let backup = file.appendingPathExtension("before-v\(version)")
        if FileManager.default.fileExists(atPath: backup.path) { return }
        let temp = file.deletingLastPathComponent().appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: temp) }
        try execute("VACUUM INTO ?", [temp.path])
        try FileManager.default.moveItem(at: temp, to: backup)
    }

    private func execute(_ sql: String, _ args: [Any] = []) throws {
        _ = try query("run", sql, args)
    }

    func query(_ mode: String, _ sql: String, _ args: [Any] = []) throws -> Any {
        var statement: OpaquePointer?
        let prepared = sqlite3_prepare_v2(handle, sql, -1, &statement, nil)
        defer { sqlite3_finalize(statement) }
        guard prepared == SQLITE_OK, let statement else { throw databaseError() }
        for (offset, value) in args.enumerated() {
            let index = Int32(offset + 1)
            let result: Int32
            switch value {
            case is NSNull: result = sqlite3_bind_null(statement, index)
            case let string as String: result = sqlite3_bind_text(statement, index, string, -1, transient)
            case let number as NSNumber: result = sqlite3_bind_double(statement, index, number.doubleValue)
            default: throw StudyError("Unsupported database parameter.")
            }
            guard result == SQLITE_OK else { throw databaseError() }
        }
        var rows: [[String: Any]] = []
        while true {
            switch sqlite3_step(statement) {
            case SQLITE_DONE: return mode == "all" ? rows as Any : NSNull()
            case SQLITE_ROW:
                if mode == "run" { continue }
                var row: [String: Any] = [:]
                for i in 0..<sqlite3_column_count(statement) {
                    let key = String(cString: sqlite3_column_name(statement, i))
                    switch sqlite3_column_type(statement, i) {
                    case SQLITE_INTEGER: row[key] = sqlite3_column_int64(statement, i)
                    case SQLITE_FLOAT: row[key] = sqlite3_column_double(statement, i)
                    case SQLITE_TEXT: row[key] = String(cString: sqlite3_column_text(statement, i))
                    default: row[key] = NSNull()
                    }
                }
                if mode == "get" { return row }
                rows.append(row)
            default: throw databaseError()
            }
        }
    }

    private func databaseError() -> StudyError { StudyError(String(cString: sqlite3_errmsg(handle))) }
}
