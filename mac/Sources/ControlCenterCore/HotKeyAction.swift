public enum HotKeyAction: UInt32, CaseIterable, Sendable {
    case panel = 1
    case newTask = 2
}

public func otherAction(
    using combo: HotKeyCombo,
    in assigned: [HotKeyAction: HotKeyCombo],
    except action: HotKeyAction
) -> HotKeyAction? {
    assigned.first { $0.key != action && $0.value == combo }?.key
}
