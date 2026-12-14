import Foundation
import Testing

@testable import ActivityCore

@Suite("Outbox")
struct OutboxTests {
    @Test func `two connections appending concurrently lose nothing`() throws {
        let (first, dir) = try TestSupport.tempOutbox()
        let second = try Outbox(path: dir.appending(path: "outbox.sqlite"))
        let perWriter = 300
        let group = DispatchGroup()
        for box in [first, second] {
            group.enter()
            Thread.detachNewThread {
                for _ in 0..<perWriter { try! box.append([TestSupport.event()]) }
                group.leave()
            }
        }
        group.wait()
        #expect(try first.pendingCount() == perWriter * 2)
        #expect(try Set(first.pending(limit: 10_000).map(\.id)).count == perWriter * 2)
    }

    @Test func `two hook processes appending concurrently lose nothing`() throws {
        let home = TestSupport.tempDir("home")
        let env = ["SIDENOTE_ACTIVITY_HOME": home.path]
        let payload = Data(#"{"hook_event_name":"Stop","session_id":"3f2b8c1e-1111-4222-8333-444455556666","cwd":"/nonexistent"}"#.utf8)
        let perProcess = 15
        let group = DispatchGroup()
        for _ in 0..<2 {
            group.enter()
            Thread.detachNewThread {
                for _ in 0..<perProcess { _ = try? TestSupport.run(TestSupport.cliPath, ["hook"], env: env, stdin: payload) }
                group.leave()
            }
        }
        group.wait()
        let box = try Outbox(path: home.appending(path: "outbox.sqlite"))
        #expect(try box.pendingCount() == perProcess * 2)
    }

    @Test func `app and hook processes share the same file: duplicate ids are ignored`() throws {
        let (box, _) = try TestSupport.tempOutbox()
        let e = TestSupport.event()
        try box.append([e])
        try box.append([e])
        #expect(try box.pendingCount() == 1)
    }

    @Test func `quarantine moves rows out of the queue`() throws {
        let (box, _) = try TestSupport.tempOutbox()
        try box.append([TestSupport.event(), TestSupport.event()])
        let rows = try box.pending(limit: 10)
        try box.quarantine(seqs: [rows[0].seq], reason: "bad")
        #expect(try box.pendingCount() == 1)
        #expect(try box.quarantinedCount() == 1)
    }
}
