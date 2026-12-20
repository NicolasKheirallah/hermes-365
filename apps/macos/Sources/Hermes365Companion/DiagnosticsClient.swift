import AppKit
import Foundation
import ServiceManagement
import UserNotifications

/// Loopback ports for the integration service, overridable via UserDefaults
/// (`defaults write <bundle-id> diagPort 3981`, `workspacePort` likewise) so a
/// service started with HERMES365_PORT / HERMES365_LOCAL_DIAG_PORT does not
/// present as permanently offline. Out-of-range values fall back to defaults.
enum ServicePorts {
    private static func port(_ key: String, fallback: Int) -> Int {
        guard let value = UserDefaults.standard.object(forKey: key) as? Int,
              (1...65535).contains(value)
        else { return fallback }
        return value
    }

    static var diagPort: Int { port("diagPort", fallback: 3979) }
    static var workspacePort: Int { port("workspacePort", fallback: 3978) }
    static var diagURL: URL { URL(string: "http://127.0.0.1:\(diagPort)/local/diagnostics")! }
    static var workspaceURL: URL { URL(string: "http://127.0.0.1:\(workspacePort)/app/")! }
}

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
    let resourceTarget: String?
    let actionType: String?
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

    static func restartIntegrationService() async -> Bool {
        await Task.detached(priority: .userInitiated) {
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
        }.value
    }

    static func stopIntegrationService() async -> Bool {
        await Task.detached(priority: .userInitiated) {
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
        }.value
    }

    static var integrationPlistURL: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/LaunchAgents/\(label).plist")
    }

    /// Recoverable counterpart to bootout: bootstrap loads the plist into
    /// the user domain. If it is already bootstrapped (loaded but
    /// unreachable), fall back to kickstart, mirroring restart.
    static func startIntegrationService() async -> Bool {
        await Task.detached(priority: .userInitiated) {
            let uid = getuid()
            func runLaunchctl(_ arguments: [String]) -> Bool {
                let process = Process()
                process.executableURL = URL(fileURLWithPath: "/bin/launchctl")
                process.arguments = arguments
                do {
                    try process.run()
                    process.waitUntilExit()
                    return process.terminationStatus == 0
                } catch {
                    return false
                }
            }
            if runLaunchctl(["bootstrap", "gui/\(uid)", integrationPlistURL.path]) {
                return true
            }
            return runLaunchctl(["kickstart", "-k", "gui/\(uid)/\(label)"])
        }.value
    }

    static func readRecentLogs(maxLines: Int = 80) -> String {
        // Newest-mtime first: a stale stderr file must not shadow fresher
        // stdout (the previous fixed priority hid stdout whenever stderr was
        // merely non-empty). Candidates: canonical launchd stderr/stdout
        // (matches the plist template), then the legacy SwiftPM-era path.
        let home = FileManager.default.homeDirectoryForCurrentUser
        let candidates = [
            home.appendingPathComponent(".hermes365/logs/integration.stderr.log"),
            home.appendingPathComponent(".hermes365/logs/integration.stdout.log"),
            home.appendingPathComponent("Library/Logs/Hermes365/integration.log"),
        ]
        let ordered = candidates
            .compactMap { url -> (URL, Date)? in
                guard
                    let attrs = try? FileManager.default.attributesOfItem(atPath: url.path),
                    let modified = attrs[.modificationDate] as? Date
                else { return nil }
                return (url, modified)
            }
            .sorted { $0.1 > $1.1 }
            .map(\.0)
        for logUrl in ordered {
            guard let handle = try? FileHandle(forReadingFrom: logUrl) else { continue }
            defer { try? handle.close() }
            let size = (try? handle.seekToEnd()) ?? 0
            let tailBytes: UInt64 = 128 * 1024
            let offset = size > tailBytes ? size - tailBytes : 0
            try? handle.seek(toOffset: offset)
            guard let data = try? handle.readToEnd(), !data.isEmpty else { continue }
            // Lossy decode: the 128KB tail can start mid-multibyte-character;
            // strict UTF-8 decoding would discard the whole log chunk.
            let text = String(decoding: data, as: UTF8.self)
            if text.isEmpty { continue }
            let lines = text.components(separatedBy: .newlines)
            return lines.suffix(maxLines).joined(separator: "\n")
        }
        return "No log file found. Expected launchd logs under ~/.hermes365/logs/."
    }

    /// Loopback diagnostics token: server-generated owner-only token file
    /// (~/.hermes365/local-diag-token) first, then Keychain override.
    static func localDiagToken() -> String? {
        // File token first: it is the server's current truth and survives
        // rotation; a stale Keychain override must not shadow it forever.
        let tokenUrl = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".hermes365/local-diag-token")
        if let raw = try? String(contentsOf: tokenUrl, encoding: .utf8) {
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty { return trimmed }
        }
        if let keychainToken = KeychainHelper.read(account: "LOCAL_DIAG_TOKEN"), !keychainToken.isEmpty {
            return keychainToken
        }
        return nil
    }

    /// Where the effective diag token comes from, for display only.
    /// Mirrors `localDiagToken()` precedence; never exposes the secret itself.
    enum DiagTokenSource: Equatable {
        case file
        case keychain
        case none
    }

    /// Pure precedence resolver (file wins over Keychain), unit-testable
    /// without touching the real token file or Keychain.
    static func resolveDiagTokenSource(fileToken: String?, keychainToken: String?) -> DiagTokenSource {
        if let fileToken, !fileToken.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return .file
        }
        if let keychainToken, !keychainToken.isEmpty {
            return .keychain
        }
        return .none
    }

    static func diagTokenFileURL() -> URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".hermes365/local-diag-token")
    }

    /// Metadata-only presence check (does not read the token contents).
    static func diagTokenFilePresent() -> Bool {
        FileManager.default.fileExists(atPath: diagTokenFileURL().path)
    }

    static func diagTokenSource() -> DiagTokenSource {
        let fileToken = try? String(contentsOf: diagTokenFileURL(), encoding: .utf8)
        let keychainToken = KeychainHelper.read(account: "LOCAL_DIAG_TOKEN")
        return resolveDiagTokenSource(fileToken: fileToken, keychainToken: keychainToken)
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
                // Count only directories: stray files in profiles/ are not profiles.
                let count = contents.filter { name in
                    guard !name.hasPrefix(".") else { return false }
                    var entryIsDir: ObjCBool = false
                    return fm.fileExists(atPath: (profilesPath as NSString).appendingPathComponent(name), isDirectory: &entryIsDir)
                        && entryIsDir.boolValue
                }.count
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
final class CompanionState: NSObject, ObservableObject {
    @Published var diagnostics: LocalDiagnostics?
    @Published var pendingApprovals: [LocalApprovalItem] = []
    @Published var recentLogs: String = ""
    @Published var serviceReachable: Bool = false
    @Published var lastError: String?
    @Published var isRefreshing: Bool = false
    @Published var hasLoadedSuccessfully: Bool = false
    @Published var hermesDetection: HermesInstallDetection

    private let diagPort: Int
    private let diagUrl: URL
    private var knownApprovalIds: Set<String> = []
    private var pollTask: Task<Void, Never>?

    override init() {
        self.diagPort = ServicePorts.diagPort
        self.diagUrl = ServicePorts.diagURL
        self.hermesDetection = LaunchdServiceController.detectHermesInstallation()
        super.init()
        registerNotificationHandling()
        startPolling(intervalSeconds: 15)
        NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didWakeNotification, object: nil, queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in await self?.refresh() }
        }
    }

    func stopPolling() {
        pollTask?.cancel()
        pollTask = nil
    }

    private func registerNotificationHandling() {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        let approve = UNNotificationAction(
            identifier: "HERMES365_APPROVE", title: "Approve", options: [.authenticationRequired])
        let deny = UNNotificationAction(
            identifier: "HERMES365_DENY", title: "Deny", options: [.authenticationRequired])
        let open = UNNotificationAction(
            identifier: "HERMES365_OPEN", title: "Open Companion", options: [])
        let category = UNNotificationCategory(
            identifier: "HERMES365_APPROVAL",
            actions: [approve, deny, open],
            intentIdentifiers: [],
            options: [])
        center.setNotificationCategories([category])
        Task {
            _ = try? await center.requestAuthorization(options: [.alert, .sound])
        }
    }

    func startPolling(intervalSeconds: UInt64 = 15) {
        guard pollTask == nil else { return }
        pollTask = Task { [weak self] in
            var consecutiveFailures = 0
            while !Task.isCancelled {
                await self?.refresh()
                let reachable = self?.serviceReachable == true
                consecutiveFailures = reachable ? 0 : consecutiveFailures + 1
                // Exponential backoff on repeated failure (15s → 240s cap)
                // instead of hammering a down service every interval.
                let factor: UInt64 = reachable ? 1 : UInt64(1 << min(consecutiveFailures, 4))
                let delaySeconds = min(intervalSeconds * factor, 240)
                try? await Task.sleep(nanoseconds: delaySeconds * 1_000_000_000)
            }
        }
    }

    func refresh() async {
        self.isRefreshing = true
        defer { self.isRefreshing = false }
        do {
            var request = URLRequest(url: diagUrl)
            if let token = LaunchdServiceController.localDiagToken(), !token.isEmpty {
                request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            }
            let (data, response) = try await URLSession.shared.data(for: request)
            guard let http = response as? HTTPURLResponse else {
                self.serviceReachable = false
                self.lastError = "Integration service returned an unexpected response (no HTTP status)"
                self.diagnostics = nil
                self.pendingApprovals = []
                self.knownApprovalIds = []
                return
            }
            guard http.statusCode == 200 else {
                self.serviceReachable = false
                switch http.statusCode {
                case 401:
                    self.lastError = "Integration service rejected the diagnostic token (HTTP 401). Check the diagnostic token in Setup."
                case 500...599:
                    self.lastError = "Integration service error (HTTP \(http.statusCode))."
                default:
                    self.lastError = "Integration service returned HTTP \(http.statusCode)."
                }
                // Clear stale snapshots: showing old counts beside "Offline"
                // read as live state.
                self.diagnostics = nil
                self.pendingApprovals = []
                self.knownApprovalIds = []
                return
            }
            let decoded = try JSONDecoder().decode(LocalDiagnostics.self, from: data)
            self.diagnostics = decoded
            self.serviceReachable = true
            self.hasLoadedSuccessfully = true
            self.lastError = nil
            await self.refreshApprovals()
            let newItems = self.pendingApprovals.filter { !self.knownApprovalIds.contains($0.id) }
            for item in newItems {
                self.postApprovalNotification(count: self.pendingApprovals.count, approval: item)
            }
            self.knownApprovalIds = Set(self.pendingApprovals.map(\.id))
        } catch is DecodingError {
            self.serviceReachable = false
            self.lastError = "Integration service responded but its diagnostics could not be decoded."
            self.diagnostics = nil
            self.pendingApprovals = []
            self.knownApprovalIds = []
        } catch {
            self.serviceReachable = false
            self.lastError = "Integration service offline on 127.0.0.1:\(diagPort). No connection. Start it from the popover or via launchd."
            self.diagnostics = nil
            self.pendingApprovals = []
            self.knownApprovalIds = []
        }
    }

    func refreshApprovals() async {
        guard let url = URL(string: "http://127.0.0.1:\(diagPort)/local/approvals") else { return }
        var req = URLRequest(url: url)
        if let token = LaunchdServiceController.localDiagToken(), !token.isEmpty {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        guard let (data, response) = try? await URLSession.shared.data(for: req) else { return }
        if let http = response as? HTTPURLResponse, http.statusCode == 401 {
            self.lastError = "Integration service rejected the diagnostic token (HTTP 401). Check the diagnostic token in Setup."
            return
        }
        if let decoded = try? JSONDecoder().decode(LocalApprovalsResponse.self, from: data) {
            self.pendingApprovals = decoded.approvals
        }
    }

    func decideApproval(_ item: LocalApprovalItem, decision: String, reason: String? = nil) async {
        guard let url = URL(string: "http://127.0.0.1:\(diagPort)/local/approvals/\(item.id)/decision") else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let token = LaunchdServiceController.localDiagToken(), !token.isEmpty {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        let trimmedReason = reason?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let effectiveReason = trimmedReason.isEmpty
            ? "Decided from macOS menu bar companion"
            : trimmedReason
        let body: [String: String] = [
            "decision": decision,
            "nonce": item.nonce,
            "reason": effectiveReason,
        ]
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        var decideFailure: String?
        do {
            let (_, response) = try await URLSession.shared.data(for: req)
            if let http = response as? HTTPURLResponse, http.statusCode != 200 {
                switch http.statusCode {
                case 502:
                    // Server recorded the decision; only forwarding to
                    // Hermes failed and will be retried server-side.
                    decideFailure = "Decision recorded. Forwarding to Hermes failed, will retry"
                case 401:
                    decideFailure = "Decision failed (HTTP 401). Check the diagnostic token in Setup."
                default:
                    decideFailure = "Decision failed (HTTP \(http.statusCode)). It was probably already decided elsewhere."
                }
            }
        } catch {
            decideFailure = "Decision request failed: service unreachable."
        }
        await self.refresh()
        // refresh() clears lastError on success; re-surface a failed decision
        // so it isn't indistinguishable from a recorded one.
        if let decideFailure, self.serviceReachable {
            self.lastError = decideFailure
        }
    }

    func startIntegrationService() async {
        let ok = await LaunchdServiceController.startIntegrationService()
        await refresh()
        if !ok {
            self.lastError = "Could not start the Integration Service via launchctl bootstrap. Is \(LaunchdServiceController.integrationPlistURL.path) installed?"
        }
    }

    func restartIntegrationService() async {
        let ok = await LaunchdServiceController.restartIntegrationService()
        await refresh()
        if !ok {
            self.lastError = "Restart failed. Launchctl kickstart was rejected; the service may stay stopped. Use Start Integration Service if it remains offline."
        }
    }

    func stopIntegrationService() async {
        let ok = await LaunchdServiceController.stopIntegrationService()
        await refresh()
        if !ok {
            self.lastError = "Stop failed. Launchctl bootout was rejected; the Integration Service may still be running."
        }
    }

    func runLocalSystemAction(_ action: String) async {
        guard let url = URL(string: "http://127.0.0.1:\(diagPort)/local/system/\(action)") else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let token = LaunchdServiceController.localDiagToken(), !token.isEmpty {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        var failure: String?
        do {
            let (_, response) = try await URLSession.shared.data(for: req)
            if let http = response as? HTTPURLResponse, http.statusCode != 200 {
                failure = "System action '\(action)' failed (HTTP \(http.statusCode))."
            }
        } catch {
            failure = "System action '\(action)' failed: service unreachable."
        }
        await self.refresh()
        if let failure {
            self.lastError = failure
        }
    }

    func refreshLogs() {
        self.recentLogs = LaunchdServiceController.readRecentLogs()
    }

    /// Registers the login item, surfacing failure instead of swallowing it
    /// (audit UI-11): an unsigned/standalone build cannot register, and the
    /// user should see that rather than a silent no-op.
    func registerStartAtLogin() {
        do {
            try SMAppService.mainApp.register()
            self.lastError = nil
        } catch {
            self.lastError = "Start at Login registration failed: \(error.localizedDescription)"
        }
    }

    private func postApprovalNotification(count: Int, approval: LocalApprovalItem) {
        let center = UNUserNotificationCenter.current()
        let content = UNMutableNotificationContent()
        content.title = "Hermes 365 Approval Required"
        content.body = "\(count) pending agent action(s) waiting for your approval: \(approval.summary)"
        content.sound = .default
        content.categoryIdentifier = "HERMES365_APPROVAL"
        // No nonce in the notification store (audit SEC-11): the action
        // handler re-fetches the pending list and looks the approval up by id.
        content.userInfo = [
            "approvalId": approval.id,
            "profileSlug": approval.profileSlug,
        ]
        let req = UNNotificationRequest(
            identifier: "hermes365-approval-\(approval.id)",
            content: content,
            trigger: nil
        )
        center.add(req)
    }
}

extension CompanionState: UNUserNotificationCenterDelegate {
    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        [.banner, .sound]
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse
    ) async {
        let actionId = response.actionIdentifier
        let approvalId = response.notification.request.content.userInfo["approvalId"] as? String
        _ = await MainActor.run { [self] in
            Task { @MainActor in
                if pendingApprovals.isEmpty {
                    await refreshApprovals()
                }
                guard let approvalId,
                      let item = pendingApprovals.first(where: { $0.id == approvalId })
                else {
                    // Already decided elsewhere (or unknown id): just surface the app.
                    NSApp.activate(ignoringOtherApps: true)
                    return
                }
                switch actionId {
                case "HERMES365_APPROVE":
                    await decideApproval(item, decision: "approved")
                case "HERMES365_DENY":
                    await decideApproval(item, decision: "denied")
                default:
                    NSApp.activate(ignoringOtherApps: true)
                }
            }
        }
    }
}
