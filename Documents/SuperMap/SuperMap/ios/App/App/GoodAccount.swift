import SwiftUI
import CommonCrypto
import LocalAuthentication
import UIKit

// MARK: - Account data

struct GoodPalPerson: Identifiable, Equatable {
    let id: String
    let name: String
    let emoji: String
    let presence: String
}

struct GoodPalRequest: Identifiable, Equatable {
    let id: String
    let fromUid: String
    let name: String
    let emoji: String
}

struct GoodVaultItem: Identifiable, Equatable {
    let id: String
    let title: String
    let summary: String
    let kind: String
    let folder: String
    let listName: String
    let url: String
    let tags: [String]
    let pinned: Bool
    let updatedMs: Double?
}

struct GoodVaultLock: Equatable {
    let digits: Int
    let hash: String
}

struct GoodSettingsResult: Equatable {
    let id = UUID()
    let ok: Bool
    let error: String
    let message: String
}

struct GoodAccountData: Equatable {
    var authReady = false
    var signedIn = false
    var uid = ""
    var name = ""
    var handle = ""
    var number = ""
    var emoji = "◈"
    var email = ""
    var bio = ""
    var tagline = ""
    var presence = "offline"
    var discoverable = true
    var anonymous = false
    var visibility = "public"
    var searchable = true
    var showPals = "everyone"
    var pals: [GoodPalPerson] = []
    var requests: [GoodPalRequest] = []
    var vault: [GoodVaultItem] = []
    var vaultLock: GoodVaultLock?
    var unread = 0

    static let empty = GoodAccountData()

    static func parse(_ raw: [String: Any]?) -> GoodAccountData {
        guard let raw else { return .empty }
        var data = GoodAccountData()
        data.authReady = gpBool(raw["authReady"])
        data.signedIn = gpBool(raw["signedIn"])
        data.uid = gpString(raw["uid"])
        data.name = gpString(raw["name"])
        data.handle = gpString(raw["handle"])
        data.number = gpString(raw["number"])
        data.emoji = gpString(raw["emoji"]).isEmpty ? "◈" : gpString(raw["emoji"])
        data.email = gpString(raw["email"])
        data.bio = gpString(raw["bio"])
        data.tagline = gpString(raw["tagline"])
        data.presence = gpString(raw["presence"]).isEmpty ? "offline" : gpString(raw["presence"])
        data.discoverable = gpBool(raw["discoverable"])
        data.anonymous = gpBool(raw["anonymous"])
        data.visibility = gpString(raw["visibility"]) == "private" ? "private" : "public"
        data.searchable = gpBool(raw["searchable"])
        let showPals = gpString(raw["showPals"])
        data.showPals = ["everyone", "pals", "nobody"].contains(showPals) ? showPals : "everyone"
        data.pals = goodPals(raw["pals"])
        data.requests = goodRequests(raw["requests"])
        data.vault = goodVault(raw["vault"])
        if let lock = raw["vaultLock"] as? [String: Any] {
            let digits = Int(gpDouble(lock["digits"]) ?? 0)
            let hash = gpString(lock["hash"])
            if (digits == 4 || digits == 6) && hash.count == 64 {
                data.vaultLock = GoodVaultLock(digits: digits, hash: hash)
            }
        }
        data.unread = Int(gpDouble(raw["unread"]) ?? 0)
        return data
    }
}

private func goodPals(_ raw: Any?) -> [GoodPalPerson] {
    (raw as? [[String: Any]] ?? []).compactMap { dict in
        let uid = gpString(dict["uid"])
        guard !uid.isEmpty else { return nil }
        let name = gpString(dict["name"])
        let emoji = gpString(dict["emoji"])
        return GoodPalPerson(
            id: uid,
            name: name.isEmpty ? "Pal" : name,
            emoji: emoji.isEmpty ? "◈" : emoji,
            presence: gpString(dict["presence"])
        )
    }
}

private func goodRequests(_ raw: Any?) -> [GoodPalRequest] {
    (raw as? [[String: Any]] ?? []).compactMap { dict in
        let id = gpString(dict["id"])
        guard !id.isEmpty else { return nil }
        let name = gpString(dict["name"])
        let emoji = gpString(dict["emoji"])
        return GoodPalRequest(
            id: id,
            fromUid: gpString(dict["fromUid"]),
            name: name.isEmpty ? "Someone" : name,
            emoji: emoji.isEmpty ? "◈" : emoji
        )
    }
}

private func goodVault(_ raw: Any?) -> [GoodVaultItem] {
    (raw as? [[String: Any]] ?? []).compactMap { dict in
        let id = gpString(dict["id"])
        guard !id.isEmpty else { return nil }
        let title = gpString(dict["title"])
        let kind = gpString(dict["kind"])
        let tags = (dict["tags"] as? [Any] ?? []).map { gpString($0) }.filter { !$0.isEmpty }
        return GoodVaultItem(
            id: id,
            title: title.isEmpty ? "Saved item" : title,
            summary: gpString(dict["summary"]),
            kind: kind.isEmpty ? "saved" : kind,
            folder: gpString(dict["folder"]),
            listName: gpString(dict["listName"]),
            url: gpString(dict["url"]),
            tags: tags,
            pinned: gpBool(dict["pinned"]),
            updatedMs: gpDouble(dict["updatedMs"])
        )
    }
}

// MARK: - Stores and session

final class GoodAccountStore: ObservableObject {
    static let shared = GoodAccountStore()
    @Published var data: GoodAccountData = .empty
    @Published var result: GoodSettingsResult?
    var onAction: (([String: Any]) -> Void)?

    func send(_ action: [String: Any]) { onAction?(action) }

    func applyResult(ok: Bool, error: String, message: String) {
        result = GoodSettingsResult(ok: ok, error: error, message: message)
    }
}

final class GoodVaultSession: ObservableObject {
    static let shared = GoodVaultSession()
    @Published private(set) var unlockedUid: String?

    private init() {}

    func isUnlocked(_ uid: String) -> Bool { !uid.isEmpty && unlockedUid == uid }
    func unlock(_ uid: String) { unlockedUid = uid }
    func lock() { unlockedUid = nil }

    /// Face ID or Touch ID when the device has it.
    static var canUseFaceID: Bool {
        let context = LAContext()
        var error: NSError?
        return context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error)
    }

    /// Biometrics or the device passcode, whichever the device offers.
    static var canUseDeviceOwner: Bool {
        let context = LAContext()
        var error: NSError?
        return context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error)
    }
}

/// The vault passcode hashes the same way the web does: PBKDF2-HMAC-SHA256,
/// 120,000 rounds, salted with the account id.
enum GoodVaultKey {
    static func hash(_ code: String, uid: String) -> String? {
        let pass = Array(code.utf8)
        let salt = Array("supermap.vault.v1.\(uid)".utf8)
        var derived = [UInt8](repeating: 0, count: 32)
        let status = pass.withUnsafeBufferPointer { passBuf in
            salt.withUnsafeBufferPointer { saltBuf in
                passBuf.baseAddress!.withMemoryRebound(to: Int8.self, capacity: passBuf.count) { passPtr in
                    CCKeyDerivationPBKDF(
                        CCPBKDFAlgorithm(kCCPBKDF2),
                        passPtr,
                        passBuf.count,
                        saltBuf.baseAddress,
                        saltBuf.count,
                        CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256),
                        120000,
                        &derived,
                        derived.count
                    )
                }
            }
        }
        guard status == kCCSuccess else { return nil }
        return derived.map { String(format: "%02x", $0) }.joined()
    }

    static func matches(_ code: String, lock: GoodVaultLock, uid: String) -> Bool {
        guard let hex = hash(code, uid: uid), hex.count == lock.hash.count else { return false }
        var diff: UInt8 = 0
        for (a, b) in zip(hex.utf8, lock.hash.utf8) { diff |= a ^ b }
        return diff == 0
    }
}

// MARK: - Settings root

enum GoodSettingsPage {
    case vault
    case profile
    case pals
    case privacy
}

enum GoodAuthMode {
    case signIn
    case signUp
}

struct GoodSettingsRoot: View {
    @ObservedObject var store: GoodAccountStore
    let onClose: () -> Void
    @State private var page: GoodSettingsPage?

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                topBar
                resultBanner
                content
            }
        }
        .task(id: store.result?.id) {
            guard store.result != nil else { return }
            try? await Task.sleep(nanoseconds: 4_000_000_000)
            if Task.isCancelled { return }
            store.result = nil
        }
    }

    private var topBar: some View {
        HStack(spacing: 8) {
            if page != nil {
                Button {
                    page = nil
                } label: {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(GoodStyle.blue)
                        .frame(width: 38, height: 38)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Back to Settings")
            } else {
                GoodMark()
            }
            Text(page.map(pageTitle) ?? "Settings")
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(GoodStyle.ink)
                .lineLimit(1)
            Spacer(minLength: 8)
            GoodDoneButton(title: "Done", action: onClose)
        }
        .padding(.horizontal, 12)
        .padding(.top, 6)
        .padding(.bottom, 10)
        .background(GoodStyle.panel.ignoresSafeArea(edges: .top))
        .overlay(alignment: .bottom) {
            Rectangle().fill(GoodStyle.line).frame(height: 1)
        }
    }

    @ViewBuilder
    private var resultBanner: some View {
        if let result = store.result, !result.ok || !result.message.isEmpty {
            HStack(spacing: 8) {
                Image(systemName: result.ok ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                    .font(.system(size: 13, weight: .semibold))
                Text(result.ok ? result.message : (result.error.isEmpty ? "That did not go through." : result.error))
                    .font(.system(size: 13, weight: .medium))
                    .lineLimit(3)
                Spacer(minLength: 4)
            }
            .foregroundStyle(result.ok ? GoodStyle.green : GoodStyle.ink)
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .background((result.ok ? GoodStyle.green : GoodStyle.amber).opacity(0.16))
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .padding(.horizontal, 16)
            .padding(.top, 8)
        }
    }

    @ViewBuilder
    private var content: some View {
        if let page {
            switch page {
            case .vault: GoodVaultPage(store: store)
            case .profile: GoodProfilePage(store: store)
            case .pals: GoodPalsPage(store: store)
            case .privacy: GoodPrivacyPage(store: store)
            }
        } else if !store.data.authReady {
            VStack(spacing: 10) {
                Spacer()
                ProgressView().tint(GoodStyle.blue)
                Text("Checking your account…")
                    .font(.system(size: 14))
                    .foregroundStyle(GoodStyle.dim)
                Spacer()
            }
        } else if store.data.signedIn {
            GoodSettingsMain(store: store) { next in page = next }
        } else {
            GoodSignInView(store: store)
        }
    }

    private func pageTitle(_ page: GoodSettingsPage) -> String {
        switch page {
        case .vault: return "Vault"
        case .profile: return "Profile"
        case .pals: return "Pals"
        case .privacy: return "Privacy"
        }
    }
}

// MARK: - Field chrome

private struct GoodFieldChrome: ViewModifier {
    func body(content: Content) -> some View {
        content
            .font(.system(size: 16))
            .foregroundStyle(GoodStyle.ink)
            .tint(GoodStyle.blue)
            .padding(.horizontal, 12)
            .frame(minHeight: 46)
            .background(GoodStyle.card2)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

extension View {
    func goodFieldChrome() -> some View { modifier(GoodFieldChrome()) }
}

// MARK: - Sign in

struct GoodSignInView: View {
    @ObservedObject var store: GoodAccountStore
    @State private var mode: GoodAuthMode = .signIn
    @State private var email = ""
    @State private var password = ""
    @State private var name = ""
    @State private var busy = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text("Your account")
                    .font(.system(size: 28, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                    .padding(.top, 8)
                Text("An account keeps your name, messages and vault. The map, the feeds and the bulletin stay readable without one.")
                    .font(.system(size: 14))
                    .foregroundStyle(GoodStyle.dim)
                    .lineSpacing(2)
                formCard
                otherWays
                GoodAlertsCard()
                GoodBackupCard()
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 32)
        }
        .scrollDismissesKeyboard(.interactively)
        .onChange(of: store.result) { _ in busy = false }
        // Test hook: `-googleSignIn` presses Continue with Google on open.
        .task {
            guard ProcessInfo.processInfo.arguments.contains("-googleSignIn") else { return }
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            guard store.result == nil, !store.data.signedIn else { return }
            busy = true
            store.send(["type": "signInGoogle"])
        }
    }

    private var formCard: some View {
        GoodGroupCard {
            VStack(alignment: .leading, spacing: 11) {
                Picker("Account", selection: $mode) {
                    Text("Sign in").tag(GoodAuthMode.signIn)
                    Text("Create account").tag(GoodAuthMode.signUp)
                }
                .pickerStyle(.segmented)
                TextField("Email", text: $email)
                    .textInputAutocapitalization(.never)
                    .keyboardType(.emailAddress)
                    .autocorrectionDisabled()
                    .textContentType(.emailAddress)
                    .goodFieldChrome()
                if mode == .signUp {
                    TextField("Display name", text: $name)
                        .textInputAutocapitalization(.words)
                        .autocorrectionDisabled()
                        .goodFieldChrome()
                }
                SecureField("Password", text: $password)
                    .textContentType(mode == .signUp ? .newPassword : .password)
                    .goodFieldChrome()
                GoodPrimaryButton(
                    title: mode == .signIn ? "Sign in" : "Create account",
                    symbol: mode == .signIn ? "arrow.right.circle.fill" : "person.badge.plus"
                ) {
                    submit()
                }
                .disabled(busy)
                .opacity(busy ? 0.55 : 1)
                if mode == .signIn {
                    Button {
                        forgotPassword()
                    } label: {
                        Text("Forgot password?")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(GoodStyle.blue)
                            .frame(maxWidth: .infinity, minHeight: 30)
                    }
                    .buttonStyle(.plain)
                    .disabled(busy)
                }
            }
            .padding(14)
        }
    }

    private var otherWays: some View {
        VStack(spacing: 10) {
            GoodSecondaryButton(title: "Continue with Google", symbol: "g.circle.fill") {
                busy = true
                store.result = nil
                store.send(["type": "signInGoogle"])
            }
            .disabled(busy)
            .opacity(busy ? 0.55 : 1)
            GoodSecondaryButton(title: "Continue without an email", symbol: "person.crop.circle.badge.questionmark") {
                busy = true
                store.result = nil
                store.send(["type": "continueAnonymous"])
            }
            .disabled(busy)
            .opacity(busy ? 0.55 : 1)
            Text("Continuing without an email makes an account with no email address. The vault and its lists stay on this account.")
                .font(.system(size: 12))
                .foregroundStyle(GoodStyle.dim)
                .lineSpacing(2)
                .padding(.horizontal, 4)
        }
    }

    private func submit() {
        let mail = email.trimmingCharacters(in: .whitespacesAndNewlines)
        guard mail.contains("@") else {
            store.applyResult(ok: false, error: "Type the email for the account.", message: "")
            return
        }
        guard password.count >= 6 else {
            store.applyResult(ok: false, error: "The password needs at least 6 characters.", message: "")
            return
        }
        busy = true
        store.result = nil
        if mode == .signIn {
            store.send(["type": "signIn", "email": mail, "password": password])
        } else {
            store.send([
                "type": "signUp",
                "email": mail,
                "password": password,
                "name": name.trimmingCharacters(in: .whitespacesAndNewlines),
            ])
        }
    }

    private func forgotPassword() {
        let mail = email.trimmingCharacters(in: .whitespacesAndNewlines)
        busy = true
        store.result = nil
        store.send(["type": "forgotPassword", "email": mail])
    }
}

// MARK: - Signed-in settings

struct GoodSettingsMain: View {
    @ObservedObject var store: GoodAccountStore
    @ObservedObject private var prefs = GoodLayoutPrefs.shared
    let onOpen: (GoodSettingsPage) -> Void
    @State private var confirmDelete = false

    private var data: GoodAccountData { store.data }

    var body: some View {
        List {
            Section {
                profileHeader
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
            }
            Section {
                GoodSettingsRow(symbol: "archivebox.fill", title: "Vault", detail: "\(data.vault.count)", showsChevron: true) {
                    onOpen(.vault)
                }
                .listRowBackground(GoodStyle.card)
                GoodSettingsRow(symbol: "person.fill", title: "Profile", showsChevron: true) {
                    onOpen(.profile)
                }
                .listRowBackground(GoodStyle.card)
                GoodSettingsRow(
                    symbol: "bubble.left.and.bubble.right.fill",
                    title: "Messages",
                    detail: data.unread > 0 ? "\(data.unread) unread" : "",
                    showsChevron: true
                ) {
                    store.send(["type": "openMessages"])
                }
                .listRowBackground(GoodStyle.card)
                GoodSettingsRow(
                    symbol: "person.2.fill",
                    title: "Pals",
                    detail: data.requests.isEmpty ? "\(data.pals.count)" : "\(data.requests.count) waiting",
                    tint: GoodStyle.violet,
                    showsChevron: true
                ) {
                    onOpen(.pals)
                }
                .listRowBackground(GoodStyle.card)
                GoodSettingsRow(
                    symbol: "lock.shield.fill",
                    title: "Privacy",
                    detail: data.visibility == "private" ? "Private" : "Public",
                    tint: GoodStyle.green,
                    showsChevron: true
                ) {
                    onOpen(.privacy)
                }
                .listRowBackground(GoodStyle.card)
            }
            Section {
                Toggle(isOn: Binding(
                    get: { prefs.syncToAccount },
                    set: { on in
                        prefs.setSyncToAccount(on)
                        if on { store.send(["type": "syncCustomization", "layout": prefs.exportLayout()]) }
                    }
                )) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Sync customization to account")
                            .font(.system(size: 16))
                            .foregroundStyle(GoodStyle.ink)
                        Text("Carry your tabs, cards and look to your other devices.")
                            .font(.system(size: 12))
                            .foregroundStyle(GoodStyle.dim)
                    }
                }
                .tint(GoodStyle.blue)
                .listRowBackground(GoodStyle.card)
                GoodSettingsRow(symbol: "arrow.counterclockwise", title: "Replay customization", showsChevron: false) {
                    prefs.replayCustomize()
                    store.send(["type": "replayCustomization"])
                }
                .listRowBackground(GoodStyle.card)
            } header: {
                Text("Customization")
            }
            Section {
                GoodAlertsCard()
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
                GoodBackupCard()
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
            }
            Section {
                GoodSettingsRow(
                    symbol: "rectangle.portrait.and.arrow.right",
                    title: "Sign out",
                    tint: GoodStyle.red,
                    destructive: true,
                    showsChevron: false
                ) {
                    GoodVaultSession.shared.lock()
                    store.send(["type": "signOut"])
                }
                .listRowBackground(GoodStyle.card)
                GoodSettingsRow(
                    symbol: "trash.fill",
                    title: "Delete account",
                    tint: GoodStyle.red,
                    destructive: true,
                    showsChevron: false
                ) {
                    confirmDelete = true
                }
                .listRowBackground(GoodStyle.card)
            } footer: {
                Text("Deleting the account removes its profile, vault and pals. It cannot be undone.")
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .background(GoodStyle.bg)
        .confirmationDialog("Delete this account?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Delete account", role: .destructive) {
                GoodVaultSession.shared.lock()
                store.send(["type": "deleteAccount"])
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Its profile, vault and pals go with it.")
        }
    }

    private var profileHeader: some View {
        GoodGroupCard {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 12) {
                    Text(data.emoji)
                        .font(.system(size: 30))
                        .frame(width: 58, height: 58)
                        .background(GoodStyle.card2)
                        .clipShape(Circle())
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: 6) {
                            Circle()
                                .fill(goodPresenceColor(data.presence))
                                .frame(width: 8, height: 8)
                            Text(data.name.isEmpty ? "Anonymous" : data.name)
                                .font(.system(size: 20, weight: .bold))
                                .foregroundStyle(GoodStyle.ink)
                                .lineLimit(1)
                        }
                        Text("@\(data.handle) · #\(data.number)")
                            .font(.system(size: 12))
                            .foregroundStyle(GoodStyle.dim)
                            .lineLimit(1)
                        if !data.email.isEmpty {
                            Text(data.email)
                                .font(.system(size: 12))
                                .foregroundStyle(GoodStyle.dim)
                                .lineLimit(1)
                        }
                    }
                    Spacer(minLength: 4)
                }
                HStack(spacing: 8) {
                    stat("Pals", value: data.pals.count)
                    stat("Vault", value: data.vault.count)
                    stat("Unread", value: data.unread)
                }
            }
            .padding(14)
        }
    }

    private func stat(_ title: String, value: Int) -> some View {
        VStack(spacing: 2) {
            Text("\(value)")
                .font(.system(size: 17, weight: .bold))
                .foregroundStyle(GoodStyle.ink)
            Text(title)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(GoodStyle.dim)
        }
        .frame(maxWidth: .infinity, minHeight: 52)
        .background(GoodStyle.card2)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

// MARK: - Vault

struct GoodVaultChip: View {
    let title: String
    let on: Bool
    var symbol: String? = nil
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 5) {
                if let symbol {
                    Image(systemName: symbol).font(.system(size: 11, weight: .semibold))
                }
                Text(title).font(.system(size: 13, weight: .semibold)).lineLimit(1)
            }
            .foregroundStyle(on ? Color.white : GoodStyle.ink)
            .padding(.horizontal, 12)
            .frame(minHeight: 34)
            .background(on ? GoodStyle.blue : GoodStyle.card2)
            .clipShape(Capsule())
            .overlay(
                Capsule().strokeBorder(on ? Color.clear : GoodStyle.line, lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? [.isSelected] : [])
    }
}

struct GoodVaultRow: View {
    let item: GoodVaultItem
    let onPin: () -> Void
    let onDelete: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 8) {
                Text(item.kind == "place" ? "📍" : item.kind == "map" ? "🗺️" : "▤")
                    .font(.system(size: 16))
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.title)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(GoodStyle.ink)
                        .lineLimit(2)
                    if !item.summary.isEmpty {
                        Text(item.summary)
                            .font(.system(size: 12))
                            .foregroundStyle(GoodStyle.dim)
                            .lineLimit(2)
                    }
                    if !item.tags.isEmpty {
                        Text(item.tags.map { "#\($0)" }.joined(separator: " "))
                            .font(.system(size: 11))
                            .foregroundStyle(GoodStyle.dim)
                            .lineLimit(1)
                    }
                    if !item.folder.isEmpty {
                        Text("Folder \(item.folder)")
                            .font(.system(size: 11))
                            .foregroundStyle(GoodStyle.dim)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 4)
            }
            HStack(spacing: 10) {
                if !item.url.isEmpty {
                    Button("Open") { GoodLinks.open(item.url) }
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(GoodStyle.blue)
                        .buttonStyle(.plain)
                }
                Button(item.pinned ? "Unpin" : "Pin", action: onPin)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(GoodStyle.blue)
                    .buttonStyle(.plain)
                Spacer(minLength: 4)
                Button("Delete", action: onDelete)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(GoodStyle.red)
                    .buttonStyle(.plain)
            }
        }
        .padding(12)
        .background(GoodStyle.card)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(GoodStyle.line, lineWidth: 1)
        )
    }
}

struct GoodVaultPage: View {
    @ObservedObject var store: GoodAccountStore
    @ObservedObject private var session = GoodVaultSession.shared
    @State private var query = ""
    @State private var folderFilter = "all"
    @State private var tagFilter = ""
    @State private var viewingList = ""
    @State private var making = ""
    @State private var draftName = ""
    @State private var draftFolder = ""
    @State private var code = ""
    @State private var lockError = ""
    @State private var unlocking = false

    private var data: GoodAccountData { store.data }

    var body: some View {
        if let lock = data.vaultLock, !session.isUnlocked(data.uid) {
            lockedView(lock)
        } else {
            libraryView
        }
    }

    // MARK: Locked

    private func lockedView(_ lock: GoodVaultLock) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                GoodGroupCard {
                    VStack(alignment: .leading, spacing: 12) {
                        Image(systemName: "lock.fill")
                            .font(.system(size: 26, weight: .semibold))
                            .foregroundStyle(GoodStyle.blue)
                        Text("Vault locked")
                            .font(.system(size: 22, weight: .bold))
                            .foregroundStyle(GoodStyle.ink)
                        Text("Enter the \(lock.digits)-digit passcode for this account, or unlock with Face ID.")
                            .font(.system(size: 14))
                            .foregroundStyle(GoodStyle.dim)
                            .lineSpacing(2)
                        TextField("Passcode", text: $code)
                            .keyboardType(.numberPad)
                            .textContentType(.oneTimeCode)
                            .goodFieldChrome()
                            .onChange(of: code) { value in
                                let digitsOnly = String(value.filter(\.isNumber).prefix(lock.digits))
                                if digitsOnly != value { code = digitsOnly }
                                lockError = ""
                            }
                        if !lockError.isEmpty {
                            Text(lockError)
                                .font(.system(size: 13, weight: .medium))
                                .foregroundStyle(GoodStyle.red)
                        }
                        GoodPrimaryButton(title: unlocking ? "Checking…" : "Unlock", symbol: "lock.open.fill") {
                            unlockWithCode(lock)
                        }
                        .disabled(code.count != lock.digits || unlocking)
                        .opacity(code.count == lock.digits && !unlocking ? 1 : 0.55)
                        if GoodVaultSession.canUseDeviceOwner {
                            GoodSecondaryButton(
                                title: GoodVaultSession.canUseFaceID ? "Unlock with Face ID" : "Unlock with device passcode",
                                symbol: "faceid"
                            ) {
                                unlockWithDevice(lock)
                            }
                            .disabled(unlocking)
                        }
                    }
                    .padding(16)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, 32)
        }
    }

    private func unlockWithCode(_ lock: GoodVaultLock) {
        guard code.count == lock.digits else { return }
        let uid = data.uid
        if GoodVaultKey.matches(code, lock: lock, uid: uid) {
            code = ""
            lockError = ""
            session.unlock(uid)
        } else {
            lockError = "Wrong passcode"
            code = ""
        }
    }

    private func unlockWithDevice(_ lock: GoodVaultLock) {
        let uid = data.uid
        unlocking = true
        lockError = ""
        let context = LAContext()
        context.localizedCancelTitle = "Use passcode"
        context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "Unlock your vault") { success, _ in
            DispatchQueue.main.async {
                unlocking = false
                if success { session.unlock(uid) }
                else { lockError = "The vault stayed locked." }
            }
        }
    }

    // MARK: Library

    private var folders: [GoodVaultItem] { data.vault.filter { $0.kind == "vault-folder" } }
    private var lists: [GoodVaultItem] { data.vault.filter { $0.kind == "pin-list" } }
    private var places: [GoodVaultItem] { data.vault.filter { $0.kind == "place" } }
    private var others: [GoodVaultItem] {
        data.vault.filter { $0.kind != "place" && $0.kind != "pin-list" && $0.kind != "vault-folder" }
    }

    private var folderNames: [String] {
        var names: [String] = []
        for name in folders.map(\.title) where !names.contains(name) { names.append(name) }
        for item in data.vault where !item.folder.isEmpty && !names.contains(item.folder) { names.append(item.folder) }
        return names
    }

    private var listNames: [String] {
        var names: [String] = []
        let fromLists = lists.map(\.title)
        let fromPlaces = places.map { $0.listName.isEmpty ? "General" : $0.listName }
        for name in fromLists + fromPlaces where !name.isEmpty && !names.contains(name) { names.append(name) }
        return names
    }

    private var tags: [String] {
        var out: [String] = []
        for tag in data.vault.flatMap(\.tags) where !out.contains(tag) { out.append(tag) }
        return out
    }

    private var needle: String {
        query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }

    private func matches(_ item: GoodVaultItem) -> Bool {
        if !tagFilter.isEmpty && !item.tags.contains(tagFilter) { return false }
        if folderFilter != "all" {
            if folderFilter == "none" {
                if !item.folder.isEmpty { return false }
            } else if item.folder != folderFilter {
                return false
            }
        }
        if !needle.isEmpty {
            let hay = "\(item.title) \(item.summary) \(item.tags.joined(separator: " "))".lowercased()
            if !hay.contains(needle) { return false }
        }
        return true
    }

    private var filteredPlaces: [GoodVaultItem] { places.filter(matches) }
    private var visibleFolders: [GoodVaultItem] { viewingList.isEmpty ? folders.filter(matches) : [] }
    private var visibleOthers: [GoodVaultItem] { viewingList.isEmpty ? others.filter(matches) : [] }

    private var visibleLists: [String] {
        let names = viewingList.isEmpty ? listNames : listNames.filter { $0 == viewingList }
        return names.filter { name in
            if !viewingList.isEmpty { return true }
            let rows = filteredPlaces.filter { ($0.listName.isEmpty ? "General" : $0.listName) == name }
            if !rows.isEmpty { return true }
            if let record = lists.first(where: { $0.title == name }) { return matches(record) }
            return false
        }
    }

    private var libraryView: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                toolbar
                if !making.isEmpty { makeForm }
                filters
                folderRecords
                listSections
                otherSection
                if data.vault.isEmpty {
                    GoodEmptyLine(text: "Nothing saved yet. Make a list or a folder, or add a place.")
                } else if visibleLists.isEmpty && visibleFolders.isEmpty && visibleOthers.isEmpty {
                    GoodEmptyLine(text: "Nothing matches those filters.")
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, 36)
        }
        .scrollDismissesKeyboard(.interactively)
    }

    private var toolbar: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Lists, folders, icons and tags stay on this account.")
                .font(.system(size: 13))
                .foregroundStyle(GoodStyle.dim)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    GoodVaultChip(title: "Add a place", on: false, symbol: "mappin.and.ellipse") {
                        store.send(["type": "vaultAddPlace"])
                    }
                    GoodVaultChip(title: "New list", on: making == "list", symbol: "plus") {
                        making = making == "list" ? "" : "list"
                        draftName = ""
                        draftFolder = ""
                    }
                    GoodVaultChip(title: "New folder", on: making == "folder", symbol: "folder.badge.plus") {
                        making = making == "folder" ? "" : "folder"
                        draftName = ""
                    }
                    if data.vaultLock != nil {
                        GoodVaultChip(title: "Lock vault", on: false, symbol: "lock.fill") {
                            session.lock()
                        }
                    }
                }
            }
        }
    }

    private var makeForm: some View {
        GoodGroupCard {
            VStack(alignment: .leading, spacing: 10) {
                Text(making == "folder" ? "New folder" : "New list")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(GoodStyle.ink)
                TextField(making == "folder" ? "Folder name" : "List name", text: $draftName)
                    .goodFieldChrome()
                if making == "list" && !folderNames.isEmpty {
                    HStack(spacing: 8) {
                        Text("Folder")
                            .font(.system(size: 14))
                            .foregroundStyle(GoodStyle.dim)
                        Picker("Folder", selection: $draftFolder) {
                            Text("No folder").tag("")
                            ForEach(folderNames, id: \.self) { name in
                                Text(name).tag(name)
                            }
                        }
                        .pickerStyle(.menu)
                        .tint(GoodStyle.blue)
                    }
                }
                GoodPrimaryButton(title: making == "folder" ? "Create folder" : "Create list", symbol: "plus.circle.fill") {
                    createDraft()
                }
                .disabled(draftName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .opacity(draftName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? 0.55 : 1)
            }
            .padding(14)
        }
    }

    private func createDraft() {
        let name = draftName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return }
        if making == "folder" {
            store.send(["type": "vaultCreateFolder", "name": name])
        } else {
            store.send(["type": "vaultCreateList", "name": name, "folder": draftFolder])
            viewingList = name
        }
        draftName = ""
        draftFolder = ""
        making = ""
    }

    private var filters: some View {
        VStack(alignment: .leading, spacing: 8) {
            TextField("Search by name or tag", text: $query)
                .autocorrectionDisabled()
                .goodFieldChrome()
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    GoodVaultChip(title: "All folders", on: folderFilter == "all") {
                        folderFilter = "all"
                        viewingList = ""
                    }
                    GoodVaultChip(title: "No folder", on: folderFilter == "none") {
                        folderFilter = "none"
                        viewingList = ""
                    }
                    ForEach(folderNames, id: \.self) { name in
                        GoodVaultChip(title: name, on: folderFilter == name) {
                            folderFilter = folderFilter == name ? "all" : name
                            viewingList = ""
                        }
                    }
                }
            }
            if !tags.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        GoodVaultChip(title: "All tags", on: tagFilter.isEmpty) {
                            tagFilter = ""
                        }
                        ForEach(tags, id: \.self) { tag in
                            GoodVaultChip(title: "#\(tag)", on: tagFilter == tag) {
                                tagFilter = tagFilter == tag ? "" : tag
                            }
                        }
                    }
                }
            }
        }
    }

    @ViewBuilder
    private var folderRecords: some View {
        if !visibleFolders.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                ForEach(visibleFolders) { folder in
                    HStack(spacing: 8) {
                        Text("📁").font(.system(size: 16))
                        Text(folder.title)
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(GoodStyle.ink)
                            .lineLimit(1)
                        Spacer(minLength: 4)
                        Button("Delete folder") {
                            store.send(["type": "vaultDelete", "id": folder.id])
                        }
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(GoodStyle.red)
                        .buttonStyle(.plain)
                    }
                    .padding(12)
                    .background(GoodStyle.card)
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .strokeBorder(GoodStyle.line, lineWidth: 1)
                    )
                }
            }
            .padding(.top, 4)
        }
    }

    @ViewBuilder
    private var listSections: some View {
        ForEach(visibleLists, id: \.self) { name in
            listSection(name)
        }
    }

    private func listSection(_ name: String) -> some View {
        let rows = filteredPlaces.filter { ($0.listName.isEmpty ? "General" : $0.listName) == name }
        let record = lists.first { $0.title == name }
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Text(name)
                    .font(.system(size: 17, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                    .lineLimit(1)
                Spacer(minLength: 4)
                if viewingList.isEmpty {
                    Button("View") {
                        viewingList = name
                    }
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(GoodStyle.blue)
                    .buttonStyle(.plain)
                } else {
                    Button("All lists") {
                        viewingList = ""
                    }
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(GoodStyle.blue)
                    .buttonStyle(.plain)
                }
                if let record {
                    Button("Delete list") {
                        store.send(["type": "vaultDelete", "id": record.id])
                    }
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(GoodStyle.red)
                    .buttonStyle(.plain)
                }
            }
            if let record {
                Text(record.folder.isEmpty ? "No folder" : "Folder \(record.folder)")
                    .font(.system(size: 11))
                    .foregroundStyle(GoodStyle.dim)
            }
            if rows.isEmpty {
                Text("No places in this list yet.")
                    .font(.system(size: 13))
                    .foregroundStyle(GoodStyle.dim)
            } else {
                ForEach(rows) { item in
                    vaultRow(item)
                }
            }
        }
        .padding(.top, 6)
    }

    @ViewBuilder
    private var otherSection: some View {
        if !visibleOthers.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Text("Saved")
                    .font(.system(size: 17, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                ForEach(visibleOthers) { item in
                    vaultRow(item)
                }
            }
            .padding(.top, 6)
        }
    }

    private func vaultRow(_ item: GoodVaultItem) -> some View {
        GoodVaultRow(
            item: item,
            onPin: { store.send(["type": "vaultPin", "id": item.id, "pinned": !item.pinned]) },
            onDelete: { store.send(["type": "vaultDelete", "id": item.id]) }
        )
    }
}

// MARK: - Profile

struct GoodProfilePage: View {
    @ObservedObject var store: GoodAccountStore
    @State private var name: String
    @State private var bio: String
    @State private var tagline: String
    @State private var presence: String
    @State private var discoverable: Bool

    init(store: GoodAccountStore) {
        self.store = store
        let data = store.data
        _name = State(initialValue: data.name)
        _bio = State(initialValue: data.bio)
        _tagline = State(initialValue: data.tagline)
        _presence = State(initialValue: data.presence)
        _discoverable = State(initialValue: data.discoverable)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                GoodGroupCard {
                    VStack(alignment: .leading, spacing: 11) {
                        Text("Display name")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(GoodStyle.dim)
                        TextField("Display name", text: $name)
                            .textInputAutocapitalization(.words)
                            .goodFieldChrome()
                        Text("Bio")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(GoodStyle.dim)
                        TextField("A short bio other people can see", text: $bio, axis: .vertical)
                            .lineLimit(2...4)
                            .goodFieldChrome()
                            .frame(minHeight: 70, alignment: .topLeading)
                        Text("Bulletin tagline")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(GoodStyle.dim)
                        TextField("A title under your name on the board", text: $tagline)
                            .goodFieldChrome()
                        Text("Status")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(GoodStyle.dim)
                        Picker("Status", selection: $presence) {
                            Text("Online").tag("online")
                            Text("Away").tag("away")
                            Text("Busy").tag("busy")
                            Text("Invisible").tag("incognito")
                            Text("Offline").tag("offline")
                        }
                        .pickerStyle(.segmented)
                        Toggle("Let other people find me and send messages", isOn: $discoverable)
                            .font(.system(size: 14))
                            .foregroundStyle(GoodStyle.ink)
                            .tint(GoodStyle.blue)
                        GoodPrimaryButton(title: "Save profile", symbol: "checkmark.circle.fill") {
                            save()
                        }
                        .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        .opacity(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? 0.55 : 1)
                    }
                    .padding(14)
                }
                Text("Username @\(store.data.handle) · Account #\(store.data.number). Your email stays off your public profile.")
                    .font(.system(size: 12))
                    .foregroundStyle(GoodStyle.dim)
                    .lineSpacing(2)
                    .padding(.horizontal, 4)
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, 32)
        }
        .scrollDismissesKeyboard(.interactively)
    }

    private func save() {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        store.send([
            "type": "profileSave",
            "displayName": trimmed,
            "bio": bio,
            "tagline": tagline,
            "presence": presence,
            "discoverable": discoverable,
        ])
    }
}

// MARK: - Pals

struct GoodPalsPage: View {
    @ObservedObject var store: GoodAccountStore

    private var data: GoodAccountData { store.data }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                if !data.requests.isEmpty {
                    requestsCard
                }
                palsCard
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, 32)
        }
    }

    private var requestsCard: some View {
        GoodGroupCard {
            VStack(alignment: .leading, spacing: 0) {
                Text("Requests")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(GoodStyle.dim)
                    .padding(.horizontal, 14)
                    .padding(.top, 12)
                    .padding(.bottom, 4)
                ForEach(data.requests) { request in
                    HStack(spacing: 10) {
                        Text(request.emoji)
                            .font(.system(size: 18))
                            .frame(width: 36, height: 36)
                            .background(GoodStyle.card2)
                            .clipShape(Circle())
                        Text(request.name)
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(GoodStyle.ink)
                            .lineLimit(1)
                        Spacer(minLength: 4)
                        Button("Accept") {
                            store.send(["type": "palAccept", "id": request.id])
                        }
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(GoodStyle.blue)
                        .buttonStyle(.plain)
                        Button("Decline") {
                            store.send(["type": "palDecline", "id": request.id])
                        }
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(GoodStyle.dim)
                        .buttonStyle(.plain)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 8)
                    GoodSettingsDivider()
                }
            }
        }
    }

    private var palsCard: some View {
        GoodGroupCard {
            VStack(alignment: .leading, spacing: 0) {
                Text("Pals")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(GoodStyle.dim)
                    .padding(.horizontal, 14)
                    .padding(.top, 12)
                    .padding(.bottom, 4)
                if data.pals.isEmpty {
                    Text("No pals yet. Open a profile and ask there.")
                        .font(.system(size: 14))
                        .foregroundStyle(GoodStyle.dim)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 12)
                } else {
                    ForEach(data.pals) { pal in
                        HStack(spacing: 10) {
                            Text(pal.emoji)
                                .font(.system(size: 18))
                                .frame(width: 36, height: 36)
                                .background(GoodStyle.card2)
                                .clipShape(Circle())
                            VStack(alignment: .leading, spacing: 1) {
                                Text(pal.name)
                                    .font(.system(size: 15, weight: .semibold))
                                    .foregroundStyle(GoodStyle.ink)
                                    .lineLimit(1)
                                Text(goodPresenceLabel(pal.presence))
                                    .font(.system(size: 11))
                                    .foregroundStyle(GoodStyle.dim)
                            }
                            Spacer(minLength: 4)
                            Button("Remove") {
                                store.send(["type": "palRemove", "uid": pal.id])
                            }
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(GoodStyle.red)
                            .buttonStyle(.plain)
                        }
                        .padding(.horizontal, 14)
                        .padding(.vertical, 8)
                        GoodSettingsDivider()
                    }
                }
            }
        }
    }
}

// MARK: - Privacy

struct GoodPrivacyPage: View {
    @ObservedObject var store: GoodAccountStore
    @State private var visibility: String
    @State private var searchable: Bool
    @State private var showPals: String

    init(store: GoodAccountStore) {
        self.store = store
        let data = store.data
        _visibility = State(initialValue: data.visibility)
        _searchable = State(initialValue: data.searchable)
        _showPals = State(initialValue: data.showPals)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                GoodGroupCard {
                    VStack(alignment: .leading, spacing: 12) {
                        Text("Profile")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(GoodStyle.dim)
                        Picker("Profile visibility", selection: $visibility) {
                            Text("Public").tag("public")
                            Text("Private").tag("private")
                        }
                        .pickerStyle(.segmented)
                        Text("Public lets anyone read the profile. Private keeps its posts for pals only.")
                            .font(.system(size: 12))
                            .foregroundStyle(GoodStyle.dim)
                            .lineSpacing(2)
                        Toggle("Let other people find my profile", isOn: $searchable)
                            .font(.system(size: 15))
                            .foregroundStyle(GoodStyle.ink)
                            .tint(GoodStyle.blue)
                        Text("Who can see posts")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(GoodStyle.dim)
                        Picker("Who can see posts", selection: $showPals) {
                            Text("Everyone").tag("everyone")
                            Text("Pals only").tag("pals")
                            Text("Nobody").tag("nobody")
                        }
                        .pickerStyle(.segmented)
                        GoodPrimaryButton(title: "Save privacy", symbol: "checkmark.circle.fill") {
                            store.send([
                                "type": "privacySave",
                                "visibility": visibility,
                                "searchable": searchable,
                                "showPals": showPals,
                            ])
                        }
                    }
                    .padding(14)
                }
                Text("Privacy travels with the account, so every device reads the same answer.")
                    .font(.system(size: 12))
                    .foregroundStyle(GoodStyle.dim)
                    .lineSpacing(2)
                    .padding(.horizontal, 4)
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, 32)
        }
    }
}
