import ActivityCore
import Foundation

struct RexFocus: Sendable, Equatable {
    var sessionID: String
    var sessionLabel: String
    var blockID: String
    var cwd: String?
}

/// Follows `rex events --all --json`. Rex has no "block focused" event: a focus change shows up as
/// `session_view_changed {revision}`. We then fetch `session.view` and read the active window's
/// `focused_block_id`, and ask the block for its foreground process cwd.
nonisolated final class RexWatcher: Sendable {
    let rexPath: String

    init(rexPath: String) { self.rexPath = rexPath }

    static func locate() -> String? {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        let candidates = [
            "\(home)/Library/Application Support/com.superlogical.rex/RexServer/Versions/Current/Rex Server.app/Contents/MacOS/rex",
            "/Applications/Rex.app/Contents/MacOS/rex",
            "\(home)/.local/bin/rex", "/opt/homebrew/bin/rex", "/usr/local/bin/rex",
        ]
        return candidates.first { FileManager.default.isExecutableFile(atPath: $0) }
    }

    /// Streams focus changes until cancelled. Returns if the stream ends (Rex quit); the caller restarts it.
    func run(_ onFocus: @Sendable (RexFocus) async -> Void) async {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: rexPath)
        process.arguments = ["--autostart=false", "events", "--all", "--json"]
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = FileHandle.nullDevice
        guard (try? process.run()) != nil else { return }

        await withTaskCancellationHandler {
            var lastBlock: [String: String] = [:]
            var lastRevision: [String: Int] = [:]
            do {
                for try await line in pipe.fileHandleForReading.bytes.lines {
                    guard let sessionID = RexEvents.viewChangedSession(line: line, revision: &lastRevision) else { continue }
                    guard let focus = await focus(of: sessionID), lastBlock[sessionID] != focus.blockID else { continue }
                    lastBlock[sessionID] = focus.blockID
                    await onFocus(focus)
                }
            } catch {}
        } onCancel: {
            if process.isRunning { process.terminate() }
        }
        if process.isRunning { process.terminate() }
    }

    /// All sessions with their labels, from `rex ls --json`.
    func sessions() async -> [RexSessionInfo] {
        guard let list = (await json(["ls", "--json"])) as? [String: Any], let items = list["sessions"] as? [[String: Any]] else { return [] }
        return items.compactMap {
            guard let id = $0["session_id"] as? String, let label = $0["label"] as? String else { return nil }
            return RexSessionInfo(id: id, label: label)
        }
    }

    func focus(of sessionID: String) async -> RexFocus? {
        guard let view = await json(["api", "call", "session.view", "-s", sessionID]) as? [String: Any],
            let activeWindow = view["active_window_id"] as? String,
            let windows = view["windows"] as? [[String: Any]],
            let window = windows.first(where: { $0["window_id"] as? String == activeWindow }),
            let block = window["focused_block_id"] as? String
        else { return nil }
        let label = view["label"] as? String ?? ""
        return RexFocus(sessionID: sessionID, sessionLabel: label, blockID: block, cwd: await cwd(sessionID: sessionID, blockID: block))
    }

    func cwd(sessionID: String, blockID: String) async -> String? {
        if let process = await json(["block", "call", "-s", sessionID, "-b", blockID, "process"]) as? [String: Any],
            let cwd = (process["foreground"] as? [String: Any])?["cwd"] as? String
        {
            return cwd
        }
        if let pwd = await json(["block", "call", "-s", sessionID, "-b", blockID, "pwd"]) as? [String: Any] {
            return (pwd["cwd"] ?? pwd["path"] ?? pwd["pwd"]) as? String
        }
        return nil
    }

    @concurrent
    private func json(_ args: [String]) async -> Any? {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: rexPath)
        process.arguments = ["--autostart=false", "--timeout=3s"] + args
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = FileHandle.nullDevice
        guard (try? process.run()) != nil else { return nil }
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        guard process.terminationStatus == 0 else { return nil }
        return try? JSONSerialization.jsonObject(with: data)
    }
}
