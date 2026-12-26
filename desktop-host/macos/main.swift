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

// Logical (CSS px) top-down coordinates: x from the primary screen's left edge, y from its top.
// The pet page saves the window position in this space and posts it back in `move`.
func topDownY(fromCocoa cocoaY: CGFloat, height: CGFloat) -> CGFloat {
  let primary = NSScreen.screens.first ?? NSScreen.main!
  return primary.frame.maxY - (cocoaY + height)
}

func cocoaY(fromTopDown y: CGFloat, height: CGFloat) -> CGFloat {
  let primary = NSScreen.screens.first ?? NSScreen.main!
  return primary.frame.maxY - y - height
}

func primaryFrame() -> NSRect {
  (NSScreen.screens.first ?? NSScreen.main!).frame
}

func clampOrigin(x: CGFloat, y: CGFloat, w: CGFloat, h: CGFloat) -> NSPoint {
  let frame = primaryFrame()
  var cx = max(frame.minX, min(x, frame.minX + frame.width - w))
  var cy = max(frame.minY, min(y, frame.minY + frame.height - h - 36))
  if cx < frame.minX { cx = frame.minX }
  if cy < frame.minY { cy = frame.minY }
  return NSPoint(x: cx, y: cy)
}

func evalJS(_ script: String) {
  web.evaluateJavaScript(script, completionHandler: nil)
}

func reportPosition() {
  guard let f = win?.frame else { return }
  let lx = Int((f.origin.x + 0.5).rounded(.down))
  let ly = Int((topDownY(fromCocoa: f.origin.y, height: f.height) + 0.5).rounded(.down))
  let bw = Int((f.width + 0.5).rounded(.down))
  let bh = Int((f.height + 0.5).rounded(.down))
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
      h: win.frame.height)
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
  let h = win.frame.height
  let origin = clampOrigin(x: x, y: cocoaY(fromTopDown: y, height: h), w: win.frame.width, h: h)
  win.setFrameOrigin(origin)
}

func resetPosition() {
  let frame = primaryFrame()
  let h = win.frame.height
  let origin = clampOrigin(
    x: frame.minX + frame.width - win.frame.width - 28,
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

  switch type {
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

func gazeTick() {
  guard win != nil, web != nil else { return }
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
