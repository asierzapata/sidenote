import Foundation
import Testing

@testable import ActivityCore

@Suite("Contract encoding")
struct ContractTests {
    /// The first ```json block of docs/activity.md is THE contract. Encode the model and compare.
    @Test func `encoded batch equals the JSON in docs/activity.md`() throws {
        var root = URL(fileURLWithPath: #filePath)
        for _ in 0..<5 { root.deleteLastPathComponent() }
        let doc = try String(contentsOf: root.appending(path: "docs/activity.md"), encoding: .utf8)
        let start = try #require(doc.range(of: "```json\n"))
        let end = try #require(doc.range(of: "\n```", range: start.upperBound..<doc.endIndex))
        let golden = try JSONSerialization.jsonObject(with: Data(doc[start.upperBound..<end.lowerBound].utf8)) as! NSDictionary

        let key = "edpuzzle-web/edpuzzle-web-search-ranking@stack:search-v2"
        let thread = ThreadInfo(
            key: key, repo: "edpuzzle-web", worktree: "edpuzzle-web-search-ranking",
            branch: "search-ranking-3", stack: "search-v2", rexSession: "search-ranking")
        let event = ActivityEvent(
            id: "01JF…", at: try ActivityEvent.timestampStyle.parse("2026-12-09T09:14:03.120Z"), detail: .focus, thread: key,
            surface: Surface(app: "com.rex.app", category: .terminal, ref: Ref(type: .rexBlock, id: "block:01a2…")))

        let body = "{\"threads\":[\(try Wire.encode(thread))],\"events\":[\(try Wire.encode(event))]}"
        let produced = try JSONSerialization.jsonObject(with: Data(body.utf8)) as! NSDictionary
        #expect(produced == golden)
    }

    @Test(arguments: [
        (Detail.presence(.paused), "presence", "paused"),
        (.agentState(.waitingPermission), "agent_state", "waiting_permission"),
        (.agentState(.done), "agent_state", "done"),
        (.agentState(.ended), "agent_state", "ended"),
        (.action(.promptSubmitted), "action", "prompt_submitted"),
        (.action(.permissionGranted), "action", "permission_granted"),
        (.trigger(.slack), "trigger", "notification:slack"),
        (.trigger(.other), "trigger", "notification:other"),
    ])
    func `kind and state strings`(detail: Detail, kind: String, state: String) throws {
        let json = try Wire.encode(ActivityEvent(detail: detail))
        let obj = try JSONSerialization.jsonObject(with: Data(json.utf8)) as! [String: Any]
        #expect(obj["kind"] as? String == kind)
        #expect(obj["state"] as? String == state)
        #expect(obj["thread"] is NSNull)  // thread is explicitly null, not absent
    }

    @Test func `focus has no state and round trips`() throws {
        let e = ActivityEvent(detail: .focus, surface: Surface(app: "com.apple.Safari", category: .browser))
        let json = try Wire.encode(e)
        #expect(!json.contains("\"state\""))
        let back = try JSONDecoder().decode(ActivityEvent.self, from: Data(json.utf8))
        #expect(back.detail == .focus && back.surface == e.surface && back.id == e.id)
    }

    @Test func `timestamp is UTC with milliseconds`() throws {
        let json = try Wire.encode(ActivityEvent(at: Date(timeIntervalSince1970: 1_700_000_000.5), detail: .focus))
        #expect(json.contains("\"at\":\"2023-11-14T22:13:20.500Z\""))
    }

    @Test func `event keys are a closed set with no free text`() throws {
        let e = ActivityEvent(
            detail: .agentState(.done), thread: "a/b@c",
            surface: Surface(app: "x", category: .other, ref: Ref(type: .claudeSession, id: "u")), agentSession: "u")
        let obj = try JSONSerialization.jsonObject(with: Data(try Wire.encode(e).utf8)) as! [String: Any]
        #expect(Set(obj.keys) == ["id", "at", "kind", "thread", "surface", "state", "agent_session"])
    }

    @Test func `ulid is 26 crockford chars and sorts by creation`() {
        let ids = (0..<500).map { _ in ULID.generate() }
        #expect(ids.allSatisfy { $0.count == 26 && $0.allSatisfy { "0123456789ABCDEFGHJKMNPQRSTVWXYZ".contains($0) } })
        #expect(ids == ids.sorted())
        #expect(Set(ids).count == ids.count)
    }

    @Test(arguments: [
        ("com.superlogical.rex", AppCategory.terminal), ("com.apple.Terminal", .terminal),
        ("com.apple.Safari", .browser), ("com.google.Chrome", .browser),
        ("com.tinyspeck.slackmacgap", .comms), ("com.apple.mail", .comms), ("com.apple.MobileSMS", .comms),
        ("com.apple.dt.Xcode", .editor), ("com.microsoft.VSCode", .editor), ("dev.zed.Zed", .editor),
        ("com.todesktop.230313mzl4w4u92", .editor), ("com.apple.finder", .other),
    ])
    func `category by bundle id`(bundle: String, expected: AppCategory) {
        #expect(AppCategory.forBundleID(bundle) == expected)
    }

    @Test(arguments: [
        (["notification-center-alert-com.tinyspeck.slackmacgap"], TriggerSource.slack),
        (["com.anthropic.claudefordesktop"], .claude), (["com.apple.mail"], .mail),
        (["com.apple.iCal"], .calendar), (["com.example.other"], .other), ([], .other),
    ])
    func `notification source from identifiers`(ids: [String], expected: TriggerSource) {
        #expect(NotificationClassifier.classify(identifiers: ids) == expected)
    }
}
