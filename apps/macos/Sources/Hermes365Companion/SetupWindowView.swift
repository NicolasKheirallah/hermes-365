import ServiceManagement
import SwiftUI

struct SetupWindowView: View {
    @ObservedObject var state: CompanionState
    // Keychain reads are deferred to onAppear (below) so view init never
    // blocks the main thread on SecItem calls.
    @State private var hermesApiKey: String = ""
    @State private var botAppPassword: String = ""
    @State private var localDiagToken: String = ""
    @State private var secretsLoaded: Bool = false
    @State private var customHermesHome: String = ""
    @State private var launchAtLogin: Bool = SMAppService.mainApp.status == .enabled
    @State private var feedbackMessage: String?
    @State private var loginItemFeedback: String?
    @State private var confirmClearTarget: ClearTarget?
    @State private var diagTokenFilePresent: Bool = false
    @State private var diagTokenSource: LaunchdServiceController.DiagTokenSource = .none

    private enum ClearTarget: Identifiable {
        case diagToken
        case apiKey
        case botPassword

        var id: String {
            switch self {
            case .diagToken: return "diagToken"
            case .apiKey: return "apiKey"
            case .botPassword: return "botPassword"
            }
        }
    }

    var body: some View {
        Form {
            Section("Hermes Installation") {
                LabeledContent("Detected Path") {
                    Text(state.hermesDetection.found ? state.hermesDetection.hermesHomePath : "Not found")
                        .font(.callout.monospaced())
                }
                LabeledContent("Discovered Profiles") {
                    Text("\(state.hermesDetection.profileCount)")
                        .monospacedDigit()
                }
                HStack {
                    TextField("Custom HERMES_HOME (optional)", text: $customHermesHome)
                    Button("Re-detect") {
                        state.hermesDetection = LaunchdServiceController.detectHermesInstallation(
                            customPath: customHermesHome.isEmpty ? nil : customHermesHome
                        )
                    }
                }
            }

            Section("macOS Keychain Secrets (com.hermes365.companion)") {
                SecureField("HERMES_API_SERVER_KEY", text: $hermesApiKey)
                SecureField("BOT_APP_PASSWORD", text: $botAppPassword)
                SecureField("LOCAL_DIAG_TOKEN (loopback diagnostics)", text: $localDiagToken)
                HStack {
                    Button("Save to Keychain") {
                        do {
                            var savedAny = false
                            if !hermesApiKey.isEmpty {
                                try KeychainHelper.save(account: "HERMES_API_SERVER_KEY", secret: hermesApiKey)
                                savedAny = true
                            }
                            if !botAppPassword.isEmpty {
                                try KeychainHelper.save(account: "BOT_APP_PASSWORD", secret: botAppPassword)
                                savedAny = true
                            }
                            if !localDiagToken.isEmpty {
                                try KeychainHelper.save(account: "LOCAL_DIAG_TOKEN", secret: localDiagToken)
                                savedAny = true
                            }
                            feedbackMessage = savedAny
                                ? "Secrets saved securely in macOS Keychain."
                                : "Nothing to save. Enter a value or use Clear"
                            refreshDiagChecks()
                        } catch {
                            feedbackMessage = "Keychain save failed: \(error.localizedDescription)"
                        }
                    }
                    .buttonStyle(.borderedProminent)

                    Button("Clear Diag Token from Keychain") {
                        confirmClearTarget = .diagToken
                    }

                    Button("Clear API Key") {
                        confirmClearTarget = .apiKey
                    }

                    Button("Clear Bot Password") {
                        confirmClearTarget = .botPassword
                    }

                    if let feedbackMessage {
                        Text(feedbackMessage)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
            }

            Section("Diagnostics (read-only)") {
                LabeledContent("Loopback diag endpoint") {
                    Text(state.serviceReachable ? "Reachable (127.0.0.1:\(ServicePorts.diagPort))" : "Not reachable")
                }
                LabeledContent("Diag token file") {
                    Text(diagTokenFilePresent ? "Present (~/.hermes365/local-diag-token)" : "Absent")
                }
                LabeledContent("Token source used") {
                    Text(tokenSourceLabel)
                }
                if diagTokenSource == .none {
                    Text("No diag token found: the companion calls the loopback API without Authorization, so diagnostics will return 401. Start the integration service once (it creates the token file, mode 0600) or save LOCAL_DIAG_TOKEN in the Keychain section above.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                if !state.serviceReachable, let err = state.lastError {
                    Text(err)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Button("Refresh checks") {
                    refreshDiagChecks()
                    Task { await state.refresh() }
                }
            }

            Section("Startup") {
                Toggle("Start Hermes 365 Companion at Login", isOn: $launchAtLogin)
                    .onChange(of: launchAtLogin) { _, enabled in
                        do {
                            if enabled {
                                try SMAppService.mainApp.register()
                            } else {
                                try SMAppService.mainApp.unregister()
                            }
                            loginItemFeedback = enabled
                                ? "Companion will start at login."
                                : "Login item removed."
                        } catch {
                            loginItemFeedback = "Login item update requires signed .app bundle."
                        }
                    }
                if let loginItemFeedback {
                    Text(loginItemFeedback)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
        }
        .formStyle(.grouped)
        .confirmationDialog(
            "Clear saved secret?",
            isPresented: Binding(
                get: { confirmClearTarget != nil },
                set: { if !$0 { confirmClearTarget = nil } }
            )
        ) {
            if let target = confirmClearTarget {
                Button(clearButtonTitle(for: target), role: .destructive) {
                    performClear(target)
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            if let target = confirmClearTarget {
                Text(clearMessage(for: target))
            }
        }
        .frame(width: 480, height: 520)
        .onAppear {
            if !secretsLoaded {
                hermesApiKey = KeychainHelper.read(account: "HERMES_API_SERVER_KEY") ?? ""
                botAppPassword = KeychainHelper.read(account: "BOT_APP_PASSWORD") ?? ""
                localDiagToken = KeychainHelper.read(account: "LOCAL_DIAG_TOKEN") ?? ""
                secretsLoaded = true
            }
            refreshDiagChecks()
        }
    }

    private var tokenSourceLabel: String {
        switch diagTokenSource {
        case .file: return "Token file (server-generated)"
        case .keychain: return "Keychain override"
        case .none: return "None found"
        }
    }

    private func refreshDiagChecks() {
        diagTokenFilePresent = LaunchdServiceController.diagTokenFilePresent()
        diagTokenSource = LaunchdServiceController.diagTokenSource()
    }

    private func clearButtonTitle(for target: ClearTarget) -> String {
        switch target {
        case .diagToken: return "Clear Diag Token"
        case .apiKey: return "Clear API Key"
        case .botPassword: return "Clear Bot Password"
        }
    }

    private func clearMessage(for target: ClearTarget) -> String {
        switch target {
        case .diagToken:
            return "Remove the saved diag token from the Keychain? The file token under ~/.hermes365/ still applies."
        case .apiKey:
            return "Remove the saved Hermes API key from the Keychain? You will need to re-enter it to use it again."
        case .botPassword:
            return "Remove the saved bot app password from the Keychain? You will need to re-enter it to use it again."
        }
    }

    private func performClear(_ target: ClearTarget) {
        switch target {
        case .diagToken:
            KeychainHelper.delete(account: "LOCAL_DIAG_TOKEN")
            localDiagToken = ""
            feedbackMessage = "Saved diag token removed from Keychain (file token under ~/.hermes365/ still applies)."
            refreshDiagChecks()
        case .apiKey:
            KeychainHelper.delete(account: "HERMES_API_SERVER_KEY")
            hermesApiKey = ""
            feedbackMessage = "Saved Hermes API key removed from Keychain."
        case .botPassword:
            KeychainHelper.delete(account: "BOT_APP_PASSWORD")
            botAppPassword = ""
            feedbackMessage = "Saved bot app password removed from Keychain."
        }
    }
}
