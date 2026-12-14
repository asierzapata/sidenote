import Foundation
import Synchronization
import Testing

@testable import ActivityCore

/// The only thing that leaves the system is a request to a stub: URLProtocol answers in-process.
final class StubProtocol: URLProtocol, @unchecked Sendable {
    struct Captured { var request: URLRequest; var body: Data }
    static let handler = Mutex<(@Sendable (URLRequest) -> (Int, String))?>(nil)
    static let captured = Mutex<[Captured]>([])

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        var body = request.httpBody ?? Data()
        if body.isEmpty, let stream = request.httpBodyStream {
            stream.open()
            var buffer = [UInt8](repeating: 0, count: 65536)
            while stream.hasBytesAvailable { let n = stream.read(&buffer, maxLength: buffer.count); if n <= 0 { break }; body.append(buffer, count: n) }
            stream.close()
        }
        Self.captured.withLock { $0.append(Captured(request: request, body: body)) }
        let (status, text) = Self.handler.withLock { $0 }?(request) ?? (500, "no handler")
        let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(text.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}

    static func session() -> URLSession {
        let c = URLSessionConfiguration.ephemeral
        c.protocolClasses = [StubProtocol.self]
        return URLSession(configuration: c)
    }
    static func reset(_ h: @escaping @Sendable (URLRequest) -> (Int, String)) {
        handler.withLock { $0 = h }
        captured.withLock { $0 = [] }
    }
}

@Suite("Uploader", .serialized)
struct UploaderTests {
    let config = Config(url: "https://sidenote.test/", token: "tok")
    /// Never the real log: failing-upload tests would otherwise write into the user's activity.log.
    let logFile = TestSupport.tempDir("log").appending(path: "activity.log")

    func filled(_ n: Int, thread: ThreadInfo? = nil) throws -> Outbox {
        let (box, _) = try TestSupport.tempOutbox()
        try box.append((0..<n).map { _ in TestSupport.event(.focus, thread: thread?.key) }, threads: thread.map { [$0] } ?? [])
        return box
    }

    @Test func `a 2xx deletes the batch, and only then`() async throws {
        let box = try filled(3)
        StubProtocol.reset { _ in (200, #"{"accepted":3,"duplicates":0}"#) }
        let result = await Uploader(config: config, session: StubProtocol.session(), logFile: logFile).flush(box)
        #expect(result == .uploaded(3))
        #expect(try box.pendingCount() == 0)
        #expect(try box.meta("last_upload_at") != nil)
    }

    @Test(arguments: [500, 502, 503, 401, 403, 404, 429])
    func `a non-2xx other than 400 keeps every row`(status: Int) async throws {
        let box = try filled(3)
        StubProtocol.reset { _ in (status, "nope") }
        let result = await Uploader(config: config, session: StubProtocol.session(), logFile: logFile).flush(box)
        guard case .failed = result else { Issue.record("expected failure, got \(result)"); return }
        #expect(try box.pendingCount() == 3)
        #expect(try box.quarantinedCount() == 0)
        #expect(try box.meta("last_error") != nil)
    }

    @Test func `a 400 quarantines the batch with the server's reason and does not retry`() async throws {
        let box = try filled(2)
        StubProtocol.reset { _ in (400, "event 1: unknown state") }
        let result = await Uploader(config: config, session: StubProtocol.session(), logFile: logFile).flush(box)
        #expect(result == .quarantined(count: 2, reason: "event 1: unknown state"))
        #expect(try box.pendingCount() == 0)
        #expect(try box.quarantinedCount() == 2)
        #expect(StubProtocol.captured.withLock { $0.count } == 1)
    }

    @Test func `request shape: url, bearer token, batch of at most 1000 with its threads`() async throws {
        let thread = ThreadInfo(key: "r/w@main", repo: "r", worktree: "w", branch: "main")
        let box = try filled(1001, thread: thread)
        StubProtocol.reset { _ in (200, "{}") }
        let result = await Uploader(config: config, session: StubProtocol.session(), logFile: logFile).flush(box)
        #expect(result == .uploaded(1001))
        let calls = StubProtocol.captured.withLock { $0 }
        #expect(calls.count == 2)
        #expect(calls[0].request.url?.absoluteString == "https://sidenote.test/api/v1/activity/events")
        #expect(calls[0].request.httpMethod == "POST")
        #expect(calls[0].request.value(forHTTPHeaderField: "Authorization") == "Bearer tok")
        let first = try JSONSerialization.jsonObject(with: calls[0].body) as! [String: Any]
        #expect((first["events"] as! [Any]).count == 1000)
        #expect((first["threads"] as! [[String: Any]]).first?["key"] as? String == "r/w@main")
        let second = try JSONSerialization.jsonObject(with: calls[1].body) as! [String: Any]
        #expect((second["events"] as! [Any]).count == 1)
    }

    @Test func `a good batch after a bad one still goes through`() async throws {
        let box = try filled(1)
        StubProtocol.reset { _ in (400, "bad") }
        _ = await Uploader(config: config, session: StubProtocol.session(), logFile: logFile).flush(box)
        try box.append([TestSupport.event()])
        StubProtocol.reset { _ in (200, "{}") }
        let result = await Uploader(config: config, session: StubProtocol.session(), logFile: logFile).flush(box)
        #expect(result == .uploaded(1))
        #expect(try box.pendingCount() == 0)
        #expect(try box.quarantinedCount() == 1)
    }

    @Test func `config loader requires mode 0600`() throws {
        let dir = TestSupport.tempDir("cfg")
        let file = dir.appending(path: "config.json")
        try Data(#"{"url":"http://localhost:3000","token":"abc"}"#.utf8).write(to: file)
        try FileManager.default.setAttributes([.posixPermissions: 0o644], ofItemAtPath: file.path)
        #expect(throws: Config.LoadError.self) { try Config.load(from: file) }
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
        #expect(try Config.load(from: file) == Config(url: "http://localhost:3000", token: "abc"))
    }
}
