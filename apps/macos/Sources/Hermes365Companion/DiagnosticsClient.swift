import Foundation
import UserNotifications

struct TelemetryMetric: Decodable, Sendable {
    let value: Int?
    let provenance: String
}

struct HermesStatusPayload: Decodable, Sendable {
    let hermesVersion: String?
    let gatewayReachable: Bool
}

struct TunnelStatusPayload: Decodable, Sendable {
    let provider: String
    let connected: Bool
    let publicUrl: String?
}

struct LocalApprovalItem: Decodable, Identifiable, Sendable {
    let id: String
    let profileSlug: String
    let summary: String
    let riskLevel: String
    let nonce: String
}

struct LocalApprovalsResponse: Decodable, Sendable {
    let approvals: [LocalApprovalItem]
}

struct LocalDiagnostics: Decodable, Sendable {
    let status: String
    let serviceVersion: String
    let hermes: HermesStatusPayload
    let tunnel: TunnelStatusPayload
    let discoveredAgentsCount: TelemetryMetric
    let pendingApprovalsCount: TelemetryMetric
    let activeRunsCount: TelemetryMetric
}

struct HermesInstallDetection: Sendable {
    let hermesHomePath: String
    let profileCount: Int
    let found: Bool
}

enum LaunchdServiceController {
    static let label = "com.hermes365.integration"

    static func restartIntegrationService() -> Bool {
        let uid = getuid()
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/launchctl")
        process.arguments = ["kickstart", "-k", "gui/\(uid)/\(label)"]
        do {
            try process.run()
            process.waitUntilExit()
            return process.terminationStatus == 0
        } catch {
            return false
        }
    }

    static func stopIntegrationService() -> Bool {
        let uid = getuid()
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/launchctl")
        process.arguments = ["bootout", "gui/\(uid)/\(label)"]
        do {
            try process.run()
            process.waitUntilExit()
            return process.terminationStatus == 0
        } catch {
            return false
        }
    }

    static func readRecentLogs(maxLines: Int = 80) -> String {
        let logUrl = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Logs/Hermes365/integration.log")
        guard let text = try? String(contentsOf: logUrl, encoding: .utf8) else {
            return "No log file found at \(logUrl.path)."
        }
        let lines = text.components(separatedBy: .newlines)
        return lines.suffix(maxLines).joined(separator: "\n")
    }

    static func detectHermesInstallation(customPath: String? = nil) -> HermesInstallDetection {
        let fm = FileManager.default
        let candidates = [
            customPath,
            ProcessInfo.processInfo.environment["HERMES_HOME"],
            fm.homeDirectoryForCurrentUser.appendingPathComponent(".hermes").path,
        ].compactMap { $0 }.filter { !$0.isEmpty }

        for candidate in candidates {
            let profilesPath = (candidate as NSString).appendingPathComponent("profiles")
            var isDir: ObjCBool = false
            if fm.fileExists(atPath: profilesPath, isDirectory: &isDir), isDir.boolValue {
                let contents = (try? fm.contentsOfDirectory(atPath: profilesPath)) ?? []
                let count = contents.filter { !$0.hasPrefix(".") }.count
                return HermesInstallDetection(
                    hermesHomePath: candidate,
                    profileCount: count,
                    found: true
                )
            }
        }
        return HermesInstallDetection(hermesHomePath: "", profileCount: 0, found: false)
    }
}

@MainActor
final class CompanionState: ObservableObject {
    @Published var diagnostics: LocalDiagnostics?
    @Published var pendingApprovals: [LocalApprovalItem] = []
    @Published var recentLogs: String = ""
    @Published var serviceReachable: Bool = false
    @Published var lastError: String?
    @Published var hermesDetection: HermesInstallDetection

    private let diagPort: Int
    private let diagUrl: URL
    private var previousPendingApprovals: Int = 0
    private var pollTask: Task<Void, Never>?

    init(diagPort: Int = 3979) {
        self.diagPort = diagPort
        self.diagUrl = URL(string: "http://127.0.0.1:\(diagPort)/local/diagnostics")!
        self.hermesDetection = LaunchdServiceController.detectHermesInstallation()
    }

    func startPolling(intervalSeconds: UInt64 = 15) {
        guard pollTask == nil else { return }
        pollTask = Task { [weak self] in
            while !Task.isCancelled {
                await self?.refresh()
                try? await Task.sleep(nanoseconds: intervalSeconds * 1_000_000_000)
            }
        }
    }

    func refresh() async {
        do {
            var request = URLRequest(url: diagUrl)
            if let token = KeychainHelper.read(account: "LOCAL_DIAG_TOKEN"), !token.isEmpty {
                request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            }
            let (data, response) = try await URLSession.shared.data(for: request)
            guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
                self.serviceReachable = false
                self.lastError = "Integration service returned non-200 status"
                return
            }
            let decoded = try JSONDecoder().decode(LocalDiagnostics.self, from: data)
            let newPending = decoded.pendingApprovalsCount.value ?? 0
            if newPending > previousPendingApprovals {
                self.postApprovalNotification(count: newPending)
            }
            self.previousPendingApprovals = newPending
            self.diagnostics = decoded
            self.serviceReachable = true
            self.lastError = nil
            await self.refreshApprovals()
        } catch {
            self.serviceReachable = false
            self.lastError = "Integration service offline on 127.0.0.1:3979"
        }
    }

    func refreshApprovals() async {
        guard let url = URL(string: "http://127.0.0.1:\(diagPort)/local/approvals") else { return }
        var req = URLRequest(url: url)
        if let token = KeychainHelper.read(account: "LOCAL_DIAG_TOKEN"), !token.isEmpty {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        if let (data, _) = try? await URLSession.shared.data(for: req),
           let decoded = try? JSONDecoder().decode(LocalApprovalsResponse.self, from: data) {
            self.pendingApprovals = decoded.approvals
        }
    }

    func decideApproval(_ item: LocalApprovalItem, decision: String) async {
        guard let url = URL(string: "http://127.0.0.1:\(diagPort)/local/approvals/\(item.id)/decision") else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let token = KeychainHelper.read(account: "LOCAL_DIAG_TOKEN"), !token.isEmpty {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        let body: [String: String] = [
            "decision": decision,
            "nonce": item.nonce,
            "reason": "Decided from macOS menu bar companion",
        ]
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        _ = try? await URLSession.shared.data(for: req)
        await self.refresh()
    }

    func refreshLogs() {
        self.recentLogs = LaunchdServiceController.readRecentLogs()
    }

    private func postApprovalNotification(count: Int) {
        let center = UNUserNotificationCenter.current()
        let content = UNMutableNotificationContent()
        content.title = "Hermes 365 Approval Required"
        content.body = "\(count) pending agent action(s) waiting for your approval."
        content.sound = .default
        let req = UNNotificationRequest(
            identifier: "hermes365-approval-\(count)",
            content: content,
            trigger: nil
        )
        center.add(req)
    }
}
