import AppKit
import ServiceManagement
import SwiftUI

@main
struct Hermes365CompanionApp: App {
    @StateObject private var state = CompanionState()
    @Environment(\.openWindow) private var openWindow

    var body: some Scene {
        MenuBarExtra("Hermes 365", systemImage: statusSymbol) {
            VStack(alignment: .leading, spacing: 8) {
                Text("Hermes 365 Companion")
                    .font(.headline)

                Divider()

                statusRow(
                    label: "Integration Service",
                    value: state.serviceReachable ? "Running" : "Offline"
                )
                statusRow(
                    label: "Hermes Gateway",
                    value: (state.diagnostics?.hermes.gatewayReachable ?? false)
                        ? (state.diagnostics?.hermes.hermesVersion ?? "Connected")
                        : "Offline"
                )
                statusRow(
                    label: "Tunnel",
                    value: state.diagnostics.map {
                        "\($0.tunnel.provider) (\($0.tunnel.connected ? "connected" : "disconnected"))"
                    } ?? "Unknown"
                )
                statusRow(
                    label: "Agents",
                    value: "\(state.diagnostics?.discoveredAgentsCount.value ?? state.hermesDetection.profileCount)"
                )
                statusRow(
                    label: "Active Runs",
                    value: "\(state.diagnostics?.activeRunsCount.value ?? 0)"
                )
                statusRow(
                    label: "Pending Approvals",
                    value: "\(state.diagnostics?.pendingApprovalsCount.value ?? 0)"
                )

                if !state.pendingApprovals.isEmpty {
                    Divider()
                    ForEach(state.pendingApprovals.prefix(3)) { item in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(item.summary)
                                .font(.caption)
                                .lineLimit(2)
                            HStack(spacing: 6) {
                                Text(item.profileSlug)
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                                Spacer()
                                Button("Deny") {
                                    Task { await state.decideApproval(item, decision: "denied") }
                                }
                                .buttonStyle(.bordered)
                                .controlSize(.mini)
                                Button("Approve") {
                                    Task { await state.decideApproval(item, decision: "approved") }
                                }
                                .buttonStyle(.borderedProminent)
                                .controlSize(.mini)
                            }
                        }
                    }
                }

                if let err = state.lastError {
                    Divider()
                    Text(err)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                Divider()

                Button("Open Workspace") {
                    if let url = URL(string: "http://127.0.0.1:3978/app/") {
                        NSWorkspace.shared.open(url)
                    }
                }

                Button("Refresh Status") {
                    Task { await state.refresh() }
                }

                Button("Restart Integration Service") {
                    _ = LaunchdServiceController.restartIntegrationService()
                    Task { await state.refresh() }
                }

                Button("Stop Integration Service") {
                    _ = LaunchdServiceController.stopIntegrationService()
                    Task { await state.refresh() }
                }

                Button("View Diagnostic Logs...") {
                    state.refreshLogs()
                    openWindow(id: "logs")
                    NSApp.activate(ignoringOtherApps: true)
                }

                Button("Start at Login") {
                    try? SMAppService.mainApp.register()
                }

                Button("Setup & Keychain...") {
                    openWindow(id: "setup")
                    NSApp.activate(ignoringOtherApps: true)
                }

                Divider()

                Button("Quit Companion") {
                    NSApplication.shared.terminate(nil)
                }
            }
            .padding(10)
            .frame(width: 280)
            .task {
                state.startPolling(intervalSeconds: 15)
            }
        }
        .menuBarExtraStyle(.window)

        Window("Hermes 365 Setup & Keychain", id: "setup") {
            SetupWindowView(state: state)
        }
        .windowResizability(.contentSize)

        Window("Hermes 365 Diagnostic Logs", id: "logs") {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("Integration Service Logs").font(.headline)
                    Spacer()
                    Button("Refresh") { state.refreshLogs() }
                }
                ScrollView {
                    Text(state.recentLogs.isEmpty ? "No logs loaded." : state.recentLogs)
                        .font(.system(.caption, design: .monospaced))
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .textSelection(.enabled)
                }
            }
            .padding(14)
            .frame(minWidth: 560, minHeight: 360)
        }
    }

    private var statusSymbol: String {
        if !state.serviceReachable { return "bolt.slash" }
        if (state.diagnostics?.pendingApprovalsCount.value ?? 0) > 0 {
            return "exclamationmark.shield"
        }
        return (state.diagnostics?.hermes.gatewayReachable ?? false) ? "bolt.horizontal.circle" : "bolt.slash"
    }

    @ViewBuilder
    private func statusRow(label: String, value: String) -> some View {
        HStack {
            Text(label).foregroundStyle(.secondary)
            Spacer()
            Text(value).monospacedDigit()
        }
        .font(.callout)
    }
}
