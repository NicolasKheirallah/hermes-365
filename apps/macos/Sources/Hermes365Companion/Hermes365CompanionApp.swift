import AppKit
import ServiceManagement
import SwiftUI

private struct PendingApprovalDecision: Equatable {
    let approvalId: String
    let decision: String
}

@main
struct Hermes365CompanionApp: App {
    @StateObject private var state = CompanionState()
    @Environment(\.openWindow) private var openWindow
    @State private var approvalConfirm: PendingApprovalDecision?
    @State private var denyReason: String = "Decided from macOS menu bar companion"
    @State private var confirmRestart: Bool = false
    @State private var confirmStop: Bool = false
    @State private var logLevelFilter: String = "all"

    var body: some Scene {
        MenuBarExtra {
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
                    value: state.hasLoadedSuccessfully
                        ? (state.diagnostics?.discoveredAgentsCount.value.map { "\($0)" } ?? "—")
                        : "—"
                )
                statusRow(
                    label: "Active Runs",
                    value: state.hasLoadedSuccessfully
                        ? (state.diagnostics?.activeRunsCount.value.map { "\($0)" } ?? "—")
                        : "—"
                )
                statusRow(
                    label: "Pending Approvals",
                    value: state.hasLoadedSuccessfully
                        ? (state.diagnostics?.pendingApprovalsCount.value.map { "\($0)" } ?? "—")
                        : "—"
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
                                    denyReason = "Decided from macOS menu bar companion"
                                    approvalConfirm = PendingApprovalDecision(approvalId: item.id, decision: "denied")
                                }
                                .buttonStyle(.bordered)
                                .controlSize(.small)
                                .accessibilityLabel("Deny: \(item.summary)")
                                .disabled(state.isRefreshing)
                                Button("Approve") {
                                    approvalConfirm = PendingApprovalDecision(approvalId: item.id, decision: "approved")
                                }
                                .buttonStyle(.borderedProminent)
                                .controlSize(.small)
                                .accessibilityLabel("Approve: \(item.summary)")
                                .disabled(state.isRefreshing)
                            }
                            if approvalConfirm?.approvalId == item.id {
                                approvalConfirmRow(item: item, decision: approvalConfirm?.decision ?? "approved")
                            }
                        }
                    }
                    if state.pendingApprovals.count > 3 {
                        Text("Showing 3 of \(state.pendingApprovals.count) pending approvals — open Workspace for the rest")
                            .font(.caption)
                            .foregroundStyle(.secondary)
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
                    NSWorkspace.shared.open(ServicePorts.workspaceURL)
                }

                if let publicUrl = state.diagnostics?.tunnel.publicUrl, !publicUrl.isEmpty {
                    Button("Copy Public Tunnel URL") {
                        NSPasteboard.general.clearContents()
                        NSPasteboard.general.setString(publicUrl, forType: .string)
                    }
                }

                if state.serviceReachable {
                    HStack(spacing: 6) {
                        Button("Pause") {
                            Task { await state.runLocalSystemAction("pause") }
                        }
                        .controlSize(.small)
                        .disabled(state.isRefreshing)
                        Button("Resume") {
                            Task { await state.runLocalSystemAction("resume") }
                        }
                        .controlSize(.small)
                        .disabled(state.isRefreshing)
                        Button("Restart Gateway") {
                            Task { await state.runLocalSystemAction("restart-gateway") }
                        }
                        .controlSize(.small)
                        .disabled(state.isRefreshing)
                    }
                }

                Button {
                    Task { await state.refresh() }
                } label: {
                    HStack(spacing: 6) {
                        if state.isRefreshing {
                            ProgressView()
                                .controlSize(.small)
                        }
                        Text(state.isRefreshing ? "Refreshing\u{2026}" : "Refresh Status")
                    }
                }
                .disabled(state.isRefreshing)
                .keyboardShortcut("r", modifiers: .command)

                if !state.serviceReachable {
                    Button("Start Integration Service") {
                        Task { await state.startIntegrationService() }
                    }
                    .disabled(state.isRefreshing)
                } else {
                    Button("Restart Integration Service") {
                        confirmRestart = true
                    }
                    .disabled(state.isRefreshing)

                    if confirmRestart {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("Restart the Integration Service? In-flight agent runs are interrupted.")
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                            HStack(spacing: 6) {
                                Button("Cancel") { confirmRestart = false }
                                    .controlSize(.small)
                                    .disabled(state.isRefreshing)
                                Button("Confirm Restart") {
                                    confirmRestart = false
                                    Task { await state.restartIntegrationService() }
                                }
                                .buttonStyle(.borderedProminent)
                                .controlSize(.small)
                                .disabled(state.isRefreshing)
                            }
                        }
                        .padding(6)
                        .background(Color.secondary.opacity(0.12))
                        .clipShape(RoundedRectangle(cornerRadius: 6))
                    }

                    Button("Stop Integration Service") {
                        confirmStop = true
                    }
                    .disabled(state.isRefreshing)

                    if confirmStop {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("Stop the Integration Service? This unloads it from launchd and interrupts unsaved in-flight agent runs. The service will stay stopped until started again via launchd (bootstrap) or a login item. Restart (kickstart) cannot revive an unloaded service.")
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                            HStack(spacing: 6) {
                                Button("Cancel") { confirmStop = false }
                                    .controlSize(.small)
                                    .disabled(state.isRefreshing)
                                Button("Confirm Stop", role: .destructive) {
                                    confirmStop = false
                                    Task { await state.stopIntegrationService() }
                                }
                                .buttonStyle(.borderedProminent)
                                .controlSize(.small)
                                .disabled(state.isRefreshing)
                            }
                        }
                        .padding(6)
                        .background(Color.secondary.opacity(0.12))
                        .clipShape(RoundedRectangle(cornerRadius: 6))
                    }
                }

                Button("View Diagnostic Logs...") {
                    state.refreshLogs()
                    openWindow(id: "logs")
                    NSApp.activate(ignoringOtherApps: true)
                }

                Button("Start at Login") {
                    state.registerStartAtLogin()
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
        } label: {
            HStack(spacing: 4) {
                Image(systemName: statusSymbol)
                if pendingBadgeCount > 0 {
                    Text("\(pendingBadgeCount)")
                }
            }
            .accessibilityLabel(menuBarAccessibilityLabel)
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
                    Picker("Level", selection: $logLevelFilter) {
                        Text("All").tag("all")
                        Text("Warn+").tag("warn")
                        Text("Error").tag("error")
                    }
                    .pickerStyle(.segmented)
                    .frame(width: 180)
                    Button("Refresh") { state.refreshLogs() }
                }
                ScrollView {
                    Text(filteredLogs)
                        .font(.system(.caption, design: .monospaced))
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .textSelection(.enabled)
                }
            }
            .padding(14)
            .frame(minWidth: 560, minHeight: 360)
        }
    }

    private var filteredLogs: String {
        guard !state.recentLogs.isEmpty else { return "No logs loaded." }
        if logLevelFilter == "all" { return state.recentLogs }
        let lines = state.recentLogs.components(separatedBy: .newlines).filter { line in
            if logLevelFilter == "error" {
                return line.contains("\"level\":\"error\"") || line.localizedCaseInsensitiveContains("error")
            }
            return line.contains("\"level\":\"error\"")
                || line.contains("\"level\":\"warn\"")
                || line.localizedCaseInsensitiveContains("warn")
                || line.localizedCaseInsensitiveContains("error")
        }
        return lines.isEmpty ? "No matching log entries for filter '\(logLevelFilter)'." : lines.joined(separator: "\n")
    }

    private var pendingBadgeCount: Int {
        max(
            state.pendingApprovals.count,
            state.hasLoadedSuccessfully ? (state.diagnostics?.pendingApprovalsCount.value ?? 0) : 0
        )
    }

    private var menuBarAccessibilityLabel: String {
        if !state.serviceReachable {
            return "Hermes 365 Companion, integration service offline"
        }
        if pendingBadgeCount > 0 {
            return "Hermes 365 Companion, \(pendingBadgeCount) pending approval(s)"
        }
        return "Hermes 365 Companion"
    }

    private var statusSymbol: String {
        if !state.serviceReachable { return "bolt.slash" }
        if (state.diagnostics?.pendingApprovalsCount.value ?? 0) > 0 {
            return "exclamationmark.shield"
        }
        return (state.diagnostics?.hermes.gatewayReachable ?? false) ? "bolt.horizontal.circle" : "wifi.slash"
    }

    @ViewBuilder
    private func statusRow(label: String, value: String) -> some View {
        HStack {
            Text(label).foregroundStyle(.secondary)
            Spacer()
            Text(value).monospacedDigit()
        }
        .font(.callout)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(label): \(value)")
    }

    private func approvalDetailText(_ item: LocalApprovalItem) -> String {
        var parts = ["Risk: \(item.riskLevel)"]
        if let resourceTarget = item.resourceTarget, !resourceTarget.isEmpty {
            parts.append("Target: \(resourceTarget)")
        }
        if let actionType = item.actionType, !actionType.isEmpty {
            parts.append("Action: \(actionType)")
        }
        return parts.joined(separator: " \u{00B7} ")
    }

    @ViewBuilder
    private func approvalConfirmRow(item: LocalApprovalItem, decision: String) -> some View {
        let verb = decision == "approved" ? "Approve" : "Deny"
        VStack(alignment: .leading, spacing: 6) {
            Text("\(verb) this action? \(item.summary)")
                .font(.caption)
            Text(approvalDetailText(item))
                .font(.caption2)
                .foregroundStyle(.secondary)
            if decision == "denied" {
                TextField("Reason", text: $denyReason)
                    .textFieldStyle(.roundedBorder)
                    .controlSize(.small)
                    .accessibilityLabel("Denial reason")
            }
            HStack(spacing: 6) {
                Button("Cancel") {
                    approvalConfirm = nil
                }
                .controlSize(.small)
                .disabled(state.isRefreshing)
                Button("Confirm \(verb)", role: decision == "denied" ? .destructive : nil) {
                    let reason = decision == "denied" ? denyReason : nil
                    approvalConfirm = nil
                    Task { await state.decideApproval(item, decision: decision, reason: reason) }
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.small)
                .accessibilityLabel("Confirm \(decision): \(item.summary)")
                .disabled(state.isRefreshing)
            }
        }
        .padding(6)
        .background(Color.secondary.opacity(0.12))
        .clipShape(RoundedRectangle(cornerRadius: 6))
    }
}
