import Foundation
import Testing

@testable import ActivityCore

@Suite("Claude desktop sessions")
struct ClaudeDesktopSessionsTests {
    let a = "11111111-1111-4111-8111-111111111111"
    let b = "22222222-2222-4222-8222-222222222222"

    /// Lays files out the way the desktop app does: `<root>/<account>/<org>/local_<id>.json`.
    func write(_ root: URL, _ name: String, _ object: [String: Any]) throws {
        let dir = root.appending(path: "acct/org", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try JSONSerialization.data(withJSONObject: object).write(to: dir.appending(path: name))
    }

    @Test func `the session focused last is the one on screen`() throws {
        let root = TestSupport.tempDir("claude")
        try write(root, "local_1.json", ["cliSessionId": a, "cwd": "/w/one", "lastFocusedAt": 1000, "title": "secret"])
        try write(root, "local_2.json", ["cliSessionId": b.uppercased(), "cwd": "/w/two", "lastFocusedAt": 2000])
        try write(root, "local_3.json", ["cliSessionId": a, "cwd": "/w/never"])  // never focused
        #expect(ClaudeDesktopSessions(root: root).focused() == ClaudeDesktopSession(sessionID: b, cwd: "/w/two"))
    }

    @Test func `switching sessions is picked up on the next call`() throws {
        let root = TestSupport.tempDir("claude")
        let sessions = ClaudeDesktopSessions(root: root)
        try write(root, "local_1.json", ["cliSessionId": a, "cwd": "/w/one", "lastFocusedAt": 1000])
        try write(root, "local_2.json", ["cliSessionId": b, "cwd": "/w/two", "lastFocusedAt": 2000])
        #expect(sessions.focused()?.sessionID == b)
        // A later write gets a later mtime; force it so the test does not depend on clock resolution.
        try write(root, "local_1.json", ["cliSessionId": a, "cwd": "/w/one", "lastFocusedAt": 3000])
        let file = root.appending(path: "acct/org/local_1.json")
        try FileManager.default.setAttributes([.modificationDate: Date().addingTimeInterval(60)], ofItemAtPath: file.path)
        #expect(sessions.focused()?.sessionID == a)
        try FileManager.default.removeItem(at: file)
        #expect(sessions.focused()?.sessionID == b)
    }

    @Test func `worktree path stands in for a missing cwd`() throws {
        let root = TestSupport.tempDir("claude")
        try write(root, "local_1.json", ["cliSessionId": a, "worktreePath": "/w/tree", "lastFocusedAt": 1])
        #expect(ClaudeDesktopSessions(root: root).focused()?.cwd == "/w/tree")
    }

    @Test func `an unknown format gives no session, never a wrong one`() throws {
        let root = TestSupport.tempDir("claude")
        try write(root, "local_1.json", ["cliSessionId": "not-a-uuid", "cwd": "/w/one", "lastFocusedAt": 9])
        #expect(ClaudeDesktopSessions(root: root).focused() == nil)

        let other = TestSupport.tempDir("claude")
        try write(other, "local_1.json", ["cliSessionId": a, "lastFocusedAt": 9])  // no folder
        try write(other, "other.json", ["cliSessionId": b, "cwd": "/w", "lastFocusedAt": 99])  // not a session file
        #expect(ClaudeDesktopSessions(root: other).focused() == nil)

        #expect(ClaudeDesktopSessions(root: other.appending(path: "missing")).focused() == nil)
    }
}
