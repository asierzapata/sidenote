import Foundation

// The activity event model. It encodes exactly the JSON in docs/activity.md ("Ingest contract").
// Privacy: there is no free-text field anywhere in this file except `ThreadInfo.rexSession`,
// which is the Rex session name the user writes themselves.

public enum AppCategory: String, Codable, Sendable, CaseIterable {
    case terminal, browser, comms, editor, other
}

public enum RefType: String, Codable, Sendable {
    case rexBlock = "rex_block"
    case claudeSession = "claude_session"
    case pr
}

public struct Ref: Codable, Sendable, Equatable {
    public var type: RefType
    public var id: String
    public init(type: RefType, id: String) {
        self.type = type
        self.id = id
    }
}

public struct Surface: Codable, Sendable, Equatable {
    public var app: String
    public var category: AppCategory
    public var ref: Ref?

    public init(app: String, category: AppCategory, ref: Ref? = nil) {
        self.app = app
        self.category = category
        self.ref = ref
    }

    enum CodingKeys: String, CodingKey { case app, category, ref }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(app, forKey: .app)
        try c.encode(category, forKey: .category)
        try c.encode(ref, forKey: .ref)  // explicit null when absent, as in the contract
    }
}

public enum Presence: String, Codable, Sendable { case active, idle, locked, asleep, paused }
public enum AgentState: String, Codable, Sendable {
    case running
    case waitingInput = "waiting_input"
    case waitingPermission = "waiting_permission"
    case done
    case ended
}
public enum ActionKind: String, Codable, Sendable {
    case promptSubmitted = "prompt_submitted"
    case permissionGranted = "permission_granted"
    case commit
}
public enum TriggerSource: String, Codable, Sendable {
    case slack = "notification:slack"
    case claude = "notification:claude"
    case mail = "notification:mail"
    case calendar = "notification:calendar"
    case other = "notification:other"
}

/// What happened. `kind` and `state` in the JSON are derived from this, so a `presence` event
/// with an `action` state cannot be spelled.
public enum Detail: Sendable, Equatable {
    case focus
    case presence(Presence)
    case agentState(AgentState)
    case action(ActionKind)
    case trigger(TriggerSource)

    var kind: String {
        switch self {
        case .focus: "focus"
        case .presence: "presence"
        case .agentState: "agent_state"
        case .action: "action"
        case .trigger: "trigger"
        }
    }
    var state: String? {
        switch self {
        case .focus: nil
        case .presence(let s): s.rawValue
        case .agentState(let s): s.rawValue
        case .action(let s): s.rawValue
        case .trigger(let s): s.rawValue
        }
    }
}

public struct ActivityEvent: Codable, Sendable, Equatable {
    public var id: String
    public var at: Date
    public var detail: Detail
    public var thread: String?
    public var surface: Surface?
    public var agentSession: String?

    public init(
        id: String = ULID.generate(), at: Date = Date(), detail: Detail,
        thread: String? = nil, surface: Surface? = nil, agentSession: String? = nil
    ) {
        self.id = id
        self.at = at
        self.detail = detail
        self.thread = thread
        self.surface = surface
        self.agentSession = agentSession
    }

    enum CodingKeys: String, CodingKey {
        case id, at, kind, thread, surface, state
        case agentSession = "agent_session"
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(at.formatted(Self.timestampStyle), forKey: .at)
        try c.encode(detail.kind, forKey: .kind)
        try c.encode(thread, forKey: .thread)  // explicit null: "thread key or null"
        try c.encodeIfPresent(surface, forKey: .surface)
        try c.encodeIfPresent(detail.state, forKey: .state)
        try c.encodeIfPresent(agentSession, forKey: .agentSession)
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        let atString = try c.decode(String.self, forKey: .at)
        guard let date = try? Self.timestampStyle.parse(atString) else {
            throw DecodingError.dataCorruptedError(forKey: .at, in: c, debugDescription: "bad timestamp")
        }
        at = date
        thread = try c.decodeIfPresent(String.self, forKey: .thread)
        surface = try c.decodeIfPresent(Surface.self, forKey: .surface)
        agentSession = try c.decodeIfPresent(String.self, forKey: .agentSession)
        let kind = try c.decode(String.self, forKey: .kind)
        let state = try c.decodeIfPresent(String.self, forKey: .state)
        func bad() -> DecodingError {
            .dataCorruptedError(forKey: .state, in: c, debugDescription: "bad state \(state ?? "nil") for \(kind)")
        }
        switch kind {
        case "focus": detail = .focus
        case "presence": guard let s = state.flatMap(Presence.init) else { throw bad() }; detail = .presence(s)
        case "agent_state": guard let s = state.flatMap(AgentState.init) else { throw bad() }; detail = .agentState(s)
        case "action": guard let s = state.flatMap(ActionKind.init) else { throw bad() }; detail = .action(s)
        case "trigger": guard let s = state.flatMap(TriggerSource.init) else { throw bad() }; detail = .trigger(s)
        default: throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "bad kind \(kind)")
        }
    }

    /// UTC RFC 3339 with milliseconds, e.g. 2026-12-09T09:14:03.120Z.
    public static let timestampStyle = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
}

public struct ThreadInfo: Codable, Sendable, Equatable {
    public var key: String
    public var repo: String
    public var worktree: String
    public var branch: String
    public var stack: String?
    public var rexSession: String?

    public init(key: String, repo: String, worktree: String, branch: String, stack: String? = nil, rexSession: String? = nil) {
        self.key = key
        self.repo = repo
        self.worktree = worktree
        self.branch = branch
        self.stack = stack
        self.rexSession = rexSession
    }

    enum CodingKeys: String, CodingKey {
        case key, repo, worktree, branch, stack
        case rexSession = "rex_session"
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(key, forKey: .key)
        try c.encode(repo, forKey: .repo)
        try c.encode(worktree, forKey: .worktree)
        try c.encode(branch, forKey: .branch)
        try c.encode(stack, forKey: .stack)
        try c.encode(rexSession, forKey: .rexSession)
    }
}

public enum Wire {
    /// Deterministic encoder: sorted keys, no escaped slashes.
    public static func encode<T: Encodable>(_ value: T) throws -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return String(decoding: try encoder.encode(value), as: UTF8.self)
    }
}

/// Bundle ids per category. Only the bundle id is ever used: never a window title.
public extension AppCategory {
    static let rexBundleID = "com.superlogical.rex"
    static let claudeDesktopBundleID = "com.anthropic.claudefordesktop"

    static func forBundleID(_ id: String) -> AppCategory {
        switch id {
        case "com.superlogical.rex", "com.apple.Terminal", "com.googlecode.iterm2", "com.mitchellh.ghostty",
            "com.github.wez.wezterm", "org.alacritty", "net.kovidgoyal.kitty", "dev.warp.Warp-Stable":
            return .terminal
        case "com.apple.Safari", "com.apple.SafariTechnologyPreview", "com.google.Chrome", "org.mozilla.firefox",
            "company.thebrowser.Browser", "com.microsoft.edgemac", "com.brave.Browser", "com.vivaldi.Vivaldi",
            "app.zen-browser.zen":
            return .browser
        case "com.tinyspeck.slackmacgap", "com.apple.mail", "com.apple.MobileSMS":
            return .comms
        case "com.apple.dt.Xcode", "com.microsoft.VSCode", "dev.zed.Zed", "com.todesktop.230313mzl4w4u92":
            return .editor
        default:
            return .other
        }
    }
}

/// Classifies a banner from non-text identifiers only (bundle id style strings).
public enum NotificationClassifier {
    public static func classify(identifiers: [String]) -> TriggerSource {
        let joined = identifiers.joined(separator: " ").lowercased()
        if joined.contains("slack") { return .slack }
        if joined.contains("claude") || joined.contains("anthropic") { return .claude }
        if joined.contains("com.apple.mail") { return .mail }
        if joined.contains("com.apple.ical") || joined.contains("calendar") { return .calendar }
        return .other
    }
}
