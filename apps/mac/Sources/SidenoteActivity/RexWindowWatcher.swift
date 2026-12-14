import AppKit
import ApplicationServices

/// Tells the collector when the Rex window in front changes or is retitled, and reads its title
/// through Accessibility. Privacy rule: the title is returned to the caller, which only matches it
/// against session labels in memory. It is never stored, logged or sent.
final class RexWindowWatcher {
    private var observer: AXObserver?
    private var appElement: AXUIElement?
    private let onChange: () -> Void

    init(onChange: @escaping () -> Void) { self.onChange = onChange }

    /// Observes the Rex process. Returns false when Accessibility is missing or Rex is not running.
    @discardableResult
    func start(pid: pid_t) -> Bool {
        stop()
        guard AXIsProcessTrusted() else { return false }
        let element = AXUIElementCreateApplication(pid)
        var created: AXObserver?
        let callback: AXObserverCallback = { _, element, notification, refcon in
            guard let refcon else { return }
            let watcher = Unmanaged<RexWindowWatcher>.fromOpaque(refcon).takeUnretainedValue()
            MainActor.assumeIsolated { watcher.handle(notification as String) }  // main run loop (added below)
        }
        guard AXObserverCreate(pid, callback, &created) == .success, let created else { return false }
        observer = created
        appElement = element
        let refcon = Unmanaged.passUnretained(self).toOpaque()
        for name in [kAXFocusedWindowChangedNotification, kAXMainWindowChangedNotification, kAXTitleChangedNotification] {
            AXObserverAddNotification(created, element, name as CFString, refcon)
        }
        watchFocusedWindowTitle()
        CFRunLoopAddSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(created), .commonModes)
        return true
    }

    func stop() {
        if let observer { CFRunLoopRemoveSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(observer), .commonModes) }
        observer = nil
        appElement = nil
    }

    /// Title of the focused (else main) window, or nil without permission or a window.
    func currentTitle() -> String? {
        guard let window = focusedWindow() else { return nil }
        var title: CFTypeRef?
        guard AXUIElementCopyAttributeValue(window, kAXTitleAttribute as CFString, &title) == .success else { return nil }
        return title as? String
    }

    private func focusedWindow() -> AXUIElement? {
        guard let appElement else { return nil }
        for attribute in [kAXFocusedWindowAttribute, kAXMainWindowAttribute] {
            var value: CFTypeRef?
            if AXUIElementCopyAttributeValue(appElement, attribute as CFString, &value) == .success, let value {
                return (value as! AXUIElement)  // AXUIElement is a CF type; the attribute is documented to hold one
            }
        }
        return nil
    }

    /// Title changes are reported by the window element, so follow whichever window is focused.
    private func watchFocusedWindowTitle() {
        guard let observer, let window = focusedWindow() else { return }
        AXObserverAddNotification(observer, window, kAXTitleChangedNotification as CFString, Unmanaged.passUnretained(self).toOpaque())
    }

    private func handle(_ notification: String) {
        if notification != kAXTitleChangedNotification { watchFocusedWindowTitle() }
        onChange()
    }
}
