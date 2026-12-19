import Foundation
import SwiftUI
import UIKit

/// The first-launch tour, drawn as a Windows XP wizard window. Each page says
/// what one part of Good Palantir does. Skip or the title bar X leaves at once.
/// `-showIntro` and `-introStep N` replay it for previews.
struct IntroSequenceView: View {
    let onFinish: () -> Void

    @State private var index: Int
    @State private var opened = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private let cards = IntroCard.all

    init(onFinish: @escaping () -> Void) {
        self.onFinish = onFinish
        let step = UserDefaults.standard.integer(forKey: "introStep")
        _index = State(initialValue: min(max(step, 0), IntroCard.all.count - 1))
    }

    var body: some View {
        ZStack {
            DesktopBackground()
                .ignoresSafeArea()

            window
                .frame(maxWidth: 470)
                .padding(.horizontal, 12)
                .padding(.vertical, 16)
                .opacity(opened ? 1 : 0)
                .scaleEffect(opened ? 1 : 0.97)
                .animation(reduceMotion ? nil : .easeOut(duration: 0.22), value: opened)
        }
        .onAppear {
            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.22)) {
                opened = true
            }
        }
    }

    private var window: some View {
        VStack(spacing: 0) {
            titleBar
            page
            footer
        }
        .background(Color(hex: 0xECE9D8))
        .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 7, style: .continuous)
                .strokeBorder(Color(hex: 0x0831D9), lineWidth: 1)
        )
        .shadow(color: .black.opacity(0.45), radius: 22, x: 0, y: 12)
    }

    private var titleBar: some View {
        HStack(spacing: 6) {
            XpIconView(name: "my-computer", size: 16)
            Text("Good Palantir")
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle(.white)
                .shadow(color: .black.opacity(0.55), radius: 0, x: 1, y: 1)
            Spacer(minLength: 8)
            Button {
                finish()
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 9, weight: .heavy))
                    .foregroundStyle(.white)
                    .frame(width: 21, height: 19)
                    .background(
                        LinearGradient(
                            colors: [Color(hex: 0xF2A58D), Color(hex: 0xD25B3D), Color(hex: 0xA9341D)],
                            startPoint: .top,
                            endPoint: .bottom
                        )
                    )
                    .clipShape(RoundedRectangle(cornerRadius: 3, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 3, style: .continuous)
                            .strokeBorder(Color(hex: 0x7A1A1A), lineWidth: 1)
                    )
            }
            .buttonStyle(XpPressStyle())
            .accessibilityLabel("Skip the tour")
        }
        .padding(.horizontal, 6)
        .frame(height: 27)
        .background(
            LinearGradient(
                colors: [
                    Color(hex: 0x0A5AD6),
                    Color(hex: 0x1C6FE0),
                    Color(hex: 0x0B46AD),
                    Color(hex: 0x0A3F9E),
                ],
                startPoint: .top,
                endPoint: .bottom
            )
        )
    }

    private var page: some View {
        VStack(spacing: 0) {
            banner
            content
        }
        .background(Color.white)
        .overlay(
            Rectangle()
                .stroke(Color(hex: 0x7F9DB9), lineWidth: 1)
        )
        .padding(10)
        .id(index)
        .transition(
            reduceMotion
                ? .identity
                : .opacity.combined(with: .scale(scale: 0.985))
        )
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.2), value: index)
    }

    private var banner: some View {
        HStack(alignment: .center, spacing: 10) {
            XpIconView(name: cards[index].icon, size: 32)
            VStack(alignment: .leading, spacing: 2) {
                Text(cards[index].title)
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(.white)
                    .minimumScaleFactor(0.8)
                    .lineLimit(2)
                Text(cards[index].subtitle)
                    .font(.system(size: 11))
                    .foregroundStyle(.white.opacity(0.9))
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            LinearGradient(
                colors: [Color(hex: 0x0A5AD6), Color(hex: 0x1C6FE0), Color(hex: 0x0B46AD)],
                startPoint: .top,
                endPoint: .bottom
            )
        )
        .overlay(alignment: .top) {
            Rectangle()
                .fill(Color.white.opacity(0.22))
                .frame(height: 1)
        }
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(cards[index].heading)
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle(Color(hex: 0x003399))
            Text(cards[index].body)
                .font(.system(size: 12))
                .foregroundStyle(Color.black)
                .lineSpacing(2)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, 7)
            VStack(alignment: .leading, spacing: 8) {
                ForEach(cards[index].points.indices, id: \.self) { i in
                    pointRow(cards[index].points[i])
                }
            }
            .padding(.top, 12)
        }
        .padding(14)
        .frame(maxWidth: .infinity, minHeight: 200, alignment: .topLeading)
    }

    private func pointRow(_ text: String) -> some View {
        HStack(alignment: .top, spacing: 8) {
            Circle()
                .fill(Color(hex: 0x0A5AD6))
                .frame(width: 5, height: 5)
                .padding(.top, 4)
            Text(text)
                .font(.system(size: 12))
                .foregroundStyle(Color.black)
                .lineSpacing(2)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
    }

    private var footer: some View {
        HStack(spacing: 6) {
            Text("Step \(index + 1) of \(cards.count)")
                .font(.system(size: 10))
                .foregroundStyle(Color(hex: 0x4A4A44))
                .fixedSize()
            stepsBar
            Spacer(minLength: 4)
            if index > 0 {
                XpButton(title: "Back", arrow: .left) { move(to: index - 1) }
            }
            if index < cards.count - 1 {
                XpButton(title: "Next", arrow: .right, isDefault: true) { move(to: index + 1) }
                XpButton(title: "Skip") { finish() }
            } else {
                XpButton(title: "Finish", isDefault: true) { finish() }
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.2), value: index)
    }

    private var stepsBar: some View {
        HStack(spacing: 2) {
            ForEach(cards.indices, id: \.self) { i in
                Rectangle()
                    .fill(i <= index ? Color(hex: 0x2FAE3C) : Color(hex: 0xE3E0D1))
                    .frame(width: 7, height: 8)
            }
        }
        .padding(2)
        .background(Color.white)
        .overlay(
            Rectangle()
                .stroke(Color(hex: 0x7F9DB9), lineWidth: 1)
        )
    }

    private func move(to next: Int) {
        guard cards.indices.contains(next), next != index else { return }
        withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.2)) {
            index = next
        }
    }

    private func finish() {
        onFinish()
    }
}

private struct DesktopBackground: View {
    var body: some View {
        RadialGradient(
            colors: [Color(hex: 0x6F9FE0), Color(hex: 0x3B6FB5), Color(hex: 0x1C4278)],
            center: UnitPoint(x: 0.5, y: -0.12),
            startRadius: 0,
            endRadius: 620
        )
    }
}

private struct XpIconView: View {
    let name: String
    let size: CGFloat

    var body: some View {
        if let url = Bundle.main.url(
            forResource: "\(name)-32",
            withExtension: "png",
            subdirectory: "public/xp-icons"
        ), let image = UIImage(contentsOfFile: url.path) {
            Image(uiImage: image)
                .interpolation(.none)
                .resizable()
                .frame(width: size, height: size)
                .accessibilityHidden(true)
        } else {
            Color.clear.frame(width: size, height: size)
        }
    }
}

private enum Arrow: Equatable {
    case left
    case right
}

private struct XpButton: View {
    let title: String
    var arrow: Arrow?
    var isDefault = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 4) {
                if arrow == .left {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 9, weight: .bold))
                }
                Text(title)
                    .font(.system(size: 12))
                if arrow == .right {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 9, weight: .bold))
                }
            }
            .foregroundStyle(Color.black)
            .padding(.horizontal, 9)
            .frame(minWidth: 50, minHeight: 23)
            .background(
                RoundedRectangle(cornerRadius: 3, style: .continuous)
                    .fill(
                        LinearGradient(
                            colors: [Color.white, Color(hex: 0xF2F1E8), Color(hex: 0xE3E0D1)],
                            startPoint: .top,
                            endPoint: .bottom
                        )
                    )
            )
            .overlay(
                RoundedRectangle(cornerRadius: 3, style: .continuous)
                    .strokeBorder(
                        isDefault ? Color(hex: 0x0A3F9E) : Color(hex: 0x003C74),
                        lineWidth: isDefault ? 1.5 : 1
                    )
            )
        }
        .buttonStyle(XpPressStyle())
        .accessibilityLabel(title)
    }
}

private struct XpPressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(configuration.isPressed ? 0.8 : 1)
            .animation(.easeOut(duration: 0.08), value: configuration.isPressed)
    }
}

private struct IntroCard {
    let icon: String
    let title: String
    let subtitle: String
    let heading: String
    let body: String
    let points: [String]

    static let all: [IntroCard] = [
        IntroCard(
            icon: "my-computer",
            title: "Welcome to Good Palantir",
            subtitle: "A short tour",
            heading: "What this app does",
            body: "Good Palantir keeps news, maps, cases and crime data in one app. This tour shows where each part is and what it does.",
            points: [
                "Click Next and Back to move through the tour.",
                "Click Skip to go straight to the app.",
                "You can switch tabs at the bottom of the screen.",
            ]
        ),
        IntroCard(
            icon: "system-properties",
            title: "Home",
            subtitle: "Tab 1 of 5",
            heading: "What is happening now",
            body: "The Home tab shows the current alert level, recent headlines and hazard reports. Links open the original source.",
            points: [
                "Alert level and a short summary.",
                "Recent headlines with links to the source.",
                "More screens, like Crime, Bulletin and Tools, are under the ... button.",
            ]
        ),
        IntroCard(
            icon: "earth",
            title: "Maps",
            subtitle: "Tab 2 of 5",
            heading: "Live events on a map",
            body: "The Maps tab puts live events on a map. Turn layers on and off to choose what you see, and tap an item for details.",
            points: [
                "News, crime, weather and conflict layers.",
                "Live cameras, ships and aircraft.",
                "Print or share a map.",
            ]
        ),
        IntroCard(
            icon: "internet-properties",
            title: "News",
            subtitle: "Tab 3 of 5",
            heading: "News and posts",
            body: "The News tab collects stories, videos and posts from X in one list. Each item links to the page it came from.",
            points: [
                "News from many sources in one list.",
                "Videos and live broadcasts.",
                "X posts with links to the original.",
            ]
        ),
        IntroCard(
            icon: "folder-closed",
            title: "Batman Mode",
            subtitle: "Tab 4 of 5",
            heading: "Keep your case work",
            body: "Batman Mode is where you keep a case. Add notes, links and places, then view the case on a board, a timeline or in a report.",
            points: [
                "Board, timeline and evidence list.",
                "Reports you can save, export or share.",
                "Search and web tools for a case.",
            ]
        ),
        IntroCard(
            icon: "user-accounts",
            title: "Account",
            subtitle: "Tab 5 of 5",
            heading: "Sign in and settings",
            body: "The Account tab is where you sign in and change your settings. You can use a Google account or an email address.",
            points: [
                "Sign in with Google or email.",
                "Saved places, points and cases.",
                "Pals, messages and settings.",
            ]
        ),
        IntroCard(
            icon: "folder-open",
            title: "Ready to start",
            subtitle: "End of tour",
            heading: "Open the app",
            body: "Click Finish to go to the Home tab. You can sign in at any time from the Account tab.",
            points: [
                "Tabs are at the bottom of the screen.",
                "More screens are under the ... button.",
                "Saved data is shown when the network is slow.",
            ]
        ),
    ]
}

private extension Color {
    init(hex: UInt32) {
        self.init(
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255
        )
    }
}
