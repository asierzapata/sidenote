import ActivityCore
import ServiceManagement

/// Starts the app at login. Without it a reboot silently ends collection until someone reopens
/// the app by hand. Registering is idempotent; failures only go to the log.
enum LoginItem {
    static func ensureRegistered() {
        let service = SMAppService.mainApp
        guard service.status != .enabled else {
            ActivityLog.write("app: login item enabled")
            return
        }
        do {
            try service.register()
            ActivityLog.write("app: registered as login item (\(describe(service.status)))")
        } catch {
            ActivityLog.write("app: login item registration failed: \(error) (\(describe(service.status)))")
        }
    }

    private static func describe(_ status: SMAppService.Status) -> String {
        switch status {
        case .enabled: "enabled"
        case .requiresApproval: "requires approval in System Settings > General > Login Items"
        case .notRegistered: "not registered"
        case .notFound: "not found"
        @unknown default: "unknown"
        }
    }
}
