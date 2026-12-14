import Testing

@testable import ActivityCore

@Suite("Rex session matcher")
struct RexSessionMatcherTests {
    let foo = RexSessionInfo(id: "session:1", label: "foo")
    let fooBar = RexSessionInfo(id: "session:2", label: "foo-bar")
    let audit = RexSessionInfo(id: "session:3", label: "audit")

    @Test func `exact label`() {
        #expect(RexSessionMatcher.match(title: "audit", sessions: [foo, audit]) == audit)
    }

    @Test func `label contained in the title`() {
        #expect(RexSessionMatcher.match(title: "Shell - audit", sessions: [foo, audit]) == audit)
        #expect(RexSessionMatcher.match(title: "[audit] Shell", sessions: [foo, audit]) == audit)
    }

    @Test func `the longest label wins when one is a prefix of another`() {
        #expect(RexSessionMatcher.match(title: "Shell - foo-bar", sessions: [foo, fooBar]) == fooBar)
        #expect(RexSessionMatcher.match(title: "Shell - foo-bar", sessions: [fooBar, foo]) == fooBar)
        #expect(RexSessionMatcher.match(title: "Shell - foo", sessions: [foo, fooBar]) == foo)
        #expect(RexSessionMatcher.match(title: "foo", sessions: [foo, fooBar]) == foo)
    }

    @Test func `a suffix match beats a label that merely appears in the window name`() {
        let shell = RexSessionInfo(id: "session:4", label: "Shell")
        #expect(RexSessionMatcher.match(title: "Shell - audit", sessions: [shell, audit]) == audit)
    }

    @Test func `no match`() {
        #expect(RexSessionMatcher.match(title: "Rex Settings", sessions: [foo, audit]) == nil)
        #expect(RexSessionMatcher.match(title: "", sessions: [foo]) == nil)
        #expect(RexSessionMatcher.match(title: "anything", sessions: []) == nil)
    }

    @Test func `empty labels never match and identical labels are ambiguous`() {
        let blank = RexSessionInfo(id: "session:5", label: "")
        #expect(RexSessionMatcher.match(title: "Shell - foo", sessions: [blank]) == nil)
        let twin = RexSessionInfo(id: "session:6", label: "foo")
        #expect(RexSessionMatcher.match(title: "Shell - foo", sessions: [foo, twin]) == nil)
    }
}
