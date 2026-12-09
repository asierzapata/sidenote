import Testing

@testable import ActivityCore

@Suite("Rex events")
struct RexEventsTests {
    // Lines captured from `rex events --all --json` (ids shortened).
    let viewChanged = #"{"type":"session_event","payload":{"session_id":"session:01a2","event":{"type":"session_view_changed","payload":{"revision":4}}}}"#
    let other = #"{"type":"session_event","payload":{"session_id":"session:01a2","event":{"type":"block_event","payload":{"block_id":"block:1","name":"title_changed"}}}}"#
    let client = #"{"type":"client_joined","payload":{"client":{"client_id":"client:1"}}}"#

    @Test func `view change yields the session once per revision`() {
        var seen: [String: Int] = [:]
        #expect(RexEvents.viewChangedSession(line: viewChanged, revision: &seen) == "session:01a2")
        #expect(RexEvents.viewChangedSession(line: viewChanged, revision: &seen) == nil)  // same revision
        #expect(RexEvents.viewChangedSession(line: viewChanged.replacingOccurrences(of: ":4", with: ":5"), revision: &seen) == "session:01a2")
    }

    @Test func `other events and garbage are ignored`() {
        var seen: [String: Int] = [:]
        #expect(RexEvents.viewChangedSession(line: other, revision: &seen) == nil)
        #expect(RexEvents.viewChangedSession(line: client, revision: &seen) == nil)
        #expect(RexEvents.viewChangedSession(line: "not json", revision: &seen) == nil)
    }
}
