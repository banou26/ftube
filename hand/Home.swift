import XCTest

// The hand on the phone. Takes the commands written to <folder>/cmd/<n>, one file after another, and writes what came of each to
// <folder>/said/<n>. One line is one command, a place is given as two numbers from 0 to 1:
//   app <bundle id>            the app the next commands are about          launch|activate|terminate <bundle id>
//   tap <label>                the last element of that label or name       taplike <part>    the last whose label contains it
//   hold <seconds> <label>     a long press                                 xy <x> <y>        a tap at a place of the screen
//   press <x> <y> <seconds>    a long press at a place                      double <x> <y>    a double tap at a place
//   drag <x> <y> <x> <y> [seconds before] [seconds after]                   turn left|right|down|up
//   type <text>                into what has the focus                      home              the home button
//   swipe up|down|left|right   over the app                                 lock              the button at the side
//   dump                       every element of the app                     frame             where the app is
//   list <part>                the elements whose label contains it         wait <seconds>    nothing
/// XCTest's own doubleTap is quicker than any finger, and two calls of tap() are slower, so the moments are given one by one
func taps(_ point: CGPoint, between: Double, count: Int) -> String {
  guard let pathKind = NSClassFromString("XCPointerEventPath"), let recordKind = NSClassFromString("XCSynthesizedEventRecord") else { return "no such classes" }
  let alloc = NSSelectorFromString("alloc")
  func made(_ kind: AnyClass) -> NSObject { (kind as AnyObject).perform(alloc)!.takeUnretainedValue() as! NSObject }
  typealias InitRecord = @convention(c) (AnyObject, Selector, NSString, Int) -> Unmanaged<AnyObject>
  typealias InitPath = @convention(c) (AnyObject, Selector, CGPoint, Double) -> Unmanaged<AnyObject>
  typealias Lift = @convention(c) (AnyObject, Selector, Double) -> Void
  typealias Go = @convention(c) (AnyObject, Selector, AutoreleasingUnsafeMutablePointer<NSError?>) -> Bool
  let initRecord = NSSelectorFromString("initWithName:interfaceOrientation:"), initPath = NSSelectorFromString("initForTouchAtPoint:offset:")
  let lift = NSSelectorFromString("liftUpAtOffset:"), add = NSSelectorFromString("addPointerEventPath:"), go = NSSelectorFromString("synthesizeWithError:")
  let bare = made(recordKind)
  guard bare.responds(to: initRecord), bare.responds(to: go) else { return "no such words" }
  let record = unsafeBitCast(bare.method(for: initRecord), to: InitRecord.self)(bare, initRecord, "taps" as NSString, 1).takeUnretainedValue() as! NSObject
  for n in 0..<count {
    let one = made(pathKind), at = Double(n) * between
    let path = unsafeBitCast(one.method(for: initPath), to: InitPath.self)(one, initPath, point, at).takeUnretainedValue() as! NSObject
    unsafeBitCast(path.method(for: lift), to: Lift.self)(path, lift, at + 0.06)
    record.perform(add, with: path)
  }
  var error: NSError?
  let done = unsafeBitCast(record.method(for: go), to: Go.self)(record, go, &error)
  return done ? "tapped \(count) times" : "failed: \(String(describing: error))"
}

final class Steps: XCTestCase {
  func testHand() throws {
    continueAfterFailure = true
    let environment = ProcessInfo.processInfo.environment
    let folder = URL(fileURLWithPath: environment["HAND_FOLDER"] ?? "/tmp/hand")
    let files = FileManager.default
    for part in ["cmd", "said"] { try? files.createDirectory(at: folder.appendingPathComponent(part), withIntermediateDirectories: true) }
    var app = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    // a hand that fell goes on after the command it fell at (see hand.sh)
    var next = max(1, (try? files.contentsOfDirectory(atPath: folder.appendingPathComponent("said").path))?.count ?? 1)
    let end = Date().addingTimeInterval(60 * 80)
    try? "ready".write(to: folder.appendingPathComponent("said/0"), atomically: true, encoding: .utf8)

    // read from one picture of the app, as an element asked for by itself ends the test once its page has moved on
    typealias Seen = (label: String, name: String, value: String, kind: UInt, frame: CGRect, on: Bool)
    func everything() -> [Seen] {
      guard let root = try? app.snapshot() else { return [] }
      var seen: [Seen] = [], rest: [XCUIElementSnapshot] = [root]
      while let one = rest.popLast() {
        seen.append((one.label, one.identifier, one.value.map { "\($0)" } ?? "", one.elementType.rawValue, one.frame, one.isEnabled))
        rest.append(contentsOf: one.children.reversed())
      }
      return seen
    }
    // the last one, the innermost: a row and its button may share a label
    func first(_ text: String, whole: Bool, seconds: Double) -> Seen? {
      let until = Date().addingTimeInterval(seconds)
      repeat {
        let found = everything().filter { one in
          one.frame.width > 1 && one.frame.height > 1 &&
            (whole ? one.label.caseInsensitiveCompare(text) == .orderedSame || one.name.caseInsensitiveCompare(text) == .orderedSame
              : one.label.range(of: text, options: .caseInsensitive) != nil)
        }
        if let one = found.last { return one }
        RunLoop.current.run(until: Date().addingTimeInterval(0.5))
      } while Date() < until
      return nil
    }
    func describe(_ one: Seen) -> String {
      let box = one.frame
      let value = one.value.isEmpty ? "" : " = " + String(one.value.prefix(60))
      return "\(one.kind) '\(one.label)' [\(one.name)]\(value)\(one.on ? "" : " OFF") at \(box.minX),\(box.minY) \(box.width)x\(box.height)"
    }
    func press(_ one: Seen, seconds: Double) {
      let place = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: one.frame.midX - app.frame.minX, dy: one.frame.midY - app.frame.minY))
      if seconds > 0 { place.press(forDuration: seconds) } else { place.tap() }
    }
    func numbers(_ text: String) -> [Double] { text.split(separator: " ").compactMap { Double($0) } }
    func place(_ x: Double, _ y: Double) -> XCUICoordinate { app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y)) }
    func run(_ line: String) -> String {
      let parts = line.split(separator: " ", maxSplits: 1).map(String.init)
      let word = parts[0], rest = parts.count > 1 ? parts[1] : ""
      switch word {
      case "app": app = XCUIApplication(bundleIdentifier: rest); return "state \(app.state.rawValue)"
      case "launch": app = XCUIApplication(bundleIdentifier: rest); app.launch(); return "state \(app.state.rawValue)"
      case "activate": app = XCUIApplication(bundleIdentifier: rest); app.activate(); return "state \(app.state.rawValue)"
      case "terminate": XCUIApplication(bundleIdentifier: rest).terminate(); return "gone"
      case "tap", "taplike":
        guard let element = first(rest, whole: word == "tap", seconds: 12) else { return "NOT THERE: \(rest)" }
        press(element, seconds: 0)
        return "tapped \(describe(element))"
      case "hold":
        let pieces = rest.split(separator: " ", maxSplits: 1).map(String.init)
        guard pieces.count == 2, let element = first(pieces[1], whole: true, seconds: 12) else { return "NOT THERE: \(rest)" }
        press(element, seconds: Double(pieces[0]) ?? 1)
        return "held \(describe(element))"
      case "xy":
        let at = numbers(rest)
        guard at.count == 2 else { return "two numbers, please" }
        place(at[0], at[1]).tap()
        return "tapped"
      case "press":
        let at = numbers(rest)
        guard at.count == 3 else { return "three numbers, please" }
        place(at[0], at[1]).press(forDuration: at[2])
        return "pressed"
      case "double":
        let at = numbers(rest)
        guard at.count == 2 else { return "two numbers, please" }
        place(at[0], at[1]).doubleTap()
        return "tapped twice"
      case "drag":
        let at = numbers(rest)
        guard at.count >= 4 else { return "four numbers, please" }
        place(at[0], at[1]).press(forDuration: at.count > 4 ? at[4] : 0.05, thenDragTo: place(at[2], at[3]),
                                  withVelocity: .slow, thenHoldForDuration: at.count > 5 ? at[5] : 0.05)
        return "dragged"
      case "turn":
        switch rest {
        case "left": XCUIDevice.shared.orientation = .landscapeLeft
        case "right": XCUIDevice.shared.orientation = .landscapeRight
        case "down": XCUIDevice.shared.orientation = .portraitUpsideDown
        default: XCUIDevice.shared.orientation = .portrait
        }
        return "turned"
      case "lock":
        let button = NSSelectorFromString("pressLockButton")
        guard XCUIDevice.shared.responds(to: button) else { return "no such button" }
        _ = XCUIDevice.shared.perform(button)
        return "pressed"
      case "type": app.typeText(rest.replacingOccurrences(of: "\\n", with: "\n")); return "typed"
      case "taps":  // <x> <y> <seconds between> <how many>: taps as quick as a person's, upright only
        let at = numbers(rest)
        return taps(CGPoint(x: at[0] * app.frame.width, y: at[1] * app.frame.height), between: at[2], count: Int(at[3]))
      case "hover":
        let at = numbers(rest)
        place(at[0], at[1]).hover()
        return "hovers"
      case "click":
        let at = numbers(rest)
        place(at[0], at[1]).click()
        return "clicked"
      case "rightclick":
        let at = numbers(rest)
        place(at[0], at[1]).rightClick()
        return "clicked right"
      case "wheel":
        let at = numbers(rest)
        place(at[0], at[1]).scroll(byDeltaX: at[2], deltaY: at[3])
        return "wheeled"
      case "key":
        let names: [String: XCUIKeyboardKey] = ["left": .leftArrow, "right": .rightArrow, "up": .upArrow, "down": .downArrow, "space": .space, "escape": .escape, "tab": .tab, "return": .return]
        app.typeKey(names[rest]?.rawValue ?? rest, modifierFlags: [])
        return "key"
      case "pinch":
        app.pinch(withScale: numbers(rest).first ?? 2, velocity: (numbers(rest).first ?? 2) > 1 ? 1 : -1)
        return "pinched"
      case "quick":
        let at = numbers(rest)
        let from = place(at[0], at[1])
        from.press(forDuration: 0.02, thenDragTo: place(at[2], at[3]), withVelocity: .fast, thenHoldForDuration: 0)
        return "flicked"
      case "home": XCUIDevice.shared.press(.home); return "home"
      case "swipe":
        switch rest { case "up": app.swipeUp(); case "down": app.swipeDown(); case "left": app.swipeLeft(); default: app.swipeRight() }
        return "swiped"
      case "frame": return "\(app.frame)"
      case "dump": return everything().filter { !$0.label.isEmpty || !$0.name.isEmpty }.map(describe).joined(separator: "\n")
      case "list":
        return everything().filter { $0.label.range(of: rest, options: .caseInsensitive) != nil }.prefix(40).map(describe).joined(separator: "\n")
      case "wait": RunLoop.current.run(until: Date().addingTimeInterval(Double(rest) ?? 1)); return "waited"
      default: return "no such command: \(word)"
      }
    }

    while Date() < end {
      let file = folder.appendingPathComponent("cmd/\(next)")
      // a command file ends in a newline, so one still being written is not taken yet
      guard let text = try? String(contentsOf: file, encoding: .utf8), text.hasSuffix("\n") else {
        RunLoop.current.run(until: Date().addingTimeInterval(0.1))
        continue
      }
      var said: [String] = []
      for line in text.split(separator: "\n").map(String.init) where !line.isEmpty {
        if line == "end" { try? "over".write(to: folder.appendingPathComponent("said/\(next)"), atomically: true, encoding: .utf8); return }
        let from = Date()
        let answer = run(line)
        said.append("> \(line)\n\(answer)\n  (\(String(format: "%.1f", Date().timeIntervalSince(from))) s)")
      }
      try? said.joined(separator: "\n").write(to: folder.appendingPathComponent("said/\(next)"), atomically: true, encoding: .utf8)
      next += 1
    }
  }
}
