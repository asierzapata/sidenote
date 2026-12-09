import ActivityCore
import Foundation

// sidenote-activity: hook | status | install-hooks --print
//
// `hook` runs inside Claude Code. It must never fail or block it: always exit 0, no network,
// one outbox append, errors go to the log file.

func hook() -> Never {
    // Watchdog: if anything stalls (stdin never closing, a locked database), leave anyway.
    let watchdog = DispatchWorkItem { exit(0) }
    DispatchQueue.global().asyncAfter(deadline: .now() + 1.5, execute: watchdog)

    do {
        let input = FileHandle.standardInput.readDataToEndOfFile()
        guard let payload = HookPayload.parse(input.prefix(1_000_000)) else {
            ActivityLog.write("hook: unreadable payload (\(input.count) bytes)")
            exit(0)
        }
        let outbox = try Outbox(busyTimeoutMs: 1000)
        try HookMapper.record(
            payload,
            rexBlock: ProcessInfo.processInfo.environment["REX_BLOCK"],
            outbox: outbox,
            resolver: ThreadResolver()
        )
    } catch {
        ActivityLog.write("hook: \(error)")
    }
    exit(0)
}

func status() -> Never {
    do {
        let outbox = try Outbox()
        print("outbox: \(try outbox.pendingCount()) pending, \(try outbox.quarantinedCount()) quarantined")
        print("last upload: \(try outbox.meta("last_upload_at") ?? "never")")
        if let error = try outbox.meta("last_error") { print("last error: \(error)") }
    } catch {
        print("status unavailable: \(error)")
        exit(1)
    }
    do {
        let config = try Config.load()
        print("config: \(config.url)")
    } catch {
        print("config: \(error)")
    }
    exit(0)
}

func installHooks(arguments: [String]) -> Never {
    guard arguments.contains("--print") else {
        FileHandle.standardError.write(Data("usage: sidenote-activity install-hooks --print\nPrints the hooks JSON to merge into ~/.claude/settings.json. It never edits that file.\n".utf8))
        exit(2)
    }
    let executable = URL(fileURLWithPath: CommandLine.arguments[0]).standardizedFileURL.path
    let command = "\"\(executable)\" hook"
    func entry() -> [[String: Any]] {
        [["hooks": [["type": "command", "command": command, "timeout": 5]]]]
    }
    let snippet: [String: Any] = [
        "hooks": [
            "SessionStart": entry(), "UserPromptSubmit": entry(), "Notification": entry(), "Stop": entry(), "SessionEnd": entry(),
        ]
    ]
    let data = (try? JSONSerialization.data(withJSONObject: snippet, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])) ?? Data()
    print(String(decoding: data, as: UTF8.self))
    exit(0)
}

let args = Array(CommandLine.arguments.dropFirst())
switch args.first {
case "hook": hook()
case "status": status()
case "install-hooks": installHooks(arguments: args)
default:
    FileHandle.standardError.write(Data("usage: sidenote-activity hook | status | install-hooks --print\n".utf8))
    exit(args.isEmpty ? 0 : 2)
}
