import Foundation
import XCTest
@testable import Hermes365Companion

final class CompanionTests: XCTestCase {
    func testDecodesLocalDiagnosticsPayload() throws {
        let json = """
        {
          "status": "healthy",
          "serviceVersion": "0.3.0",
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

    func testDecodesLocalApprovalsPayload() throws {
        let json = """
        { "approvals": [{ "id": "a1", "profileSlug": "chief-of-staff", "summary": "Push branch", "riskLevel": "high", "nonce": "n1" }] }
        """
        let decoded = try JSONDecoder().decode(LocalApprovalsResponse.self, from: Data(json.utf8))
        XCTAssertEqual(decoded.approvals.first?.id, "a1")
        XCTAssertEqual(decoded.approvals.first?.profileSlug, "chief-of-staff")
    }

    func testMalformedDiagnosticsPayloadsThrow() {
        // Non-JSON body (e.g. an HTML error page from a foreign service on the port).
        XCTAssertThrowsError(try JSONDecoder().decode(LocalDiagnostics.self, from: Data("not json".utf8)))
        // Missing required fields.
        XCTAssertThrowsError(try JSONDecoder().decode(LocalDiagnostics.self, from: Data("{}".utf8)))
        // Type mismatch: metric value must be numeric, not a string.
        let badType = """
        {
          "status": "healthy", "serviceVersion": "0.3.0",
          "hermes": { "hermesVersion": "0.23.1", "gatewayReachable": true },
          "tunnel": { "provider": "tailscale", "connected": true, "publicUrl": "https://x" },
          "discoveredAgentsCount": { "value": "eighty", "provenance": "measured" },
          "pendingApprovalsCount": { "value": 0, "provenance": "measured" },
          "activeRunsCount": { "value": 0, "provenance": "measured" }
        }
        """
        XCTAssertThrowsError(try JSONDecoder().decode(LocalDiagnostics.self, from: Data(badType.utf8)))
        // Approval item missing its nonce must not decode (decide would fail closed).
        let badApproval = """
        { "approvals": [{ "id": "a1", "profileSlug": "p", "summary": "s", "riskLevel": "low" }] }
        """
        XCTAssertThrowsError(try JSONDecoder().decode(LocalApprovalsResponse.self, from: Data(badApproval.utf8)))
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
