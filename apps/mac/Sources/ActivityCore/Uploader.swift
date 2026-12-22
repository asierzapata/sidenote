import Foundation

public enum FlushResult: Sendable, Equatable {
    case nothingToSend
    case uploaded(Int)
    /// The server answered 400 for a batch; it was moved to quarantine.
    case quarantined(count: Int, reason: String)
    case failed(String)
}

/// Posts outbox batches to Sidenote. Rows leave the outbox only after a 2xx, or into quarantine
/// after a 400 (the server will never accept that batch, so retrying forever helps nobody).
public struct Uploader: Sendable {
    public static let maxBatch = 1000
    let config: Config
    let session: URLSession
    let logFile: URL

    public init(config: Config, session: URLSession = .shared, logFile: URL = Paths.logFile) {
        self.config = config
        self.session = session
        self.logFile = logFile
    }

    /// Sends until the outbox is empty or a batch fails. Returns the last notable result.
    public func flush(_ outbox: Outbox, maxBatches: Int = 50) async -> FlushResult {
        var total = 0
        var quarantined: FlushResult?
        for _ in 0..<maxBatches {
            let result = await sendOneBatch(outbox)
            switch result {
            case .nothingToSend:
                let stResult = await flushScreenTime(outbox, maxBatches: maxBatches)
                switch stResult {
                case .nothingToSend:
                    return quarantined ?? (total > 0 ? .uploaded(total) : .nothingToSend)
                case .uploaded(let n):
                    return quarantined ?? .uploaded(total + n)
                case .quarantined:
                    return stResult
                case .failed:
                    return stResult
                }
            case .uploaded(let n): total += n
            case .quarantined: quarantined = result
            case .failed: return result
            }
        }
        return quarantined ?? .uploaded(total)
    }

    public func flushScreenTime(_ outbox: Outbox, maxBatches: Int = 50) async -> FlushResult {
        var total = 0
        var quarantined: FlushResult?
        for _ in 0..<maxBatches {
            let result = await sendOneScreenTimeBatch(outbox)
            switch result {
            case .nothingToSend:
                return quarantined ?? (total > 0 ? .uploaded(total) : .nothingToSend)
            case .uploaded(let n): total += n
            case .quarantined: quarantined = result
            case .failed: return result
            }
        }
        return quarantined ?? .uploaded(total)
    }

    func sendOneScreenTimeBatch(_ outbox: Outbox) async -> FlushResult {
        do {
            let batch = try outbox.pendingScreenTime(limit: Self.maxBatch)
            guard !batch.isEmpty else { return .nothingToSend }
            guard let endpoint = config.screenTimeEndpoint else { return fail(outbox, "bad url in config") }

            let body = "{\"spans\":[\(batch.map(\.json).joined(separator: ","))]}"
            var request = URLRequest(url: endpoint, timeoutInterval: 20)
            request.httpMethod = "POST"
            request.setValue("Bearer \(config.token)", forHTTPHeaderField: "Authorization")
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = Data(body.utf8)

            let (data, response) = try await session.data(for: request)
            guard let http = response as? HTTPURLResponse else { return fail(outbox, "no http response") }
            switch http.statusCode {
            case 200..<300:
                try outbox.deleteScreenTime(seqs: batch.map(\.seq))
                try outbox.setMeta("last_upload_at", Date().formatted(ActivityEvent.timestampStyle))
                try outbox.setMeta("last_error", nil)
                return .uploaded(batch.count)
            case 400:
                let reason = String(String(decoding: data, as: UTF8.self).prefix(500))
                ActivityLog.write("screen-time upload rejected (400), quarantining \(batch.count) spans: \(reason)", file: logFile)
                try outbox.quarantineScreenTime(seqs: batch.map(\.seq), reason: reason)
                try outbox.setMeta("last_error", "server rejected screen-time batch (400): \(reason.prefix(120))")
                return .quarantined(count: batch.count, reason: reason)
            default:
                return fail(outbox, "server returned \(http.statusCode)")
            }
        } catch {
            return fail(outbox, "\(error.localizedDescription)")
        }
    }

    func sendOneBatch(_ outbox: Outbox) async -> FlushResult {
        do {
            let batch = try outbox.pending(limit: Self.maxBatch)
            guard !batch.isEmpty else { return .nothingToSend }
            guard let endpoint = config.eventsEndpoint else { return fail(outbox, "bad url in config") }

            let keys = Array(Set(batch.compactMap(\.threadKey))).sorted()
            let threads = try outbox.threadJSON(keys: keys)
            // The stored JSON is already the contract shape; assemble the body around it verbatim.
            let body = "{\"threads\":[\(threads.joined(separator: ","))],\"events\":[\(batch.map(\.json).joined(separator: ","))]}"

            var request = URLRequest(url: endpoint, timeoutInterval: 20)
            request.httpMethod = "POST"
            request.setValue("Bearer \(config.token)", forHTTPHeaderField: "Authorization")
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = Data(body.utf8)

            let (data, response) = try await session.data(for: request)
            guard let http = response as? HTTPURLResponse else { return fail(outbox, "no http response") }
            switch http.statusCode {
            case 200..<300:
                try outbox.delete(seqs: batch.map(\.seq))
                try outbox.setMeta("last_upload_at", Date().formatted(ActivityEvent.timestampStyle))
                try outbox.setMeta("last_error", nil)
                return .uploaded(batch.count)
            case 400:
                // The server says which item and why. That text is about our own events, so it is safe to log.
                let reason = String(String(decoding: data, as: UTF8.self).prefix(500))
                ActivityLog.write("upload rejected (400), quarantining \(batch.count) events: \(reason)", file: logFile)
                try outbox.quarantine(seqs: batch.map(\.seq), reason: reason)
                try outbox.setMeta("last_error", "server rejected a batch (400): \(reason.prefix(120))")
                return .quarantined(count: batch.count, reason: reason)
            default:
                return fail(outbox, "server returned \(http.statusCode)")
            }
        } catch {
            return fail(outbox, "\(error.localizedDescription)")
        }
    }

    private func fail(_ outbox: Outbox, _ message: String) -> FlushResult {
        ActivityLog.write("upload failed: \(message)", file: logFile)
        try? outbox.setMeta("last_error", message)
        return .failed(message)
    }
}
