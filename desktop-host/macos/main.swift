// Magpie Pet desktop host for macOS: a borderless transparent WKWebView window that shows the
// pet page served by the plugin's loopback service. It implements the same JS contract as the
// Windows host (desktop-host/main.go):
//
//   page -> host (JSON via window.webkit.messageHandlers.magpiePet.postMessage):
//     {type:"drag"} {type:"resize",width,height,anchorBottom} {type:"move",x,y}
//     {type:"top",top} {type:"reset-pos"} {type:"quit"}
//   host -> page (evaluateJavaScript):
//     window.__setGlobalGaze(nx, ny, inside)   ~55 ms while the cursor moves
//     window.__onHostMoved(x, y, w, h)         after a native drag or reset
//
// Build: swiftc -O main.swift -o ../../bin/magpie-pet-desktop-macos -framework Cocoa -framework WebKit

import Cocoa
import WebKit

// ---- host state (main thread only) ------------------------------------------------------------

var win: NSWindow!
var web: WKWebView!
var isTop = true
var lastGazeX: CGFloat = -9999
var lastGazeY: CGFloat = -9999
var lastInside = false
var dragStartMouse = NSPoint.zero
var dragStartOrigin = NSPoint.zero
var dragTimer: Timer?

func logLine(_ text: String) {
  FileHandle.standardError.write((text + "\n").data(using: .utf8)!)
}

// The pet page works in logical (points, i.e. CSS px) coordinates relative to the top-left corner
// of the screen the window sits on: x to the right, y downwards. Every screen has its own origin,
// so walking stays on the display the pet was dragged to.
func primaryFrame() -> NSRect {
  (NSScreen.screens.first ?? NSScreen.main!).frame
}

func currentScreen() -> NSScreen {
  win?.screen ?? NSScreen.main ?? NSScreen.screens.first!
}

func currentScreenFrame() -> NSRect {
  currentScreen().frame
}

func clampOrigin(x: CGFloat, y: CGFloat, w: CGFloat, h: CGFloat, within frame: NSRect) -> NSPoint {
  var cx = max(frame.minX, min(x, frame.minX + frame.width - w))
  var cy = max(frame.minY, min(y, frame.minY + frame.height - h - 36))
  if cx < frame.minX { cx = frame.minX }
  if cy < frame.minY { cy = frame.minY }
  return NSPoint(x: cx, y: cy)
}

func clampOrigin(x: CGFloat, y: CGFloat, w: CGFloat, h: CGFloat) -> NSPoint {
  clampOrigin(x: x, y: y, w: w, h: h, within: currentScreenFrame())
}

// Bounding box of every screen: dragging may cross from one display to another.
func unionFrame() -> NSRect {
  var result = primaryFrame()
  for screen in NSScreen.screens {
    result = result.union(screen.frame)
  }
  return result
}

func evalJS(_ script: String) {
  web.evaluateJavaScript(script, completionHandler: nil)
}

func sendDisplayInfo() {
  let frame = currentScreenFrame()
  let sw = Int((frame.width + 0.5).rounded(.down))
  let sh = Int((frame.height + 0.5).rounded(.down))
  // The screen's origin identifies the display across a restart.
  evalJS("window.__onHostDisplay && window.__onHostDisplay(\(sw), \(sh), \(Int(frame.minX)), \(Int(frame.minY)));")
}

// placeOnScreen moves the window to (x, y) (top-down, logical) on the screen whose origin is
// (originX, originY), falling back to the current screen when that display is gone.
func placeOnScreen(x: CGFloat, topDownYValue y: CGFloat, screenOrigin originX: CGFloat?, originY: CGFloat?) {
  var screen = currentScreen()
  if let ox = originX, let oy = originY {
    for candidate in NSScreen.screens where candidate.frame.minX == ox && candidate.frame.minY == oy {
      screen = candidate
      break
    }
  }
  let frame = screen.frame
  let h = win.frame.height
  let cocoaY = frame.minY + (frame.height - y - h)
  let origin = clampOrigin(x: frame.minX + x, y: cocoaY, w: win.frame.width, h: h, within: frame)
  win.setFrameOrigin(origin)
  reportPosition()
}

func reportPosition() {
  guard let f = win?.frame else { return }
  let frame = currentScreenFrame()
  let lx = Int((f.origin.x - frame.minX + 0.5).rounded(.down))
  let ly = Int((frame.maxY - f.maxY + 0.5).rounded(.down))
  let bw = Int((f.width + 0.5).rounded(.down))
  let bh = Int((f.height + 0.5).rounded(.down))
  // Display first: the page stamps the saved position with the screen origin it reports.
  sendDisplayInfo()
  evalJS("window.__onHostMoved && window.__onHostMoved(\(lx), \(ly), \(bw), \(bh));")
}

// ---- JS -> host messages ----------------------------------------------------------------------

func startDrag() {
  dragStartMouse = NSEvent.mouseLocation
  dragStartOrigin = win.frame.origin
  dragTimer?.invalidate()
  dragTimer = Timer.scheduledTimer(withTimeInterval: 0.016, repeats: true) { _ in
    if NSEvent.pressedMouseButtons & 1 == 0 {
      dragTimer?.invalidate()
      dragTimer = nil
      reportPosition()
      return
    }
    let p = NSEvent.mouseLocation
    let target = clampOrigin(
      x: dragStartOrigin.x + (p.x - dragStartMouse.x),
      y: dragStartOrigin.y + (p.y - dragStartMouse.y),
      w: win.frame.width,
      h: win.frame.height,
      within: unionFrame())
    win.setFrameOrigin(target)
  }
}

func resizeWindow(width: CGFloat, height: CGFloat, anchorBottom: Bool) {
  if width < 120 || height < 120 { return }
  let old = win.frame
  let nx = old.origin.x - (width - old.width) / 2
  let ny = anchorBottom ? old.origin.y : old.origin.y + old.height - height
  let origin = clampOrigin(x: nx, y: ny, w: width, h: height)
  win.setFrame(NSRect(x: origin.x, y: origin.y, width: width, height: height), display: true)
}

func moveWindow(x: CGFloat, topDownYValue y: CGFloat) {
  let frame = currentScreenFrame()
  let h = win.frame.height
  // y arrives top-down relative to the screen; Cocoa's origin is bottom-up.
  let cocoaY = frame.minY + (frame.height - y - h)
  let origin = clampOrigin(x: frame.minX + x, y: cocoaY, w: win.frame.width, h: h)
  win.setFrameOrigin(origin)
}

func resetPosition() {
  let frame = currentScreenFrame()
  let h = win.frame.height
  let origin = clampOrigin(
    x: frame.maxX - win.frame.width - 28,
    y: frame.minY + 64,
    w: win.frame.width,
    h: h)
  win.setFrameOrigin(origin)
  reportPosition()
}

func handleHostMessage(_ raw: String) {
  guard let data = raw.data(using: .utf8),
    let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
    let type = obj["type"] as? String
  else { return }

  let num: (String) -> CGFloat = { key in
    if let n = obj[key] as? NSNumber { return CGFloat(truncating: n) }
    return 0
  }

  var screenOriginX: CGFloat?
  var screenOriginY: CGFloat?
  if let screen = obj["screen"] as? [Any], screen.count == 2 {
    screenOriginX = (screen[0] as? NSNumber).map { CGFloat(truncating: $0) }
    screenOriginY = (screen[1] as? NSNumber).map { CGFloat(truncating: $0) }
  }

  switch type {
  case "hello":
    reportPosition()
  case "place":
    placeOnScreen(x: num("x"), topDownYValue: num("y"), screenOrigin: screenOriginX, originY: screenOriginY)
  case "drag":
    startDrag()
  case "resize":
    resizeWindow(width: num("width"), height: num("height"), anchorBottom: (obj["anchorBottom"] as? Bool) ?? false)
  case "move":
    moveWindow(x: num("x"), topDownYValue: num("y"))
  case "reset-pos":
    resetPosition()
  case "top":
    isTop = (obj["top"] as? Bool) ?? true
    win.level = isTop ? .floating : .normal
  case "quit":
    NSApp.terminate(nil)
  default:
    break
  }
}

// ---- cursor gaze loop ------------------------------------------------------------------------

var lastScreenID: ObjectIdentifier?

func gazeTick() {
  guard win != nil, web != nil else { return }
  let screenID = ObjectIdentifier(currentScreen())
  if lastScreenID != screenID {
    lastScreenID = screenID
    reportPosition()
  }
  let pt = NSEvent.mouseLocation
  let f = win.frame
  let inside = f.contains(pt)
  if pt.x == lastGazeX && pt.y == lastGazeY && inside == lastInside { return }
  lastGazeX = pt.x
  lastGazeY = pt.y
  lastInside = inside

  // Head sits near horizontal center, ~120 logical px above the window's bottom edge.
  let cx = f.midX
  let cy = f.minY + 120
  let dx = pt.x - cx
  let dyDown = cy - pt.y  // positive when the cursor is below the head (same sign as the Win32 host)
  let dist = (dx * dx + dyDown * dyDown).squareRoot()
  var nx: Double = 0
  var ny: Double = 0
  if dist > 1 {
    let mag = min(1.0, Double(dist) / 360.0)
    nx = (Double(dx) / Double(dist)) * mag
    ny = (Double(dyDown) / Double(dist)) * mag
  }
  evalJS(String(format: "window.__setGlobalGaze && window.__setGlobalGaze(%.3f, %.3f, %@);", nx, ny, inside ? "true" : "false"))
}

// ---- app -------------------------------------------------------------------------------------

class PetMessageHandler: NSObject, WKScriptMessageHandler {
  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    if let body = message.body as? String {
      handleHostMessage(body)
    }
  }
}

func dataDir() -> String {
  if let lap = ProcessInfo.processInfo.environment["LOCALAPPDATA"], !lap.isEmpty {
    return lap + "/MagpiePet"
  }
  return NSHomeDirectory() + "/.config/magpie-pet"
}

func readToken() -> String {
  if let env = ProcessInfo.processInfo.environment["MAGPIE_PET_TOKEN"], !env.isEmpty {
    return env
  }
  let file = dataDir() + "/service-token"
  if let text = try? String(contentsOfFile: file, encoding: .utf8) {
    return text.trimmingCharacters(in: .whitespacesAndNewlines)
  }
  return ""
}

// Single instance: an exclusive flock on a lock file, released by the kernel when we exit.
func acquireSingleton() -> Int32 {
  let dir = dataDir()
  try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
  let path = dir + "/desktop-host.lock"
  let fd = open(path, O_CREAT | O_RDWR, 0o600)
  if fd < 0 { return fd }
  if flock(fd, LOCK_EX | LOCK_NB) != 0 {
    close(fd)
    return -1
  }
  return fd
}

func parseServiceURL() -> String {
  let args = CommandLine.arguments
  if let i = args.firstIndex(of: "--service"), i + 1 < args.count {
    return args[i + 1]
  }
  return "http://127.0.0.1:38425"
}

let lockFd = acquireSingleton()
if lockFd < 0 {
  logLine("Magpie Pet desktop host: already running")
  exit(0)
}

signal(SIGTERM) { _ in DispatchQueue.main.async { NSApp.terminate(nil) } }
signal(SIGINT) { _ in DispatchQueue.main.async { NSApp.terminate(nil) } }

let app = NSApplication.shared
app.setActivationPolicy(.accessory)  // no Dock icon, no menu bar

let initW: CGFloat = 236
let initH: CGFloat = 226
let screenFrame = primaryFrame()
let initX = screenFrame.minX + screenFrame.width - initW - 28
let initY = screenFrame.minY + 64

win = NSWindow(
  contentRect: NSRect(x: initX, y: initY, width: initW, height: initH),
  styleMask: [.borderless],
  backing: .buffered,
  defer: false)
win.isOpaque = false
win.backgroundColor = .clear
win.hasShadow = false
win.level = .floating
win.isMovableByWindowBackground = false
win.isReleasedWhenClosed = false
win.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]

let config = WKWebViewConfiguration()
config.userContentController.add(PetMessageHandler(), name: "magpiePet")
web = WKWebView(frame: NSRect(x: 0, y: 0, width: initW, height: initH), configuration: config)
web.autoresizingMask = [.width, .height]
web.setValue(false, forKey: "drawsBackground")  // transparent page background
if #available(macOS 12.0, *) {
  web.underPageBackgroundColor = .clear
}
win.contentView = web
win.orderFrontRegardless()

let serviceURL = parseServiceURL()
let token = readToken()
let target = "\(serviceURL)/pet?pid=\(getpid())&token=\(token)"
if let url = URL(string: target) {
  web.load(URLRequest(url: url))
} else {
  logLine("Magpie Pet desktop host: bad service url: \(target)")
  exit(1)
}

Timer.scheduledTimer(withTimeInterval: 0.055, repeats: true) { _ in gazeTick() }

app.run()
