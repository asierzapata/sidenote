import ActivityCore
import AppKit
import CoreGraphics
import Observation

enum PauseDuration {
    case minutes(Int)
    case tomorrow

    /// "Until tomorrow" means 06:00 the next morning, so a late-night pause covers the night.
    func end(from now: Date = Date(), calendar: Calendar = .current) -> Date {
        switch self {
        case .minutes(let m): return now.addingTimeInterval(Double(m) * 60)
        case .tomorrow:
            let startOfTomorrow = calendar.startOfDay(for: calendar.date(byAdding: .day, value: 1, to: now) ?? now)
            return calendar.date(byAdding: .hour, value: 6, to: startOfTomorrow) ?? startOfTomorrow
        }
    }
}

@MainActor @Observable
final class Collector {
    static let shared = Collector()

    // Menu state (status only).
    private(set) var effectivePresence: Presence = .active
    private(set) var pausedUntil: Date?
    private(set) var accessibilityGranted = NotificationWatcher.isTrusted
    private(set) var fullDiskAccessGranted = ScreenTimeReader.hasFullDiskAccess()
    private(set) var rexAvailable = RexWatcher.locate() != nil
    private(set) var pending = 0
    private(set) var quarantined = 0
    private(set) var lastUploadAt: String?
    private(set) var lastError: String?
    private(set) var configProblem: String?

    var isPaused: Bool { pausedUntil != nil }
    var menuBarSymbol: String { isPaused ? "pause.circle" : "circle.dotted" }
    var statusLine: String {
        switch effectivePresence {
        case .paused: "Paused" + (pausedUntil.map { " until \($0.formatted(date: .omitted, time: .shortened))" } ?? "")
        case .active: "Collecting"
        case .idle: "Collecting (idle)"
        case .locked: "Collecting (screen locked)"
        case .asleep: "Collecting (asleep)"
        }
    }
    var lastUploadText: String {
        guard let lastUploadAt, let date = try? ActivityEvent.timestampStyle.parse(lastUploadAt) else { return "never" }
        return date.formatted(date: .omitted, time: .standard)
    }

    // Presence inputs. The effective presence is the strongest of them.
    private var isLocked = false
    private var isAsleep = false
    private var isIdle = false
    private static let idleAfter: TimeInterval = 120

    // Focus state.
    private var frontmostBundleID: String?
    private var rexFocus: (focus: RexFocus, thread: ThreadInfo?)?
    private var claudeFocus: (session: ClaudeDesktopSession, thread: ThreadInfo?)?
    private var claudeTask: Task<Void, Never>?

    private let recorder = Recorder()
    private var notificationWatcher: NotificationWatcher?
    private var rexTask: Task<Void, Never>?
    private var rexWatcher: RexWatcher?
    private var rexWindowWatcher: RexWindowWatcher?
    private var rexResolveTask: Task<Void, Never>?
    /// The Rex session on screen, learned from the window title. Nil means unknown (no Accessibility,
    /// no title match): then the most recently changed session is used.
    private var visibleRexSession: String?
    private var started = false

    func start() {
        guard !started else { return }
        started = true
        frontmostBundleID = NSWorkspace.shared.frontmostApplication?.bundleIdentifier
        LoginItem.ensureRegistered()
        observeSystem()
        startNotifications()
        updateRexWatching()
        emitPresenceIfChanged(force: true)  // also emits the first focus

        Task { [weak self] in  // 5 s housekeeping: idle detection, pause expiry, menu status
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(5))
                self?.tick()
            }
        }
        Task { [weak self] in  // 30 s upload
            while !Task.isCancelled {
                await self?.upload()
                try? await Task.sleep(for: .seconds(30))
            }
        }
        Task { [weak self] in  // 5 min Screen Time import (knowledgeC.db)
            while !Task.isCancelled {
                await self?.importScreenTime()
                try? await Task.sleep(for: .seconds(300))
            }
        }
    }

    // MARK: Pause

    func pause(_ duration: PauseDuration) {
        pausedUntil = duration.end()
        emitPresenceIfChanged()
    }

    func resume() {
        pausedUntil = nil
        emitPresenceIfChanged()
    }

    func openAccessibilitySettings() { NotificationWatcher.openSettings() }

    func openFullDiskAccessSettings() {
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles") {
            NSWorkspace.shared.open(url)
        }
    }

    // MARK: Presence

    private func computePresence() -> Presence {
        if pausedUntil != nil { return .paused }
        if isAsleep { return .asleep }
        if isLocked { return .locked }
        if isIdle { return .idle }
        return .active
    }

    /// Emits a `presence` event when the effective presence changes. Coming back to `active`
    /// also re-emits `focus`, because the server resumes attention only at the next focus.
    private func emitPresenceIfChanged(force: Bool = false) {
        let next = computePresence()
        guard force || next != effectivePresence else { return }
        effectivePresence = next
        recorder.record(.presence(next))
        if next == .active { emitFocus() }
    }

    private func tick() {
        if let until = pausedUntil, until <= Date() { pausedUntil = nil }
        let idleSeconds = CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: CGEventType(rawValue: ~0)!)
        isIdle = idleSeconds >= Self.idleAfter
        emitPresenceIfChanged()
        accessibilityGranted = NotificationWatcher.isTrusted
        if accessibilityGranted && notificationWatcher == nil { startNotifications() }
        if accessibilityGranted && rexWindowWatcher == nil && rexRunning { startRexWindowWatching() }
        refreshOutboxStatus()
    }

    private func observeSystem() {
        let workspace = NSWorkspace.shared.notificationCenter
        workspace.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { [weak self] note in
            let bundleID = (note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication)?.bundleIdentifier
            MainActor.assumeIsolated { self?.appActivated(bundleID) }
        }
        workspace.addObserver(forName: NSWorkspace.willSleepNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.isAsleep = true; self?.emitPresenceIfChanged() }
        }
        workspace.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.isAsleep = false; self?.isIdle = false; self?.emitPresenceIfChanged() }
        }
        for name in [NSWorkspace.didLaunchApplicationNotification, NSWorkspace.didTerminateApplicationNotification] {
            workspace.addObserver(forName: name, object: nil, queue: .main) { [weak self] note in
                let bundleID = (note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication)?.bundleIdentifier
                MainActor.assumeIsolated {
                    if bundleID == AppCategory.rexBundleID { self?.updateRexWatching() }
                    if bundleID == NotificationWatcher.notificationCenterBundleID { self?.startNotifications() }
                }
            }
        }
        let distributed = DistributedNotificationCenter.default()
        distributed.addObserver(forName: .init("com.apple.screenIsLocked"), object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.isLocked = true; self?.emitPresenceIfChanged() }
        }
        distributed.addObserver(forName: .init("com.apple.screenIsUnlocked"), object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.isLocked = false; self?.isIdle = false; self?.emitPresenceIfChanged() }
        }
    }

    // MARK: Focus

    private func appActivated(_ bundleID: String?) {
        guard let bundleID, bundleID != Bundle.main.bundleIdentifier else { return }
        frontmostBundleID = bundleID
        claudeTask?.cancel()
        if bundleID == AppCategory.claudeDesktopBundleID {
            watchClaudeDesktop()  // emits once the session on screen is known
        } else if bundleID == AppCategory.rexBundleID, rexWatcher != nil {
            resolveRexSession(force: true)  // emits once the visible session is known
        } else {
            emitFocus()
        }
    }

    /// Emits a `focus` for whatever has the screen now. Only ids are used: bundle id, and for Rex
    /// the block id plus the thread resolved from the block's cwd. No titles, no URLs.
    private func emitFocus() {
        guard effectivePresence == .active, let bundleID = frontmostBundleID else { return }
        let category = AppCategory.forBundleID(bundleID)
        if bundleID == AppCategory.rexBundleID, let rex = rexFocus {
            let surface = Surface(app: bundleID, category: category, ref: Ref(type: .rexBlock, id: rex.focus.blockID))
            recorder.record(.focus, surface: surface, thread: rex.thread)
        } else if bundleID == AppCategory.claudeDesktopBundleID, let claude = claudeFocus {
            let surface = Surface(app: bundleID, category: category, ref: Ref(type: .claudeSession, id: claude.session.sessionID))
            recorder.record(.focus, surface: surface, thread: claude.thread)
        } else {
            recorder.record(.focus, surface: Surface(app: bundleID, category: category))
        }
    }

    // MARK: Rex

    private var rexRunning: Bool {
        !NSRunningApplication.runningApplications(withBundleIdentifier: AppCategory.rexBundleID).isEmpty
    }

    /// Subscribes to Rex events while Rex is running (so the focused block is already known the
    /// moment Rex comes to the front); `focus` events are only emitted while Rex is frontmost.
    private func updateRexWatching() {
        guard let path = RexWatcher.locate() else { rexAvailable = false; return }
        rexAvailable = true
        if rexRunning, rexTask == nil {
            let watcher = RexWatcher(rexPath: path)
            rexWatcher = watcher
            startRexWindowWatching()
            rexTask = Task { [weak self] in
                while !Task.isCancelled {
                    await watcher.run { [weak self] focus in await self?.rexFocused(focus) }
                    try? await Task.sleep(for: .seconds(5))
                }
            }
        } else if !rexRunning {
            rexTask?.cancel()
            rexTask = nil
            rexWatcher = nil
            rexWindowWatcher?.stop()
            rexWindowWatcher = nil
            rexResolveTask?.cancel()
            visibleRexSession = nil
            rexFocus = nil
        }
    }

    private func startRexWindowWatching() {
        guard let app = NSRunningApplication.runningApplications(withBundleIdentifier: AppCategory.rexBundleID).first else { return }
        let watcher = rexWindowWatcher ?? RexWindowWatcher { [weak self] in
            MainActor.assumeIsolated { self?.resolveRexSession(force: false) }
        }
        if watcher.start(pid: app.processIdentifier) { rexWindowWatcher = watcher }
    }

    /// Finds which Rex session is on screen: the focused window's title against the session labels.
    /// The title stays inside this function; the log gets only whether it matched, and the session id.
    private func resolveRexSession(force: Bool) {
        rexResolveTask?.cancel()
        rexResolveTask = Task { [weak self] in
            guard let self, let watcher = rexWatcher else { return }
            var matched: RexSessionInfo?
            if let title = NotificationWatcher.isTrusted ? rexWindowWatcher?.currentTitle() : nil {
                matched = RexSessionMatcher.match(title: title, sessions: await watcher.sessions())
                ActivityLog.write(matched.map { "rex: window matched session \($0.id)" } ?? "rex: window matched no session, using most recent")
            } else {
                ActivityLog.write(NotificationWatcher.isTrusted
                    ? "rex: no focused window, using most recent session"
                    : "rex: Accessibility not granted, using most recent session")
            }
            guard !Task.isCancelled else { return }
            visibleRexSession = matched?.id
            if let matched, var focus = await watcher.focus(of: matched.id), !Task.isCancelled {
                focus.sessionLabel = matched.label
                await rexFocused(focus, force: force, fromView: false)
            } else if force, frontmostBundleID == AppCategory.rexBundleID {
                emitFocus()
            }
        }
    }

    private func rexFocused(_ focus: RexFocus, force: Bool = false, fromView: Bool = true) async {
        if fromView, let visible = visibleRexSession, focus.sessionID != visible { return }  // a session that is not on screen
        var thread: ThreadInfo?
        if let cwd = focus.cwd { thread = await ThreadLookup.resolve(cwd: cwd) }
        if thread == nil, let outbox = recorder.outbox,
            let key = try? outbox.threadKey(forBlock: focus.blockID)
        {
            thread = try? outbox.threadInfo(key: key)  // fallback: where the Claude hook last saw this block
        }
        thread?.rexSession = focus.sessionLabel.isEmpty ? nil : focus.sessionLabel
        let changed = rexFocus?.focus != focus
        rexFocus = (focus, thread)
        if frontmostBundleID == AppCategory.rexBundleID, force || changed { emitFocus() }
    }

    // MARK: Claude desktop

    /// While the Claude desktop app is in front, follows which Claude Code session it shows (1 s
    /// poll of its session files) and emits a `focus` when that changes. The first pass always emits.
    private func watchClaudeDesktop() {
        claudeTask = Task { [weak self] in
            var first = true
            while !Task.isCancelled {
                await self?.claudeSessionTick(force: first)
                first = false
                try? await Task.sleep(for: .seconds(1))
            }
        }
    }

    private func claudeSessionTick(force: Bool) async {
        let session = await ClaudeDesktopLookup.focused()
        guard !Task.isCancelled, frontmostBundleID == AppCategory.claudeDesktopBundleID else { return }
        if session == claudeFocus?.session, !force { return }
        if let session, session != claudeFocus?.session {
            let thread = await ThreadLookup.resolve(cwd: session.cwd)
            guard !Task.isCancelled else { return }
            claudeFocus = (session, thread)
        } else if session == nil {
            claudeFocus = nil
        }
        emitFocus()
    }

    // MARK: Notifications (Accessibility)

    private func startNotifications() {
        accessibilityGranted = NotificationWatcher.isTrusted
        guard accessibilityGranted else { return }
        let watcher = notificationWatcher ?? NotificationWatcher { [weak self] source in
            MainActor.assumeIsolated { self?.triggerArrived(source) }
        }
        if watcher.start() { notificationWatcher = watcher }
    }

    private func triggerArrived(_ source: TriggerSource) {
        guard effectivePresence != .paused else { return }
        recorder.record(.trigger(source))
    }

    // MARK: Screen Time (Full Disk Access)

    private func importScreenTime() async {
        let access = await ScreenTimeLookup.hasAccess()
        fullDiskAccessGranted = access
        guard access, let outbox = recorder.outbox else { return }

        let watermark = (try? outbox.meta("screen_time_watermark")).flatMap(Double.init)
        switch await ScreenTimeLookup.read(sinceCreationDate: watermark) {
        case .success(let batch):
            guard !batch.spans.isEmpty || batch.maxCreationDate != nil else { return }
            do {
                try outbox.appendScreenTime(batch.spans)
                if let maxCreated = batch.maxCreationDate {
                    try outbox.setMeta("screen_time_watermark", String(maxCreated))
                }
                if !batch.spans.isEmpty {
                    ActivityLog.write("screen-time: queued \(batch.spans.count) spans")
                }
            } catch {
                ActivityLog.write("screen-time: outbox append failed: \(error)")
            }
            refreshOutboxStatus()
        case .failure(let error):
            ActivityLog.write("screen-time: read failed: \(error)")
        }
    }

    // MARK: Upload and status

    private func upload() async {
        guard let outbox = recorder.outbox else { return }
        do {
            let config = try Config.load()
            configProblem = nil
            _ = await Uploader(config: config).flush(outbox)
        } catch {
            configProblem = error.description
        }
        refreshOutboxStatus()
    }

    private func refreshOutboxStatus() {
        guard let outbox = recorder.outbox else { lastError = "outbox unavailable"; return }
        let pendingEvents = (try? outbox.pendingCount()) ?? 0
        let pendingST = (try? outbox.pendingScreenTimeCount()) ?? 0
        pending = pendingEvents + pendingST
        let quarantinedEvents = (try? outbox.quarantinedCount()) ?? 0
        let quarantinedST = (try? outbox.quarantinedScreenTimeCount()) ?? 0
        quarantined = quarantinedEvents + quarantinedST
        lastUploadAt = try? outbox.meta("last_upload_at")
        lastError = try? outbox.meta("last_error")
    }
}
