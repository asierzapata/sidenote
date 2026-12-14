import Foundation
import Testing

@testable import ActivityCore

enum TestSupport {
    static func tempDir(_ name: String = "t") -> URL {
        let url = FileManager.default.temporaryDirectory.appending(path: "activity-\(name)-\(UUID().uuidString)", directoryHint: .isDirectory)
        try! FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    static func tempOutbox() throws -> (Outbox, URL) {
        let dir = tempDir("outbox")
        return (try Outbox(path: dir.appending(path: "outbox.sqlite")), dir)
    }

    /// The built `sidenote-activity` binary (the test target depends on it, so it is up to date).
    static var cliPath: String {
        var package = URL(fileURLWithPath: #filePath)
        for _ in 0..<3 { package.deleteLastPathComponent() }  // Tests/ActivityCoreTests/X.swift -> package root
        let candidates = [
            Bundle.main.bundleURL.deletingLastPathComponent().appending(path: "sidenote-activity").path,
            package.appending(path: ".build/out/Products/Debug/sidenote-activity").path,
            package.appending(path: ".build/debug/sidenote-activity").path,
        ]
        return candidates.first { FileManager.default.isExecutableFile(atPath: $0) } ?? candidates[1]
    }

    @discardableResult
    static func run(_ exe: String, _ args: [String], env: [String: String] = [:], stdin: Data? = nil, cwd: String? = nil) throws -> (status: Int32, out: String) {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: exe)
        p.arguments = args
        p.environment = ProcessInfo.processInfo.environment.merging(env) { $1 }
        if let cwd { p.currentDirectoryURL = URL(fileURLWithPath: cwd) }
        let out = Pipe()
        p.standardOutput = out
        p.standardError = FileHandle.nullDevice
        let input = Pipe()
        p.standardInput = input
        try p.run()
        if let stdin { input.fileHandleForWriting.write(stdin) }
        try? input.fileHandleForWriting.close()
        let data = out.fileHandleForReading.readDataToEndOfFile()
        p.waitUntilExit()
        return (p.terminationStatus, String(decoding: data, as: UTF8.self))
    }

    static func event(_ detail: Detail = .focus, thread: String? = nil) -> ActivityEvent {
        ActivityEvent(detail: detail, thread: thread)
    }
}
