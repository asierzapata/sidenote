import AppKit
import ActivityCore
import ApplicationServices

/// Watches the NotificationCenter process through Accessibility and reports only the source app
/// class of each banner. Privacy rule: this reads the `AXIdentifier` attribute of the banner's
/// elements (non-text, bundle-id style strings) and nothing else. It never reads a title, value,
/// description or any text, and nothing it reads is stored; only the classified source leaves.
final class NotificationWatcher {
    static let notificationCenterBundleID = "com.apple.notificationcenterui"

    private var observer: AXObserver?
    private var appElement: AXUIElement?
    private let onTrigger: (TriggerSource) -> Void

    init(onTrigger: @escaping (TriggerSource) -> Void) { self.onTrigger = onTrigger }

    static var isTrusted: Bool { AXIsProcessTrusted() }

    static func openSettings() {
        NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")!)
    }

    /// Returns false when Accessibility is not granted or the process is not found.
    @discardableResult
    func start() -> Bool {
        stop()
        guard Self.isTrusted,
            let app = NSRunningApplication.runningApplications(withBundleIdentifier: Self.notificationCenterBundleID).first
        else { return false }
        let element = AXUIElementCreateApplication(app.processIdentifier)
        var created: AXObserver?
        let callback: AXObserverCallback = { _, element, _, refcon in
            guard let refcon else { return }
            let watcher = Unmanaged<NotificationWatcher>.fromOpaque(refcon).takeUnretainedValue()
            // Delivered on the main run loop (added below).
            MainActor.assumeIsolated { watcher.handle(element) }
        }
        guard AXObserverCreate(app.processIdentifier, callback, &created) == .success, let created else { return false }
        let refcon = Unmanaged.passUnretained(self).toOpaque()
        for name in [kAXWindowCreatedNotification, kAXCreatedNotification] {
            AXObserverAddNotification(created, element, name as CFString, refcon)
        }
        CFRunLoopAddSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(created), .commonModes)
        observer = created
        appElement = element
        return true
    }

    func stop() {
        if let observer {
            CFRunLoopRemoveSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(observer), .commonModes)
        }
        observer = nil
        appElement = nil
    }

    private func handle(_ element: AXUIElement) {
        var identifiers: [String] = []
        collectIdentifiers(element, depth: 0, into: &identifiers)
        onTrigger(NotificationClassifier.classify(identifiers: identifiers))
    }

    /// Depth-limited walk that reads only `AXIdentifier`.
    private func collectIdentifiers(_ element: AXUIElement, depth: Int, into out: inout [String]) {
        var id: CFTypeRef?
        if AXUIElementCopyAttributeValue(element, kAXIdentifierAttribute as CFString, &id) == .success, let s = id as? String {
            out.append(s)
        }
        guard depth < 6 else { return }
        var children: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, kAXChildrenAttribute as CFString, &children) == .success,
            let list = children as? [AXUIElement]
        else { return }
        for child in list.prefix(20) { collectIdentifiers(child, depth: depth + 1, into: &out) }
    }
}
