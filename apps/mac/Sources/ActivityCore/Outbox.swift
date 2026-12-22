import Foundation
import SQLite3

public struct PendingEvent: Sendable, Equatable {
    public var seq: Int64
    public var id: String
    public var json: String
    public var threadKey: String?
}

public struct PendingScreenTimeSpan: Sendable, Equatable {
    public var seq: Int64
    public var id: String
    public var json: String
}

public enum OutboxError: Error, CustomStringConvertible {
    case sqlite(code: Int32, message: String)
    public var description: String {
        switch self { case .sqlite(let c, let m): "sqlite \(c): \(m)" }
    }
}

private let SQLITE_TRANSIENT = unsafeBitCast(OpaquePointer(bitPattern: -1), to: sqlite3_destructor_type.self)

/// Durable queue of activity events on SQLite. The hook CLI and the app both append, in separate
/// processes: WAL mode lets them coexist, a busy timeout makes writers wait instead of failing,
/// and every write is one `BEGIN IMMEDIATE` transaction.
///
/// One connection per instance; the lock serializes use of that connection across threads.
public final class Outbox: @unchecked Sendable {
    private var db: OpaquePointer?
    private let lock = NSLock()

    public init(path: URL = Paths.outbox, busyTimeoutMs: Int32 = 5000) throws {
        try FileManager.default.createDirectory(at: path.deletingLastPathComponent(), withIntermediateDirectories: true)
        var handle: OpaquePointer?
        let rc = sqlite3_open_v2(path.path, &handle, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX, nil)
        guard rc == SQLITE_OK, let handle else {
            let message = handle.map { String(cString: sqlite3_errmsg($0)) } ?? "open failed"
            sqlite3_close(handle)
            throw OutboxError.sqlite(code: rc, message: message)
        }
        db = handle
        sqlite3_busy_timeout(handle, busyTimeoutMs)
        try enableWAL(timeoutMs: busyTimeoutMs)
        try exec("PRAGMA synchronous=NORMAL")
        try exec("""
            CREATE TABLE IF NOT EXISTS events (
              seq INTEGER PRIMARY KEY AUTOINCREMENT,
              id TEXT NOT NULL UNIQUE,
              json TEXT NOT NULL,
              thread_key TEXT
            );
            CREATE TABLE IF NOT EXISTS threads (key TEXT PRIMARY KEY, json TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS quarantine (
              seq INTEGER PRIMARY KEY, id TEXT NOT NULL, json TEXT NOT NULL, thread_key TEXT,
              reason TEXT NOT NULL, at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS block_threads (block_id TEXT PRIMARY KEY, thread_key TEXT NOT NULL, at TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS screen_time_spans (
              seq INTEGER PRIMARY KEY AUTOINCREMENT,
              id TEXT NOT NULL UNIQUE,
              json TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS screen_time_quarantine (
              seq INTEGER PRIMARY KEY, id TEXT NOT NULL, json TEXT NOT NULL,
              reason TEXT NOT NULL, at TEXT NOT NULL
            );
            """)
    }

    deinit { sqlite3_close(db) }

    /// Switching a file to WAL needs an exclusive lock, and SQLite returns SQLITE_BUSY at once
    /// rather than calling the busy handler while another connection holds the file: two hooks
    /// opening a brand-new outbox together lost an event that way. The mode is stored in the
    /// file, so retry until it takes, within the same budget as the busy timeout.
    private func enableWAL(timeoutMs: Int32) throws {
        let deadline = Date().addingTimeInterval(Double(timeoutMs) / 1000)
        while true {
            do {
                return try exec("PRAGMA journal_mode=WAL")
            } catch OutboxError.sqlite(let code, _) where code == SQLITE_BUSY && Date() < deadline {
                Thread.sleep(forTimeInterval: 0.005)
            }
        }
    }

    // MARK: Writing

    /// Appends events (and the threads they reference) atomically. A duplicate id is ignored.
    public func append(_ events: [ActivityEvent], threads: [ThreadInfo] = []) throws {
        let encodedThreads = try threads.map { ($0.key, try Wire.encode($0)) }
        let encodedEvents = try events.map { ($0, try Wire.encode($0)) }
        try transaction {
            for (key, json) in encodedThreads {
                try run("INSERT INTO threads(key, json) VALUES(?1, ?2) ON CONFLICT(key) DO UPDATE SET json = excluded.json",
                    [.text(key), .text(json)])
            }
            for (event, json) in encodedEvents {
                try run("INSERT OR IGNORE INTO events(id, json, thread_key) VALUES(?1, ?2, ?3)",
                    [.text(event.id), .text(json), event.thread.map(Value.text) ?? .null])
            }
        }
    }

    /// Deletes rows that were accepted by the server.
    public func delete(seqs: [Int64]) throws {
        try transaction { for seq in seqs { try run("DELETE FROM events WHERE seq = ?1", [.int(seq)]) } }
    }

    /// Moves rows the server rejected out of the queue so they are not retried forever.
    public func quarantine(seqs: [Int64], reason: String) throws {
        let now = Date().formatted(ActivityEvent.timestampStyle)
        try transaction {
            for seq in seqs {
                try run("""
                    INSERT OR REPLACE INTO quarantine(seq, id, json, thread_key, reason, at)
                    SELECT seq, id, json, thread_key, ?2, ?3 FROM events WHERE seq = ?1
                    """, [.int(seq), .text(reason), .text(now)])
                try run("DELETE FROM events WHERE seq = ?1", [.int(seq)])
            }
        }
    }

    public func setMeta(_ key: String, _ value: String?) throws {
        try transaction {
            if let value {
                try run("INSERT INTO meta(key, value) VALUES(?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    [.text(key), .text(value)])
            } else {
                try run("DELETE FROM meta WHERE key = ?1", [.text(key)])
            }
        }
    }

    /// Remembers which thread a Rex block was last seen on (written by the hook, read by the app).
    public func recordBlockThread(blockID: String, threadKey: String) throws {
        try transaction {
            try run("INSERT INTO block_threads(block_id, thread_key, at) VALUES(?1, ?2, ?3) ON CONFLICT(block_id) DO UPDATE SET thread_key = excluded.thread_key, at = excluded.at",
                [.text(blockID), .text(threadKey), .text(Date().formatted(ActivityEvent.timestampStyle))])
        }
    }

    // MARK: Reading

    public func pending(limit: Int) throws -> [PendingEvent] {
        try query("SELECT seq, id, json, thread_key FROM events ORDER BY seq LIMIT ?1", [.int(Int64(limit))]) {
            PendingEvent(seq: $0.int(0), id: $0.text(1) ?? "", json: $0.text(2) ?? "", threadKey: $0.text(3))
        }
    }

    public func threadJSON(keys: [String]) throws -> [String] {
        var out: [String] = []
        for key in keys {
            out += try query("SELECT json FROM threads WHERE key = ?1", [.text(key)]) { $0.text(0) ?? "" }
        }
        return out
    }

    public func pendingCount() throws -> Int { try scalar("SELECT COUNT(*) FROM events") }
    public func quarantinedCount() throws -> Int { try scalar("SELECT COUNT(*) FROM quarantine") }

    // MARK: Screen Time queue

    public func appendScreenTime(_ spans: [ScreenTimeSpan]) throws {
        guard !spans.isEmpty else { return }
        let encoded = try spans.map { ($0.id, try Wire.encode($0)) }
        try transaction {
            for (id, json) in encoded {
                try run("INSERT OR IGNORE INTO screen_time_spans(id, json) VALUES(?1, ?2)", [.text(id), .text(json)])
            }
        }
    }

    public func pendingScreenTime(limit: Int) throws -> [PendingScreenTimeSpan] {
        try query("SELECT seq, id, json FROM screen_time_spans ORDER BY seq LIMIT ?1", [.int(Int64(limit))]) {
            PendingScreenTimeSpan(seq: $0.int(0), id: $0.text(1) ?? "", json: $0.text(2) ?? "")
        }
    }

    public func deleteScreenTime(seqs: [Int64]) throws {
        try transaction { for seq in seqs { try run("DELETE FROM screen_time_spans WHERE seq = ?1", [.int(seq)]) } }
    }

    public func quarantineScreenTime(seqs: [Int64], reason: String) throws {
        let now = Date().formatted(ActivityEvent.timestampStyle)
        try transaction {
            for seq in seqs {
                try run("""
                    INSERT OR REPLACE INTO screen_time_quarantine(seq, id, json, reason, at)
                    SELECT seq, id, json, ?2, ?3 FROM screen_time_spans WHERE seq = ?1
                    """, [.int(seq), .text(reason), .text(now)])
                try run("DELETE FROM screen_time_spans WHERE seq = ?1", [.int(seq)])
            }
        }
    }

    public func pendingScreenTimeCount() throws -> Int { try scalar("SELECT COUNT(*) FROM screen_time_spans") }
    public func quarantinedScreenTimeCount() throws -> Int { try scalar("SELECT COUNT(*) FROM screen_time_quarantine") }

    public func meta(_ key: String) throws -> String? {
        try query("SELECT value FROM meta WHERE key = ?1", [.text(key)]) { $0.text(0) }.first ?? nil
    }

    public func threadKey(forBlock blockID: String) throws -> String? {
        try query("SELECT thread_key FROM block_threads WHERE block_id = ?1", [.text(blockID)]) { $0.text(0) }.first ?? nil
    }

    public func threadInfo(key: String) throws -> ThreadInfo? {
        let json = try threadJSON(keys: [key]).first
        return json.flatMap { try? JSONDecoder().decode(ThreadInfo.self, from: Data($0.utf8)) }
    }

    // MARK: SQLite plumbing

    enum Value { case text(String), int(Int64), null }

    struct Row {
        let stmt: OpaquePointer
        func int(_ i: Int32) -> Int64 { sqlite3_column_int64(stmt, i) }
        func text(_ i: Int32) -> String? { sqlite3_column_text(stmt, i).map { String(cString: $0) } }
    }

    private func error() -> OutboxError {
        OutboxError.sqlite(code: sqlite3_errcode(db), message: String(cString: sqlite3_errmsg(db)))
    }

    private func exec(_ sql: String) throws {
        lock.lock(); defer { lock.unlock() }
        guard sqlite3_exec(db, sql, nil, nil, nil) == SQLITE_OK else { throw error() }
    }

    private func transaction(_ body: () throws -> Void) throws {
        lock.lock(); defer { lock.unlock() }
        guard sqlite3_exec(db, "BEGIN IMMEDIATE", nil, nil, nil) == SQLITE_OK else { throw error() }
        do {
            try body()
            guard sqlite3_exec(db, "COMMIT", nil, nil, nil) == SQLITE_OK else { throw error() }
        } catch {
            sqlite3_exec(db, "ROLLBACK", nil, nil, nil)
            throw error
        }
    }

    // `run`/`query` assume the lock is held (inside `transaction`) or take it themselves when called bare.
    private func bind(_ stmt: OpaquePointer, _ values: [Value]) {
        for (i, v) in values.enumerated() {
            let idx = Int32(i + 1)
            switch v {
            case .text(let s): sqlite3_bind_text(stmt, idx, s, -1, SQLITE_TRANSIENT)
            case .int(let n): sqlite3_bind_int64(stmt, idx, n)
            case .null: sqlite3_bind_null(stmt, idx)
            }
        }
    }

    private func run(_ sql: String, _ values: [Value]) throws {
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else { throw error() }
        defer { sqlite3_finalize(stmt) }
        bind(stmt, values)
        guard sqlite3_step(stmt) == SQLITE_DONE else { throw error() }
    }

    private func query<T>(_ sql: String, _ values: [Value] = [], _ map: (Row) -> T) throws -> [T] {
        lock.lock(); defer { lock.unlock() }
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else { throw error() }
        defer { sqlite3_finalize(stmt) }
        bind(stmt, values)
        var out: [T] = []
        while true {
            let rc = sqlite3_step(stmt)
            if rc == SQLITE_ROW { out.append(map(Row(stmt: stmt))) } else if rc == SQLITE_DONE { break } else { throw error() }
        }
        return out
    }

    private func scalar(_ sql: String) throws -> Int { Int(try query(sql) { $0.int(0) }.first ?? 0) }
}
