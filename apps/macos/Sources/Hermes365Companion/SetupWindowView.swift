import ServiceManagement
import SwiftUI

struct SetupWindowView: View {
    @ObservedObject var state: CompanionState
    @State private var hermesApiKey: String = KeychainHelper.read(account: "HERMES_API_SERVER_KEY") ?? ""
    @State private var botAppPassword: String = KeychainHelper.read(account: "BOT_APP_PASSWORD") ?? ""
    @State private var customHermesHome: String = ""
    @State private var launchAtLogin: Bool = SMAppService.mainApp.status == .enabled
    @State private var feedbackMessage: String?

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
                HStack {
                    Button("Save to Keychain") {
                        do {
                            if !hermesApiKey.isEmpty {
                                try KeychainHelper.save(account: "HERMES_API_SERVER_KEY", secret: hermesApiKey)
                            }
                            if !botAppPassword.isEmpty {
                                try KeychainHelper.save(account: "BOT_APP_PASSWORD", secret: botAppPassword)
                            }
                            feedbackMessage = "Secrets saved securely in macOS Keychain."
                        } catch {
                            feedbackMessage = "Keychain save failed: \(error.localizedDescription)"
                        }
                    }
                    .buttonStyle(.borderedProminent)

                    if let feedbackMessage {
                        Text(feedbackMessage)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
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
                        } catch {
                            feedbackMessage = "Login item update requires signed .app bundle."
                        }
                    }
            }
        }
        .formStyle(.grouped)
        .frame(width: 480, height: 360)
    }
}
