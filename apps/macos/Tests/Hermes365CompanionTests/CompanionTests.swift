import Foundation
import XCTest
@testable import Hermes365Companion

final class CompanionTests: XCTestCase {
    func testDecodesLocalDiagnosticsPayload() throws {
        let json = """
        {
          "status": "healthy",
          "serviceVersion": "0.1.0",
          "hermes": { "hermesVersion": "0.23.1", "gatewayReachable": true },
          "tunnel": { "provider": "tailscale", "connected": true, "publicUrl": "https://mac.tailnet.ts.net" },
          "discoveredAgentsCount": { "value": 80, "provenance": "measured" },
          "pendingApprovalsCount": { "value": 1, "provenance": "measured" },
          "activeRunsCount": { "value": 0, "provenance": "measured" }
        }
        """
        let decoded = try JSONDecoder().decode(LocalDiagnostics.self, from: Data(json.utf8))
        XCTAssertEqual(decoded.status, "healthy")
        XCTAssertEqual(decoded.hermes.hermesVersion, "0.23.1")
        XCTAssertEqual(decoded.discoveredAgentsCount.value, 80)
        XCTAssertEqual(decoded.tunnel.provider, "tailscale")
    }

    func testDetectsCustomHermesHomeDirectory() throws {
        let tempDir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let profilesDir = tempDir.appendingPathComponent("profiles/chief-of-staff")
        try FileManager.default.createDirectory(at: profilesDir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: tempDir) }

        let detected = LaunchdServiceController.detectHermesInstallation(customPath: tempDir.path)
        XCTAssertTrue(detected.found)
        XCTAssertEqual(detected.profileCount, 1)
    }

    func testServicePortsDefaultsAndOverrides() {
        let defaults = UserDefaults.standard
        let hadDiag = defaults.object(forKey: "diagPort") != nil
        let hadWorkspace = defaults.object(forKey: "workspacePort") != nil
        defer {
            if !hadDiag { defaults.removeObject(forKey: "diagPort") }
            if !hadWorkspace { defaults.removeObject(forKey: "workspacePort") }
        }
        defaults.removeObject(forKey: "diagPort")
        defaults.removeObject(forKey: "workspacePort")
        XCTAssertEqual(ServicePorts.diagPort, 3979)
        XCTAssertEqual(ServicePorts.workspacePort, 3978)
        XCTAssertEqual(ServicePorts.diagURL.absoluteString, "http://127.0.0.1:3979/local/diagnostics")
        XCTAssertEqual(ServicePorts.workspaceURL.absoluteString, "http://127.0.0.1:3978/app/")

        defaults.set(3981, forKey: "diagPort")
        defaults.set(0, forKey: "workspacePort") // out of range: falls back
        XCTAssertEqual(ServicePorts.diagPort, 3981)
        XCTAssertEqual(ServicePorts.workspacePort, 3978)

        defaults.set(70000, forKey: "diagPort")
        XCTAssertEqual(ServicePorts.diagPort, 3979)
    }

    func testDiagTokenSourcePrecedence() {
        // File token (server-generated) wins over a stale Keychain override.
        XCTAssertEqual(
            LaunchdServiceController.resolveDiagTokenSource(fileToken: " abc123\n", keychainToken: "stale"),
            .file
        )
        // Whitespace-only file contents do not shadow the Keychain token.
        XCTAssertEqual(
            LaunchdServiceController.resolveDiagTokenSource(fileToken: "  \n", keychainToken: "from-keychain"),
            .keychain
        )
        XCTAssertEqual(
            LaunchdServiceController.resolveDiagTokenSource(fileToken: nil, keychainToken: "from-keychain"),
            .keychain
        )
        XCTAssertEqual(
            LaunchdServiceController.resolveDiagTokenSource(fileToken: "", keychainToken: nil),
            .none
        )
        XCTAssertEqual(
            LaunchdServiceController.resolveDiagTokenSource(fileToken: nil, keychainToken: nil),
            .none
        )
    }
}
