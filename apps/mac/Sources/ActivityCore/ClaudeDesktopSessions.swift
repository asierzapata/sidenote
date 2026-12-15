import Foundation

/// A Claude Code session of the Claude desktop app: the Claude session uuid (what hooks report as
/// `session_id`) and the folder it works in.
public struct ClaudeDesktopSession: Sendable, Equatable {
    public var sessionID: String
    public var cwd: String
    public init(sessionID: String, cwd: String) { self.sessionID = sessionID; self.cwd = cwd }
}

/// Which Claude Code session the Claude desktop app shows, the way `rex events` tells which block
/// Rex shows. The app keeps one JSON file per session under
/// `~/Library/Application Support/Claude/claude-code-sessions/<account>/<org>/local_<id>.json` and
/// stamps `lastFocusedAt` (ms since epoch) when a session is selected, so the on-screen session is
/// the one with the latest stamp. This is the app's private format: when it changes, `focused()`
/// returns nil and focus falls back to the bare app, never to a wrong thread.
///
/// Privacy: only `cliSessionId`, `cwd`, `worktreePath` and `lastFocusedAt` are decoded. Titles and
/// everything else in the file are never read into memory as values.
public final class ClaudeDesktopSessions: @unchecked Sendable {
    public static var defaultRoot: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appending(path: "Library/Application Support/Claude/claude-code-sessions", directoryHint: .isDirectory)
    }

    private struct Record: Decodable {
        var cliSessionId: String?
        var cwd: String?
        var worktreePath: String?
        var lastFocusedAt: Double?
    }

    private struct Entry { var modified: Date; var record: Record? }

    private let root: URL
    private var cache: [String: Entry] = [:]
    private let lock = NSLock()

    public init(root: URL = ClaudeDesktopSessions.defaultRoot) { self.root = root }

    /// The session selected most recently. Re-reads only files whose modification date changed
    /// since the last call, so polling it costs a directory walk and a few stats.
    public func focused() -> ClaudeDesktopSession? {
        lock.lock()
        defer { lock.unlock() }
        let keys: [URLResourceKey] = [.contentModificationDateKey, .isRegularFileKey]
        guard let walker = FileManager.default.enumerator(at: root, includingPropertiesForKeys: keys) else { return nil }
        var seen = Set<String>()
        for case let url as URL in walker {
            let name = url.lastPathComponent
            guard name.hasPrefix("local_"), name.hasSuffix(".json"),
                let values = try? url.resourceValues(forKeys: Set(keys)), values.isRegularFile == true
            else { continue }
            let modified = values.contentModificationDate ?? .distantPast
            seen.insert(url.path)
            if cache[url.path]?.modified == modified { continue }
            let record = (try? Data(contentsOf: url)).flatMap { try? JSONDecoder().decode(Record.self, from: $0) }
            cache[url.path] = Entry(modified: modified, record: record)
        }
        cache = cache.filter { seen.contains($0.key) }

        let best = cache.values.compactMap(\.record).filter { $0.lastFocusedAt != nil }.max { $0.lastFocusedAt! < $1.lastFocusedAt! }
        guard let best, let id = best.cliSessionId, HookMapper.isUUID(id),
            let cwd = best.cwd ?? best.worktreePath, !cwd.isEmpty
        else { return nil }
        return ClaudeDesktopSession(sessionID: id.lowercased(), cwd: cwd)
    }
}
