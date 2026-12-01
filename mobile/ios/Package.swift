// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "LanlewaPolicy",
    platforms: [.macOS(.v12), .iOS(.v15)],
    products: [.library(name: "LanlewaPolicy", targets: ["LanlewaPolicy"])],
    targets: [
        .target(name: "LanlewaPolicy"),
        .testTarget(name: "LanlewaPolicyTests", dependencies: ["LanlewaPolicy"])
    ]
)
