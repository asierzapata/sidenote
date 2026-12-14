import Foundation

public enum RexEvents {
    /// Rex has no "block focused" event: a focus change arrives as
    /// `{"type":"session_event","payload":{"session_id":"session:\u{2026}","event":{"type":"session_view_changed","payload":{"revision":4}}}}`.
    /// Returns the session id when the line is such an event with a revision not seen before.
    public static func viewChangedSession(line: String, revision: inout [String: Int]) -> String? {
        guard let object = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any],
            object["type"] as? String == "session_event",
            let payload = object["payload"] as? [String: Any],
            let sessionID = payload["session_id"] as? String,
            let event = payload["event"] as? [String: Any],
            event["type"] as? String == "session_view_changed"
        else { return nil }
        let rev = ((event["payload"] as? [String: Any])?["revision"] as? Int) ?? 0
        if let seen = revision[sessionID], rev <= seen { return nil }
        revision[sessionID] = rev
        return sessionID
    }
}
