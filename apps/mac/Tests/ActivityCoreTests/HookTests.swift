import Foundation
import Testing

@testable import ActivityCore

@Suite("Claude Code hook")
struct HookTests {
    func payload(_ json: String) -> HookPayload { HookPayload.parse(Data(json.utf8))! }

    @Test(arguments: [
        (#"{"hook_event_name":"SessionStart"}"#, [Detail]()),
        (#"{"hook_event_name":"UserPromptSubmit","prompt":"secret"}"#, [.action(.promptSubmitted), .agentState(.running)]),
        (#"{"hook_event_name":"Notification","notification_type":"permission_prompt"}"#, [.agentState(.waitingPermission)]),
        (#"{"hook_event_name":"Notification","notification_type":"idle_prompt"}"#, [.agentState(.waitingInput)]),
        (#"{"hook_event_name":"Notification","message":"Claude needs your permission to use Bash"}"#, [.agentState(.waitingPermission)]),
        (#"{"hook_event_name":"Notification","message":"Claude is waiting for your input"}"#, [.agentState(.waitingInput)]),
        (#"{"hook_event_name":"Notification","notification_type":"auth_success"}"#, []),
        (#"{"hook_event_name":"Stop"}"#, [.agentState(.done)]),
        (#"{"hook_event_name":"SessionEnd","reason":"prompt_input_exit"}"#, [.agentState(.ended)]),
        (#"{"hook_event_name":"PreToolUse","tool_name":"Bash"}"#, []),
        (#"{"hook_event_name":"SomethingNew"}"#, []),
        (#"{}"#, []),
    ])
    func `event mapping`(json: String, expected: [Detail]) {
        #expect(HookMapper.details(for: payload(json)) == expected)
    }

    @Test func `record writes events with thread, rex block and session, and never the prompt`() throws {
        let (box, _) = try TestSupport.tempOutbox()
        let cwd = FileManager.default.currentDirectoryPath
        let p = payload(#"{"hook_event_name":"UserPromptSubmit","session_id":"3F2B8C1E-1111-4222-8333-444455556666","prompt":"my secret prompt","cwd":"\#(cwd)"}"#)
        let block = "block:01a2129c-f0d6-7242-82c9-aae9a31ae433"
        let events = try HookMapper.record(p, rexBlock: block, outbox: box, resolver: ThreadResolver(cacheTTL: 0))
        #expect(events.count == 2)
        let rows = try box.pending(limit: 10)
        #expect(rows.count == 2)
        #expect(rows.allSatisfy { !$0.json.contains("secret") })
        #expect(rows.allSatisfy { $0.json.contains("\"agent_session\":\"3f2b8c1e-1111-4222-8333-444455556666\"") })
        #expect(rows.allSatisfy { $0.json.contains("\"type\":\"rex_block\"") && $0.json.contains(block) })
    }

    @Test func `malformed rex block and session ids are dropped, not sent`() throws {
        let (box, _) = try TestSupport.tempOutbox()
        _ = try HookMapper.record(payload(#"{"hook_event_name":"Stop","session_id":"not a uuid ../"}"#), rexBlock: "free text", outbox: box, resolver: ThreadResolver())
        let row = try #require(box.pending(limit: 1).first)
        #expect(!row.json.contains("agent_session") && !row.json.contains("surface"))
    }

    @Test(arguments: ["", "garbage", "{", "[1,2,3]", "null", #"{"hook_event_name":42}"#, "\u{0}\u{1}\u{2}"])
    func `garbage stdin exits 0 and writes nothing`(input: String) throws {
        let home = TestSupport.tempDir("home")
        let r = try TestSupport.run(TestSupport.cliPath, ["hook"], env: ["SIDENOTE_ACTIVITY_HOME": home.path], stdin: Data(input.utf8))
        #expect(r.status == 0)
        let box = try Outbox(path: home.appending(path: "outbox.sqlite"))
        #expect(try box.pendingCount() == 0)
    }

    @Test func `hook exits 0 even when the outbox cannot be opened`() throws {
        // SIDENOTE_ACTIVITY_HOME points at a regular file, so the support dir cannot be created.
        let file = TestSupport.tempDir("blocker").appending(path: "file")
        try Data("x".utf8).write(to: file)
        let r = try TestSupport.run(TestSupport.cliPath, ["hook"], env: ["SIDENOTE_ACTIVITY_HOME": file.path], stdin: Data(#"{"hook_event_name":"Stop"}"#.utf8))
        #expect(r.status == 0)
    }

    @Test func `hook end to end is fast and appends`() throws {
        let home = TestSupport.tempDir("home")
        let env = ["SIDENOTE_ACTIVITY_HOME": home.path]
        let input = Data(#"{"hook_event_name":"Stop","session_id":"3f2b8c1e-1111-4222-8333-444455556666","cwd":"\#(FileManager.default.currentDirectoryPath)"}"#.utf8)
        _ = try TestSupport.run(TestSupport.cliPath, ["hook"], env: env, stdin: input)  // warm the disk cache
        let t0 = ContinuousClock.now
        let r = try TestSupport.run(TestSupport.cliPath, ["hook"], env: env, stdin: input)
        let elapsed = ContinuousClock.now - t0
        #expect(r.status == 0)
        #expect(elapsed < .milliseconds(400), "hook took \(elapsed)")  // loose bound for loaded CI; see README for measured time
        #expect(try Outbox(path: home.appending(path: "outbox.sqlite")).pendingCount() == 2)
    }

    @Test func `install-hooks --print prints the snippet and edits nothing`() throws {
        let r = try TestSupport.run(TestSupport.cliPath, ["install-hooks", "--print"])
        #expect(r.status == 0)
        let obj = try JSONSerialization.jsonObject(with: Data(r.out.utf8)) as! [String: Any]
        let hooks = try #require(obj["hooks"] as? [String: Any])
        #expect(Set(hooks.keys) == ["SessionStart", "UserPromptSubmit", "Notification", "Stop", "SessionEnd"])
        #expect(try TestSupport.run(TestSupport.cliPath, ["install-hooks"]).status != 0)
    }

    @Test func `status reports the outbox`() throws {
        let home = TestSupport.tempDir("home")
        let r = try TestSupport.run(TestSupport.cliPath, ["status"], env: ["SIDENOTE_ACTIVITY_HOME": home.path, "SIDENOTE_ACTIVITY_CONFIG": home.appending(path: "none.json").path])
        #expect(r.out.contains("outbox: 0 pending"))
    }
}
