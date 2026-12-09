import Foundation

public struct RexSessionInfo: Sendable, Equatable {
    public var id: String
    public var label: String
    public init(id: String, label: String) { self.id = id; self.label = label }
}

/// Maps a Rex window title to the session it shows. Rex titles look like `<window label> - <session label>`,
/// but the match does not depend on that: exact label, then `... - <label>` suffix, then label contained
/// in the title. Within a tier the longest label wins (so `foo-bar` beats `foo`); equal-length
/// labels of different sessions are ambiguous and match nothing. The title is only ever an input here.
public enum RexSessionMatcher {
    public static func match(title: String, sessions: [RexSessionInfo]) -> RexSessionInfo? {
        let title = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { return nil }
        let tiers: [(RexSessionInfo) -> Bool] = [
            { $0.label == title },
            { title.hasSuffix(" - " + $0.label) || title.hasSuffix(" \u{2014} " + $0.label) },
            { title.contains($0.label) },
        ]
        for matches in tiers {
            let hits = sessions.filter { !$0.label.isEmpty && matches($0) }
            guard let longest = hits.map(\.label.count).max() else { continue }
            let best = hits.filter { $0.label.count == longest }
            return best.count == 1 ? best[0] : nil
        }
        return nil
    }
}
