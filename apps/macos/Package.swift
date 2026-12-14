// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "Hermes365Companion",
    platforms: [
        .macOS(.v14)
    ],
    products: [
        .executable(name: "Hermes365Companion", targets: ["Hermes365Companion"])
    ],
    targets: [
        .executableTarget(
            name: "Hermes365Companion",
            path: "Sources/Hermes365Companion"
        ),
        .testTarget(
            name: "Hermes365CompanionTests",
            dependencies: ["Hermes365Companion"],
            path: "Tests/Hermes365CompanionTests"
        )
    ]
)
