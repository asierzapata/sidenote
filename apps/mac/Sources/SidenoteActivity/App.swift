import AppKit
import SwiftUI

@main
struct SidenoteActivityApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate

    var body: some Scene {
        MenuBarExtra {
            MenuView(collector: Collector.shared)
        } label: {
            Image(systemName: Collector.shared.menuBarSymbol)
        }
        .menuBarExtraStyle(.menu)
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        Collector.shared.start()
    }
}
