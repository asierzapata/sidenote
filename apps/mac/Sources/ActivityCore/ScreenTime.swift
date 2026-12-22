import Foundation
import SQLite3

public enum ScreenTimeDevice: String, Codable, Sendable, CaseIterable {
    case mac, iphone, ipad, other

    /// Maps an Apple hardware model string (from `ZSYNCPEER.ZMODEL`) to a device kind.
    /// A nil or empty device ID in `knowledgeC.db` means the local Mac.
    public static func from(model: String?, deviceID: String?) -> ScreenTimeDevice {
        if let model, !model.isEmpty {
            let lower = model.lowercased()
            if lower.hasPrefix("iphone") { return .iphone }
            if lower.hasPrefix("ipad") { return .ipad }
            if lower.hasPrefix("mac") || lower.hasPrefix("imac") { return .mac }
            return .other
        }
        if deviceID == nil || deviceID?.isEmpty == true {
            return .mac
        }
        return .other
    }
}

public enum ScreenTimeSpanKind: String, Codable, Sendable {
    case app, web
}

public struct ScreenTimeSpan: Codable, Sendable, Equatable {
    public var id: String
    public var device: ScreenTimeDevice
    public var deviceModel: String?
    public var kind: ScreenTimeSpanKind
    public var target: String
    public var category: AppCategory
    public var start: Date
    public var end: Date

    public init(
        id: String,
        device: ScreenTimeDevice,
        deviceModel: String? = nil,
        kind: ScreenTimeSpanKind,
        target: String,
        category: AppCategory,
        start: Date,
        end: Date
    ) {
        self.id = id
        self.device = device
        self.deviceModel = deviceModel
        self.kind = kind
        self.target = target
        self.category = category
        self.start = start
        self.end = end
    }

    enum CodingKeys: String, CodingKey {
        case id, device, kind, target, category, start, end
        case deviceModel = "device_model"
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(device, forKey: .device)
        try c.encodeIfPresent(deviceModel, forKey: .deviceModel)
        try c.encode(kind, forKey: .kind)
        try c.encode(target, forKey: .target)
        try c.encode(category, forKey: .category)
        try c.encode(start.formatted(ActivityEvent.timestampStyle), forKey: .start)
        try c.encode(end.formatted(ActivityEvent.timestampStyle), forKey: .end)
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        device = try c.decode(ScreenTimeDevice.self, forKey: .device)
        deviceModel = try c.decodeIfPresent(String.self, forKey: .deviceModel)
        kind = try c.decode(ScreenTimeSpanKind.self, forKey: .kind)
        target = try c.decode(String.self, forKey: .target)
        category = try c.decode(AppCategory.self, forKey: .category)
        let startString = try c.decode(String.self, forKey: .start)
        let endString = try c.decode(String.self, forKey: .end)
        guard let s = try? ActivityEvent.timestampStyle.parse(startString),
              let e = try? ActivityEvent.timestampStyle.parse(endString) else {
            throw DecodingError.dataCorruptedError(forKey: .start, in: c, debugDescription: "bad timestamp")
        }
        start = s
        end = e
    }
}

public struct ScreenTimeBatchResult: Sendable, Equatable {
    public var spans: [ScreenTimeSpan]
    public var maxCreationDate: Double?
}

public enum ScreenTimeError: Error, CustomStringConvertible {
    case permissionDenied(String)
    case sqlite(code: Int32, message: String)

    public var description: String {
        switch self {
        case .permissionDenied(let path): "cannot open \(path) (Full Disk Access required)"
        case .sqlite(let code, let message): "knowledgeC sqlite \(code): \(message)"
        }
    }
}

/// Reads macOS's local Screen Time database (`knowledgeC.db`) read-only.
/// Privacy: only bundle ids, bare website hostnames (no paths/queries), device kind/model,
/// and start/end timestamps are read.
public struct ScreenTimeReader: Sendable {
    public static var defaultDatabaseURL: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appending(path: "Library/Application Support/Knowledge/knowledgeC.db")
    }

    /// Maximum span duration accepted (24 h, matching the server contract).
    private static let maxSpanSeconds: TimeInterval = 24 * 3600

    public let databaseURL: URL

    public init(databaseURL: URL = Self.defaultDatabaseURL) {
        self.databaseURL = databaseURL
    }

    /// Returns true when the process can open `knowledgeC.db` read-only (i.e. Full Disk Access is granted).
    public static func hasFullDiskAccess(dbURL: URL = defaultDatabaseURL) -> Bool {
        var handle: OpaquePointer?
        let rc = sqlite3_open_v2(dbURL.path, &handle, SQLITE_OPEN_READONLY, nil)
        defer { sqlite3_close(handle) }
        guard rc == SQLITE_OK, let handle else { return false }
        var stmt: OpaquePointer?
        let prep = sqlite3_prepare_v2(handle, "SELECT 1 FROM ZOBJECT LIMIT 1", -1, &stmt, nil)
        sqlite3_finalize(stmt)
        return prep == SQLITE_OK
    }

    /// Reads spans whose `ZCREATIONDATE` is strictly greater than `sinceCreationDate` (Core Data
    /// epoch seconds, i.e. `timeIntervalSinceReferenceDate`). Using creation date ensures
    /// late-synced iPhone and iPad rows with older start times are still picked up.
    public func readSpans(sinceCreationDate: Double? = nil, limit: Int = 5000) throws -> ScreenTimeBatchResult {
        var handle: OpaquePointer?
        let rc = sqlite3_open_v2(databaseURL.path, &handle, SQLITE_OPEN_READONLY, nil)
        guard rc == SQLITE_OK, let handle else {
            sqlite3_close(handle)
            throw ScreenTimeError.permissionDenied(databaseURL.path)
        }
        defer { sqlite3_close(handle) }
        sqlite3_busy_timeout(handle, 2000)

        let hasWebDomainColumn = columnExists(in: handle, table: "ZSTRUCTUREDMETADATA", column: "Z_DKDIGITALHEALTHMETADATAKEY__WEBDOMAIN")
        let hasSyncPeerTable = tableExists(in: handle, table: "ZSYNCPEER")

        let modelSelect = hasSyncPeerTable ? "p.ZMODEL" : "NULL"
        let syncPeerJoin = hasSyncPeerTable ? "LEFT JOIN ZSYNCPEER p ON s.ZDEVICEID = p.ZDEVICEID" : ""
        let webDomainSelect = hasWebDomainColumn ? "m.Z_DKDIGITALHEALTHMETADATAKEY__WEBDOMAIN" : "NULL"
        let metadataJoin = hasWebDomainColumn ? "LEFT JOIN ZSTRUCTUREDMETADATA m ON o.ZSTRUCTUREDMETADATA = m.Z_PK" : ""
        let streamFilter = hasWebDomainColumn
            ? "o.ZSTREAMNAME IN ('/app/usage', '/app/webUsage')"
            : "o.ZSTREAMNAME = '/app/usage'"

        let sql = """
            SELECT
                o.Z_PK,
                o.ZUUID,
                o.ZSTREAMNAME,
                o.ZVALUESTRING,
                o.ZSTARTDATE,
                o.ZENDDATE,
                o.ZCREATIONDATE,
                s.ZDEVICEID,
                \(modelSelect),
                \(webDomainSelect)
            FROM ZOBJECT o
            LEFT JOIN ZSOURCE s ON o.ZSOURCE = s.Z_PK
            \(syncPeerJoin)
            \(metadataJoin)
            WHERE \(streamFilter)
              AND o.ZSTARTDATE IS NOT NULL
              AND o.ZENDDATE IS NOT NULL
              AND o.ZENDDATE > o.ZSTARTDATE
              AND (o.ZENDDATE - o.ZSTARTDATE) <= ?1
              AND (?2 IS NULL OR o.ZCREATIONDATE > ?2)
            ORDER BY o.ZCREATIONDATE ASC, o.Z_PK ASC
            LIMIT ?3
            """

        var stmt: OpaquePointer?
        let prep = sqlite3_prepare_v2(handle, sql, -1, &stmt, nil)
        guard prep == SQLITE_OK, let stmt else {
            throw ScreenTimeError.sqlite(code: sqlite3_errcode(handle), message: String(cString: sqlite3_errmsg(handle)))
        }
        defer { sqlite3_finalize(stmt) }

        sqlite3_bind_double(stmt, 1, Self.maxSpanSeconds)
        if let sinceCreationDate {
            sqlite3_bind_double(stmt, 2, sinceCreationDate)
        } else {
            sqlite3_bind_null(stmt, 2)
        }
        sqlite3_bind_int64(stmt, 3, Int64(limit))

        let now = Date()
        let futureLimit = now.addingTimeInterval(10 * 60)
        var spans: [ScreenTimeSpan] = []
        var maxCreation: Double?

        while sqlite3_step(stmt) == SQLITE_ROW {
            let pk = sqlite3_column_int64(stmt, 0)
            let uuid = colText(stmt, 1)
            let stream = colText(stmt, 2) ?? ""
            let valueString = colText(stmt, 3)
            let startRef = sqlite3_column_double(stmt, 4)
            let endRef = sqlite3_column_double(stmt, 5)
            let createdRef = sqlite3_column_type(stmt, 6) == SQLITE_NULL ? nil : sqlite3_column_double(stmt, 6)
            let deviceID = colText(stmt, 7)
            let rawModel = colText(stmt, 8)
            let rawWebDomain = colText(stmt, 9)

            if let createdRef {
                maxCreation = maxCreation.map { max($0, createdRef) } ?? createdRef
            }

            let start = Date(timeIntervalSinceReferenceDate: startRef)
            let end = Date(timeIntervalSinceReferenceDate: endRef)
            guard end > start, end <= futureLimit, end.timeIntervalSince(start) <= Self.maxSpanSeconds else { continue }

            let device = ScreenTimeDevice.from(model: rawModel, deviceID: deviceID)
            let model = Self.sanitizeDeviceModel(rawModel)
            let id = Self.makeSpanID(uuid: uuid, pk: pk, stream: stream)

            if stream == "/app/usage" {
                guard let bundle = valueString, Self.isValidBundleID(bundle) else { continue }
                spans.append(ScreenTimeSpan(
                    id: id,
                    device: device,
                    deviceModel: model,
                    kind: .app,
                    target: bundle,
                    category: AppCategory.forBundleID(bundle),
                    start: start,
                    end: end
                ))
            } else if stream == "/app/webUsage" {
                guard let domain = Self.extractBareDomain(rawWebDomain) else { continue }
                spans.append(ScreenTimeSpan(
                    id: id,
                    device: device,
                    deviceModel: model,
                    kind: .web,
                    target: domain,
                    category: .browser,
                    start: start,
                    end: end
                ))
            }
        }

        return ScreenTimeBatchResult(spans: spans, maxCreationDate: maxCreation)
    }

    // MARK: Validation & sanitization

    static func makeSpanID(uuid: String?, pk: Int64, stream: String) -> String {
        if let uuid, !uuid.isEmpty {
            let cleaned = uuid.filter { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" || $0 == ".") }
            if !cleaned.isEmpty { return "st:\(String(cleaned.prefix(120)))" }
        }
        let kind = stream == "/app/webUsage" ? "web" : "app"
        return "st:\(kind):\(pk)"
    }

    static func sanitizeDeviceModel(_ raw: String?) -> String? {
        guard let raw, !raw.isEmpty else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count <= 64,
              trimmed.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "," || $0 == "." || $0 == "-" || $0 == "_") })
        else { return nil }
        return trimmed
    }

    static func isValidBundleID(_ s: String) -> Bool {
        !s.isEmpty && s.count <= 128 && s.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "." || $0 == "-" || $0 == "_") }
    }

    /// Extracts a bare lowercase hostname from a domain or URL string (never keeps paths or queries).
    public static func extractBareDomain(_ raw: String?) -> String? {
        guard let raw else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }

        let host: String
        if trimmed.contains("://") {
            guard let parsed = URL(string: trimmed)?.host else { return nil }
            host = parsed.lowercased()
        } else {
            let beforeSlash = trimmed.split(separator: "/", maxSplits: 1).first.map(String.init) ?? trimmed
            let beforeQuery = beforeSlash.split(separator: "?", maxSplits: 1).first.map(String.init) ?? beforeSlash
            let beforePort = beforeQuery.split(separator: ":", maxSplits: 1).first.map(String.init) ?? beforeQuery
            host = beforePort.lowercased()
        }

        guard !host.isEmpty, host.count <= 253, host.contains(".") else { return nil }
        let labels = host.split(separator: ".", omittingEmptySubsequences: false)
        let valid = labels.allSatisfy { label in
            !label.isEmpty && label.count <= 63 && !label.hasPrefix("-") && !label.hasSuffix("-")
                && label.allSatisfy { $0.isASCII && ($0.isLowercase || $0.isNumber || $0 == "-") }
        }
        return valid ? host : nil
    }

    // MARK: SQLite helpers

    private func colText(_ stmt: OpaquePointer, _ index: Int32) -> String? {
        sqlite3_column_text(stmt, index).map { String(cString: $0) }
    }

    private func tableExists(in handle: OpaquePointer, table: String) -> Bool {
        var stmt: OpaquePointer?
        let rc = sqlite3_prepare_v2(handle, "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1", -1, &stmt, nil)
        guard rc == SQLITE_OK, let stmt else { return false }
        defer { sqlite3_finalize(stmt) }
        let transient = unsafeBitCast(OpaquePointer(bitPattern: -1), to: sqlite3_destructor_type.self)
        sqlite3_bind_text(stmt, 1, table, -1, transient)
        return sqlite3_step(stmt) == SQLITE_ROW
    }

    private func columnExists(in handle: OpaquePointer, table: String, column: String) -> Bool {
        var stmt: OpaquePointer?
        let rc = sqlite3_prepare_v2(handle, "PRAGMA table_info(\(table))", -1, &stmt, nil)
        guard rc == SQLITE_OK, let stmt else { return false }
        defer { sqlite3_finalize(stmt) }
        while sqlite3_step(stmt) == SQLITE_ROW {
            if let name = colText(stmt, 1), name.caseInsensitiveCompare(column) == .orderedSame {
                return true
            }
        }
        return false
    }
}
