import Testing
@testable import ControlCenterCore

@Test func aComboBelongsToOneAction() {
    let combo = HotKeyCombo(keyCode: 10, modifiers: 0)
    let withCommand = HotKeyCombo(keyCode: 10, modifiers: HotKeyCombo.command)
    let assigned: [HotKeyAction: HotKeyCombo] = [.panel: combo]

    #expect(otherAction(using: combo, in: assigned, except: .newTask) == .panel)
    #expect(otherAction(using: combo, in: assigned, except: .panel) == nil)
    #expect(otherAction(using: withCommand, in: assigned, except: .newTask) == nil)
}
