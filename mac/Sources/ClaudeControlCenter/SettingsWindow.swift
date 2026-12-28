import AppKit
import ControlCenterCore
import SwiftUI

final class SettingsModel: ObservableObject {
    @Published var hotKeyCombos: [HotKeyAction: HotKeyCombo]
    @Published var recording: HotKeyAction?
    @Published var error: String?
    @Published var launchAtLogin: Bool
    @Published var notificationsBlocked = false

    var onHotKeyChange: (() -> Void)?
    weak var window: NSWindow?

    private let hotKeys: HotKeyCenter
    private let alerts: AlertCenter
    private var monitor: Any?

    init(hotKeys: HotKeyCenter, alerts: AlertCenter) {
        self.hotKeys = hotKeys
        self.alerts = alerts
        hotKeyCombos = hotKeys.current
        launchAtLogin = LoginItem.isEnabled
    }

    func startRecording(_ action: HotKeyAction) {
        stopRecording()
        error = nil
        recording = action
        hotKeys.suspend()
        monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self, event.window === self.window else {
                return event
            }

            self.capture(event)

            return nil
        }
    }

    func stopRecording() {
        guard recording != nil else {
            return
        }

        if let monitor {
            NSEvent.removeMonitor(monitor)
        }

        monitor = nil
        recording = nil
        hotKeys.resume()
    }

    func clear(_ action: HotKeyAction) {
        error = nil
        assign(nil, to: action)
    }

    func setLaunchAtLogin(_ isOn: Bool) {
        LoginItem.set(isOn)
        launchAtLogin = LoginItem.isEnabled
    }

    func refresh() {
        launchAtLogin = LoginItem.isEnabled
        alerts.isBlocked { [weak self] isBlocked in
            self?.notificationsBlocked = isBlocked
        }
    }

    func openNotificationSettings() {
        AlertCenter.openSystemSettings()
    }

    func sendTest() {
        alerts.postTest()
    }

    private func assign(_ combo: HotKeyCombo?, to action: HotKeyAction) {
        guard hotKeys.register(combo, for: action) else {
            error = "Це поєднання вже зайняте"

            return
        }

        hotKeyCombos = hotKeys.current
        Preferences.setHotKey(combo, for: action)
        onHotKeyChange?()
    }

    private func capture(_ event: NSEvent) {
        guard let action = recording else {
            return
        }

        let flags = event.modifierFlags.intersection([.command, .shift, .option, .control])

        if event.keyCode == 53, flags.isEmpty {
            stopRecording()

            return
        }

        let combo = HotKeyCombo(keyCode: UInt32(event.keyCode), modifiers: carbonModifiers(flags))

        guard combo.isAcceptable else {
            error = "Без ⌘, ⌃ або ⌥ можна задати лише ` , § або F1–F20"

            return
        }

        guard !hotKeys.isTakenBySystem(combo) else {
            error = "Це поєднання вже зайняте"

            return
        }

        guard otherAction(using: combo, in: hotKeys.current, except: action) == nil else {
            error = "Це поєднання вже задане для іншої дії"

            return
        }

        stopRecording()
        assign(combo, to: action)
    }

    private func carbonModifiers(_ flags: NSEvent.ModifierFlags) -> UInt32 {
        let pairs: [(NSEvent.ModifierFlags, UInt32)] = [
            (.command, HotKeyCombo.command),
            (.shift, HotKeyCombo.shift),
            (.option, HotKeyCombo.option),
            (.control, HotKeyCombo.control),
        ]

        return pairs.filter { flags.contains($0.0) }.reduce(0) { $0 | $1.1 }
    }
}

struct SettingsView: View {
    @ObservedObject var model: SettingsModel

    private func hotKeyRow(_ title: String, _ action: HotKeyAction) -> some View {
        let isRecording = model.recording == action
        let combo = model.hotKeyCombos[action]

        return LabeledContent(title) {
            HStack {
                Text(isRecording ? "Натисни поєднання…" : (combo?.display ?? "не задано"))
                    .monospaced()

                if action == .newTask, combo != nil, !isRecording {
                    Button("Прибрати") {
                        model.clear(action)
                    }
                }

                Button(isRecording ? "Скасувати" : "Змінити") {
                    if isRecording {
                        model.stopRecording()
                    } else {
                        model.startRecording(action)
                    }
                }
            }
        }
    }

    var body: some View {
        Form {
            Section {
                hotKeyRow("Показати або сховати панель", .panel)
                hotKeyRow("Нова задача", .newTask)

                if let error = model.error {
                    Text(error).foregroundStyle(.red)
                }

                if model.recording == nil, model.hotKeyCombos.values.contains(where: \.swallowsTyping) {
                    Text("Символ клавіші без ⌘, ⌃ чи ⌥ не друкується в жодній програмі.")
                        .foregroundStyle(.orange)
                }

                Text("Клавіші діють у будь-якій програмі. У самій панелі нову задачу відкриває ще й ⌘N.")
                    .foregroundStyle(.secondary)
            }

            Section {
                Toggle("Запускати під час входу", isOn: Binding(
                    get: { model.launchAtLogin },
                    set: { model.setLaunchAtLogin($0) }
                ))
            }

            Section {
                if model.notificationsBlocked {
                    Text("Сповіщення для програми вимкнені в macOS.").foregroundStyle(.red)
                    Button("Відкрити налаштування сповіщень macOS") {
                        model.openNotificationSettings()
                    }
                }

                Button("Надіслати тестове сповіщення") {
                    model.sendTest()
                }

                Text("Про які події сповіщати, налаштовується в панелі: кнопка «Сповіщення» у шапці.")
                    .foregroundStyle(.secondary)
            }
        }
        .formStyle(.grouped)
        .frame(width: SettingsWindowController.size.width, height: SettingsWindowController.size.height)
    }
}

final class SettingsWindowController: NSObject, NSWindowDelegate {
    static let size = CGSize(width: 520, height: 430)

    let model: SettingsModel

    private lazy var window: NSWindow = {
        let window = NSWindow(
            contentRect: NSRect(origin: .zero, size: Self.size),
            styleMask: [.titled, .closable],
            backing: .buffered,
            defer: false
        )

        window.contentView = NSHostingView(rootView: SettingsView(model: model))
        window.title = "Налаштування Claude Control Center"
        window.isReleasedWhenClosed = false
        window.delegate = self
        model.window = window

        return window
    }()

    init(model: SettingsModel) {
        self.model = model
    }

    func windowWillClose(_ notification: Notification) {
        model.stopRecording()
    }

    func windowDidResignKey(_ notification: Notification) {
        model.stopRecording()
    }

    func show() {
        model.refresh()
        NSApp.activate()
        window.center()
        window.makeKeyAndOrderFront(nil)
    }
}
