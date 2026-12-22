import SwiftUI

/// Status only: no stats, no activity history.
struct MenuView: View {
    let collector: Collector

    var body: some View {
        Text(collector.statusLine)

        if let problem = collector.configProblem {
            Text("Config: \(problem)")
        }
        if !collector.accessibilityGranted {
            Button("Accessibility not granted: no notification triggers") { collector.openAccessibilitySettings() }
        }
        if !collector.fullDiskAccessGranted {
            Button("Full Disk Access not granted: no Screen Time") { collector.openFullDiskAccessSettings() }
        }
        if !collector.rexAvailable {
            Text("Rex CLI not found: Rex blocks tracked as plain focus")
        }

        Divider()
        Text("Outbox: \(collector.pending) pending" + (collector.quarantined > 0 ? ", \(collector.quarantined) quarantined" : ""))
        if let error = collector.lastError {
            Text("Last error: \(error)")
        }
        Text("Last upload: \(collector.lastUploadText)")

        Divider()
        if collector.isPaused {
            Button("Resume") { collector.resume() }
        } else {
            Button("Pause for 30 minutes") { collector.pause(.minutes(30)) }
            Button("Pause for 1 hour") { collector.pause(.minutes(60)) }
            Button("Pause until tomorrow") { collector.pause(.tomorrow) }
        }

        Divider()
        Button("Quit") { NSApplication.shared.terminate(nil) }
            .keyboardShortcut("q")
    }
}
