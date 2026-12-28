import Carbon
import ControlCenterCore
import Foundation

final class HotKeyCenter {
    private static let modifierMask: UInt32 = HotKeyCombo.command | HotKeyCombo.shift | HotKeyCombo.option | HotKeyCombo.control

    private let onPress: (HotKeyAction) -> Void
    private var references: [HotKeyAction: EventHotKeyRef] = [:]
    private var handler: EventHandlerRef?
    private(set) var current: [HotKeyAction: HotKeyCombo] = [:]

    init(onPress: @escaping (HotKeyAction) -> Void) {
        self.onPress = onPress

        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        let context = Unmanaged.passUnretained(self).toOpaque()

        InstallEventHandler(GetApplicationEventTarget(), { _, event, context in
            var identifier = EventHotKeyID()
            let status = GetEventParameter(
                event,
                EventParamName(kEventParamDirectObject),
                EventParamType(typeEventHotKeyID),
                nil,
                MemoryLayout<EventHotKeyID>.size,
                nil,
                &identifier
            )

            guard let context, status == noErr, let action = HotKeyAction(rawValue: identifier.id) else {
                return noErr
            }

            let center = Unmanaged<HotKeyCenter>.fromOpaque(context).takeUnretainedValue()

            DispatchQueue.main.async {
                center.onPress(action)
            }

            return noErr
        }, 1, &spec, context, &handler)
    }

    @discardableResult
    func register(_ combo: HotKeyCombo?, for action: HotKeyAction) -> Bool {
        let previous = current[action]

        unregisterReference(action)

        guard let combo else {
            current[action] = nil

            return true
        }

        if registerReference(combo, for: action) {
            current[action] = combo

            return true
        }

        if let previous {
            registerReference(previous, for: action)
        }

        return false
    }

    func suspend() {
        HotKeyAction.allCases.forEach(unregisterReference)
    }

    func resume() {
        for (action, combo) in current where references[action] == nil {
            registerReference(combo, for: action)
        }
    }

    func isTakenBySystem(_ combo: HotKeyCombo) -> Bool {
        var list: Unmanaged<CFArray>?

        guard CopySymbolicHotKeys(&list) == noErr, let entries = list?.takeRetainedValue() as? [[String: Any]] else {
            return false
        }

        return entries.contains { entry in
            let isEnabled = (entry[kHISymbolicHotKeyEnabled as String] as? Bool) ?? false
            let keyCode = (entry[kHISymbolicHotKeyCode as String] as? Int).map { UInt32($0) }
            let modifiers = (entry[kHISymbolicHotKeyModifiers as String] as? Int).map { UInt32($0) & Self.modifierMask }

            return isEnabled && keyCode == combo.keyCode && modifiers == combo.modifiers & Self.modifierMask
        }
    }

    @discardableResult
    private func registerReference(_ combo: HotKeyCombo, for action: HotKeyAction) -> Bool {
        var created: EventHotKeyRef?
        let identifier = EventHotKeyID(signature: OSType(0x4343_4343), id: action.rawValue)
        let status = RegisterEventHotKey(combo.keyCode, combo.modifiers, identifier, GetApplicationEventTarget(), 0, &created)

        guard status == noErr, let created else {
            return false
        }

        references[action] = created

        return true
    }

    private func unregisterReference(_ action: HotKeyAction) {
        if let reference = references.removeValue(forKey: action) {
            UnregisterEventHotKey(reference)
        }
    }
}
