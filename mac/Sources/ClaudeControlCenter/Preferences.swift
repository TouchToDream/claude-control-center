import ControlCenterCore
import Foundation
import ServiceManagement

enum Preferences {
    private static let defaults = UserDefaults.standard

    static func hotKey(for action: HotKeyAction) -> HotKeyCombo? {
        decode(key(for: action))
    }

    static func setHotKey(_ combo: HotKeyCombo?, for action: HotKeyAction) {
        encode(combo, forKey: key(for: action))
    }

    static var layout: WindowLayout {
        get { decode("layout") ?? .initial }
        set { encode(newValue, forKey: "layout") }
    }

    static var didSetUpLoginItem: Bool {
        get { defaults.bool(forKey: "didSetUpLoginItem") }
        set { defaults.set(newValue, forKey: "didSetUpLoginItem") }
    }

    private static func key(for action: HotKeyAction) -> String {
        switch action {
        case .panel: "hotKey"
        case .newTask: "newTaskHotKey"
        }
    }

    private static func decode<Value: Decodable>(_ key: String) -> Value? {
        defaults.data(forKey: key).flatMap { try? JSONDecoder().decode(Value.self, from: $0) }
    }

    private static func encode<Value: Encodable>(_ value: Value?, forKey key: String) {
        if let value, let data = try? JSONEncoder().encode(value) {
            defaults.set(data, forKey: key)
        } else {
            defaults.removeObject(forKey: key)
        }
    }
}

enum LoginItem {
    static var isEnabled: Bool {
        SMAppService.mainApp.status == .enabled
    }

    @discardableResult
    static func set(_ isOn: Bool) -> Bool {
        do {
            if isOn {
                try SMAppService.mainApp.register()
            } else {
                try SMAppService.mainApp.unregister()
            }

            return true
        } catch {
            NSLog("Claude Control Center: login item change failed: \(error.localizedDescription)")

            return false
        }
    }
}
