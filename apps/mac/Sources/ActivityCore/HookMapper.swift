import Foundation

/// The subset of a Claude Code hook payload we look at. `message` and `prompt` are deliberately
/// not decoded: free text never enters the pipeline.
public struct HookPayload: Sendable {
    public var eventName: String?
    public var sessionID: String?
    public var cwd: String?
    public var notificationType: String?
    /// Only used to classify a Notification when `notification_type` is absent; never stored.
    var mentionsPermission: Bool

    public init(eventName: String?, sessionID: String?, cwd: String?, notificationType: String? = nil, mentionsPermission: Bool = false) {
        self.eventName = eventName
        self.sessionID = sessionID
        self.cwd = cwd
        self.notificationType = notificationType
        self.mentionsPermission = mentionsPermission
    }

    public static func parse(_ data: Data) -> HookPayload? {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        let message = object["message"] as? String
        return HookPayload(
            eventName: object["hook_event_name"] as? String,
            sessionID: object["session_id"] as? String,
            cwd: object["cwd"] as? String,
            notificationType: object["notification_type"] as? String,
            mentionsPermission: message?.localizedCaseInsensitiveContains("permission") ?? false
        )
    }
}

public enum HookMapper {
    /// docs/activity.md: UserPromptSubmit -> action prompt_submitted + agent_state running,
    /// Notification -> agent_state waiting_permission or waiting_input, Stop -> agent_state done,
    /// SessionEnd -> agent_state ended.
    /// Everything else is ignored.
    public static func details(for payload: HookPayload) -> [Detail] {
        switch payload.eventName {
        case "UserPromptSubmit":
            return [.action(.promptSubmitted), .agentState(.running)]
        case "Notification":
            switch payload.notificationType {
            case "permission_prompt": return [.agentState(.waitingPermission)]
            case "idle_prompt", "elicitation_dialog": return [.agentState(.waitingInput)]
            case nil: return [.agentState(payload.mentionsPermission ? .waitingPermission : .waitingInput)]
            default: return []  // auth_success and unknown types are not "waiting on me"
            }
        case "Stop":
            return [.agentState(.done)]
        case "SessionEnd":
            return [.agentState(.ended)]
        default:
            return []
        }
    }

    static func isUUID(_ s: String) -> Bool {
        s.wholeMatch(of: /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/) != nil
    }

    static func isRexBlock(_ s: String) -> Bool {
        s.hasPrefix("block:") && isUUID(String(s.dropFirst(6)))
    }

    /// Full pipeline for one payload: map, resolve the thread, append. Returns the events written.
    @discardableResult
    public static func record(
        _ payload: HookPayload, rexBlock: String?, outbox: Outbox, resolver: ThreadResolver, now: Date = Date()
    ) throws -> [ActivityEvent] {
        let details = details(for: payload)
        guard !details.isEmpty else { return [] }
        let thread = payload.cwd.flatMap { resolver.resolve(cwd: $0) }
        let block = rexBlock.flatMap { isRexBlock($0) ? $0.lowercased() : nil }
        let surface = block.map { Surface(app: AppCategory.rexBundleID, category: .terminal, ref: Ref(type: .rexBlock, id: $0)) }
        let session = payload.sessionID.flatMap { isUUID($0) ? $0.lowercased() : nil }
        let events = details.map {
            ActivityEvent(at: now, detail: $0, thread: thread?.key, surface: surface, agentSession: session)
        }
        try outbox.append(events, threads: thread.map { [$0] } ?? [])
        if let block, let thread { try? outbox.recordBlockThread(blockID: block, threadKey: thread.key) }
        return events
    }
}
