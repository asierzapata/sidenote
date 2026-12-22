import ActivityCore
import Foundation
import SQLite3
import Testing

@Suite("ScreenTime")
struct ScreenTimeTests {
    private func makeKnowledgeDB() throws -> URL {
        let dir = FileManager.default.temporaryDirectory.appending(path: "st-test-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let dbURL = dir.appending(path: "knowledgeC.db")
        var db: OpaquePointer?
        #expect(sqlite3_open(dbURL.path, &db) == SQLITE_OK)
        defer { sqlite3_close(db) }

        let schema = """
            CREATE TABLE ZSOURCE (Z_PK INTEGER PRIMARY KEY, ZDEVICEID TEXT);
            CREATE TABLE ZSYNCPEER (Z_PK INTEGER PRIMARY KEY, ZDEVICEID TEXT, ZMODEL TEXT);
            CREATE TABLE ZSTRUCTUREDMETADATA (
                Z_PK INTEGER PRIMARY KEY,
                Z_DKDIGITALHEALTHMETADATAKEY__WEBDOMAIN TEXT
            );
            CREATE TABLE ZOBJECT (
                Z_PK INTEGER PRIMARY KEY,
                ZUUID TEXT,
                ZSTREAMNAME TEXT,
                ZVALUESTRING TEXT,
                ZSTARTDATE REAL,
                ZENDDATE REAL,
                ZCREATIONDATE REAL,
                ZSOURCE INTEGER,
                ZSTRUCTUREDMETADATA INTEGER
            );
            INSERT INTO ZSOURCE (Z_PK, ZDEVICEID) VALUES (1, NULL), (2, 'dev-iphone'), (3, 'dev-ipad');
            INSERT INTO ZSYNCPEER (Z_PK, ZDEVICEID, ZMODEL) VALUES (1, 'dev-iphone', 'iPhone16,2'), (2, 'dev-ipad', 'iPad14,3');
            INSERT INTO ZSTRUCTUREDMETADATA (Z_PK, Z_DKDIGITALHEALTHMETADATAKEY__WEBDOMAIN)
            VALUES (1, 'https://GitHub.com/org/secret-repo?tab=1'), (2, 'news.ycombinator.com');
            """
        #expect(sqlite3_exec(db, schema, nil, nil, nil) == SQLITE_OK)

        let base = Date().addingTimeInterval(-3600).timeIntervalSinceReferenceDate
        let rows = """
            INSERT INTO ZOBJECT (Z_PK, ZUUID, ZSTREAMNAME, ZVALUESTRING, ZSTARTDATE, ZENDDATE, ZCREATIONDATE, ZSOURCE, ZSTRUCTUREDMETADATA) VALUES
            (1, 'uuid-mac-1', '/app/usage', 'com.apple.Safari', \(base), \(base + 600), \(base + 601), 1, NULL),
            (2, 'uuid-iphone-1', '/app/usage', 'com.apple.MobileSMS', \(base + 100), \(base + 400), \(base + 602), 2, NULL),
            (3, 'uuid-web-1', '/app/webUsage', 'com.apple.Safari', \(base + 50), \(base + 350), \(base + 603), 1, 1),
            (4, 'uuid-ipad-web', '/app/webUsage', 'com.apple.mobilesafari', \(base + 500), \(base + 800), \(base + 604), 3, 2),
            (5, 'uuid-too-long', '/app/usage', 'com.apple.Finder', \(base - 90000), \(base), \(base + 605), 1, NULL);
            """
        #expect(sqlite3_exec(db, rows, nil, nil, nil) == SQLITE_OK)
        return dbURL
    }

    @Test func `reads app and web spans across devices and strips URL paths`() throws {
        let dbURL = try makeKnowledgeDB()
        defer { try? FileManager.default.removeItem(at: dbURL.deletingLastPathComponent()) }

        #expect(ScreenTimeReader.hasFullDiskAccess(dbURL: dbURL))

        let reader = ScreenTimeReader(databaseURL: dbURL)
        let result = try reader.readSpans()
        #expect(result.spans.count == 4)

        let macApp = try #require(result.spans.first { $0.id == "st:uuid-mac-1" })
        #expect(macApp.device == .mac)
        #expect(macApp.kind == .app)
        #expect(macApp.target == "com.apple.Safari")
        #expect(macApp.category == .browser)

        let iphoneApp = try #require(result.spans.first { $0.id == "st:uuid-iphone-1" })
        #expect(iphoneApp.device == .iphone)
        #expect(iphoneApp.deviceModel == "iPhone16,2")
        #expect(iphoneApp.target == "com.apple.MobileSMS")
        #expect(iphoneApp.category == .comms)

        let webSpan = try #require(result.spans.first { $0.id == "st:uuid-web-1" })
        #expect(webSpan.kind == .web)
        #expect(webSpan.target == "github.com")

        let ipadWeb = try #require(result.spans.first { $0.id == "st:uuid-ipad-web" })
        #expect(ipadWeb.device == .ipad)
        #expect(ipadWeb.target == "news.ycombinator.com")

        // Watermark advances so re-reading returns nothing new.
        let again = try reader.readSpans(sinceCreationDate: result.maxCreationDate)
        #expect(again.spans.isEmpty)
    }

    @Test func `extractBareDomain strips paths and rejects invalid hosts`() {
        #expect(ScreenTimeReader.extractBareDomain("https://GitHub.com/user/repo?x=1") == "github.com")
        #expect(ScreenTimeReader.extractBareDomain("docs.rs/tokio") == "docs.rs")
        #expect(ScreenTimeReader.extractBareDomain("localhost") == nil)
        #expect(ScreenTimeReader.extractBareDomain("not a domain") == nil)
    }

    @Test func `outbox queues and deduplicates screen time spans`() throws {
        let dir = FileManager.default.temporaryDirectory.appending(path: "st-outbox-\(UUID().uuidString)", directoryHint: .isDirectory)
        defer { try? FileManager.default.removeItem(at: dir) }
        let outbox = try Outbox(path: dir.appending(path: "outbox.sqlite"))

        let now = Date()
        let span = ScreenTimeSpan(
            id: "st:test-1",
            device: .iphone,
            deviceModel: "iPhone16,2",
            kind: .app,
            target: "com.apple.MobileSMS",
            category: .comms,
            start: now.addingTimeInterval(-300),
            end: now
        )
        try outbox.appendScreenTime([span, span])
        #expect(try outbox.pendingScreenTimeCount() == 1)

        let pending = try outbox.pendingScreenTime(limit: 10)
        #expect(pending.count == 1)
        #expect(pending[0].json.contains("\"device\":\"iphone\""))
        #expect(pending[0].json.contains("\"device_model\":\"iPhone16,2\""))

        try outbox.deleteScreenTime(seqs: pending.map(\.seq))
        #expect(try outbox.pendingScreenTimeCount() == 0)
    }
}
