import Foundation

public enum Paths {
    /// `SIDENOTE_ACTIVITY_HOME` overrides the support directory (used by tests).
    public static var supportDirectory: URL {
        if let override = ProcessInfo.processInfo.environment["SIDENOTE_ACTIVITY_HOME"], !override.isEmpty {
            return URL(fileURLWithPath: override, isDirectory: true)
        }
        return FileManager.default.homeDirectoryForCurrentUser
            .appending(path: "Library/Application Support/Sidenote Activity", directoryHint: .isDirectory)
    }
    public static var outbox: URL { supportDirectory.appending(path: "outbox.sqlite") }
    public static var logFile: URL { supportDirectory.appending(path: "activity.log") }

    /// `SIDENOTE_ACTIVITY_CONFIG` overrides the config path (used by tests).
    public static var config: URL {
        if let override = ProcessInfo.processInfo.environment["SIDENOTE_ACTIVITY_CONFIG"], !override.isEmpty {
            return URL(fileURLWithPath: override)
        }
        return FileManager.default.homeDirectoryForCurrentUser.appending(path: ".config/sidenote-activity/config.json")
    }
}

/// Append-only log file. Never throws and never blocks on failure: a logger that can crash the
/// caller would defeat the "hook never fails" rule. Messages must not contain user content.
public enum ActivityLog {
    private static let maxBytes = 512 * 1024

    public static func write(_ message: String, file: URL = Paths.logFile) {
        let fm = FileManager.default
        try? fm.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        if let size = (try? fm.attributesOfItem(atPath: file.path)[.size] as? Int), size > maxBytes {
            try? fm.removeItem(at: file)
        }
        let line = "\(Date().formatted(ActivityEvent.timestampStyle)) \(message)\n"
        guard let data = line.data(using: .utf8) else { return }
        if let handle = try? FileHandle(forWritingTo: file) {
            defer { try? handle.close() }
            _ = try? handle.seekToEnd()
            try? handle.write(contentsOf: data)
        } else {
            try? data.write(to: file)
        }
    }
}
