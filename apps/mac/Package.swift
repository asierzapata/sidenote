// swift-tools-version: 6.2
import PackageDescription

let package = Package(
    name: "SidenoteActivity",
    platforms: [.macOS(.v15)],
    products: [
        .library(name: "ActivityCore", targets: ["ActivityCore"]),
        .executable(name: "sidenote-activity", targets: ["sidenote-activity"]),
        .executable(name: "SidenoteActivity", targets: ["SidenoteActivity"]),
    ],
    targets: [
        // Library: nonisolated by default, callers decide where work runs.
        .target(name: "ActivityCore"),
        .executableTarget(name: "sidenote-activity", dependencies: ["ActivityCore"]),
        // App: UI-facing, main actor by default.
        .executableTarget(
            name: "SidenoteActivity",
            dependencies: ["ActivityCore"],
            swiftSettings: [.defaultIsolation(MainActor.self)]
        ),
        .testTarget(
            name: "ActivityCoreTests",
            dependencies: ["ActivityCore", "sidenote-activity"]
        ),
    ]
)
