import ActivityCore
import Foundation

/// Writes events to the outbox off the main thread, in order.
nonisolated final class Recorder: Sendable {
    let outbox: Outbox?
    private let queue = DispatchQueue(label: "activity.recorder")

    init() {
        do { outbox = try Outbox() } catch {
            ActivityLog.write("app: cannot open outbox: \(error)")
            outbox = nil
        }
    }

    func record(_ detail: Detail, surface: Surface? = nil, thread: ThreadInfo? = nil, at: Date = Date()) {
        guard let outbox else { return }
        let event = ActivityEvent(at: at, detail: detail, thread: thread?.key, surface: surface)
        queue.async {
            do { try outbox.append([event], threads: thread.map { [$0] } ?? []) } catch {
                ActivityLog.write("app: append failed: \(error)")
            }
        }
    }
}

/// Thread lookups that run git must not block the main actor.
nonisolated enum ThreadLookup {
    static let resolver = ThreadResolver()

    @concurrent
    static func resolve(cwd: String) async -> ThreadInfo? { resolver.resolve(cwd: cwd) }
}

/// Reading the Claude desktop app's session files is disk work: keep it off the main actor.
nonisolated enum ClaudeDesktopLookup {
    static let sessions = ClaudeDesktopSessions()

    @concurrent
    static func focused() async -> ClaudeDesktopSession? { sessions.focused() }
}

/// Reading macOS's Screen Time database (`knowledgeC.db`) is disk work: keep it off the main actor.
nonisolated enum ScreenTimeLookup {
    static let reader = ScreenTimeReader()

    @concurrent
    static func hasAccess() async -> Bool { ScreenTimeReader.hasFullDiskAccess() }

    @concurrent
    static func read(sinceCreationDate: Double?) async -> Result<ScreenTimeBatchResult, any Error> {
        Result { try reader.readSpans(sinceCreationDate: sinceCreationDate) }
    }
}
