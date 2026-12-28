package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"runtime"
	"syscall"
	"time"
	"unsafe"

	"github.com/wailsapp/go-webview2/pkg/edge"
)

var (
	user32   = syscall.NewLazyDLL("user32.dll")
	kernel32 = syscall.NewLazyDLL("kernel32.dll")
	dwmapi   = syscall.NewLazyDLL("dwmapi.dll")
	shcore   = syscall.NewLazyDLL("shcore.dll")

	procRegisterClassExW        = user32.NewProc("RegisterClassExW")
	procCreateWindowExW         = user32.NewProc("CreateWindowExW")
	procDefWindowProcW          = user32.NewProc("DefWindowProcW")
	procShowWindow              = user32.NewProc("ShowWindow")
	procUpdateWindow            = user32.NewProc("UpdateWindow")
	procGetMessageW             = user32.NewProc("GetMessageW")
	procTranslateMessage        = user32.NewProc("TranslateMessage")
	procDispatchMessageW        = user32.NewProc("DispatchMessageW")
	procPostQuitMessage         = user32.NewProc("PostQuitMessage")
	procDestroyWindow           = user32.NewProc("DestroyWindow")
	procSetWindowPos            = user32.NewProc("SetWindowPos")
	procGetWindowRect           = user32.NewProc("GetWindowRect")
	procGetSystemMetrics        = user32.NewProc("GetSystemMetrics")
	procReleaseCapture          = user32.NewProc("ReleaseCapture")
	procSendMessageW            = user32.NewProc("SendMessageW")
	procPostMessageW            = user32.NewProc("PostMessageW")
	procLoadCursorW             = user32.NewProc("LoadCursorW")
	procGetCursorPos            = user32.NewProc("GetCursorPos")
	procGetDpiForWindow         = user32.NewProc("GetDpiForWindow")
	procMonitorFromWindow      = user32.NewProc("MonitorFromWindow")
	procMonitorFromPoint       = user32.NewProc("MonitorFromPoint")
	procGetMonitorInfoW        = user32.NewProc("GetMonitorInfoW")
	procGetDpiForMonitor       = shcore.NewProc("GetDpiForMonitor")
	procSetProcessDpiAwareness  = shcore.NewProc("SetProcessDpiAwareness")
	procGetModuleHandleW        = kernel32.NewProc("GetModuleHandleW")
	procCreateMutexW            = kernel32.NewProc("CreateMutexW")
	procCloseHandle             = kernel32.NewProc("CloseHandle")
	procDwmExtendFrame          = dwmapi.NewProc("DwmExtendFrameIntoClientArea")
)

const (
	WS_POPUP             = 0x80000000
	WS_VISIBLE           = 0x10000000
	WS_EX_TOPMOST        = 0x00000008
	WS_EX_TOOLWINDOW     = 0x00000080
	WS_EX_NOACTIVATE     = 0x08000000

	SW_SHOW   = 5
	SW_HIDE   = 0
	IDC_ARROW = 32512

	WM_DESTROY       = 0x0002
	WM_SIZE          = 0x0005
	WM_MOVE          = 0x0003
	WM_EXITSIZEMOVE  = 0x0232
	WM_ERASEBKGND    = 0x0014
	WM_NCLBUTTONDOWN = 0x00A1
	WM_APP_RUN       = 0x8001

	HTCAPTION = 2

	SM_CXSCREEN = 0
	SM_CYSCREEN = 1

	MONITOR_DEFAULTTONEAREST = 2

	WM_DISPLAYCHANGE = 0x007E

	SWP_NOSIZE     = 0x0001
	SWP_NOMOVE     = 0x0002
	SWP_NOZORDER   = 0x0004
	SWP_NOACTIVATE = 0x0010

	HWND_TOPMOST   = ^uintptr(0)
	HWND_NOTOPMOST = ^uintptr(1)

	ERROR_ALREADY_EXISTS = 183
)

type WNDCLASSEXW struct {
	CbSize        uint32
	Style         uint32
	LpfnWndProc   uintptr
	CbClsExtra    int32
	CbWndExtra    int32
	HInstance     uintptr
	HIcon         uintptr
	HCursor       uintptr
	HbrBackground uintptr
	LpszMenuName  *uint16
	LpszClassName *uint16
	HIconSm       uintptr
}

type POINT struct {
	X, Y int32
}

type RECT struct {
	Left, Top, Right, Bottom int32
}

type MSG struct {
	Hwnd    uintptr
	Message uint32
	WParam  uintptr
	LParam  uintptr
	Time    uint32
	Pt      POINT
}

type MARGINS struct {
	CxLeftWidth    int32
	CxRightWidth   int32
	CyTopHeight    int32
	CyBottomHeight int32
}

type MONITORINFO struct {
	CbSize    uint32
	RcMonitor RECT
	RcWork    RECT
	DwFlags   uint32
}

// monitorRect is the physical-pixel rectangle of the monitor a window sits on, plus that
// monitor's DPI scale. Page coordinates are logical (CSS) pixels relative to this rectangle's
// top-left, so every monitor works on its own without mixing up coordinates.
type monitorRect struct {
	left, top, right, bottom int32
	scale                    float64
}

type hostMessage struct {
	Type         string  `json:"type"`
	Width        int32   `json:"width"`
	Height       int32   `json:"height"`
	X            int32   `json:"x"`
	Y            int32   `json:"y"`
	AnchorBottom bool    `json:"anchorBottom"`
	Top          bool    `json:"top"`
	Screen       []int32 `json:"screen"`
}

var (
	mainHwnd uintptr
	chromium *edge.Chromium
	isTop    = true
	uiQueue  = make(chan func(), 64)
	// Monitor the window sat on when it was last reported to the page.
	lastReportedMonitor monitorRect
)

func dpiScale(hwnd uintptr) float64 {
	if procGetDpiForWindow.Find() == nil {
		dpi, _, _ := procGetDpiForWindow.Call(hwnd)
		if dpi > 0 {
			return float64(dpi) / 96.0
		}
	}
	return 1.0
}

func getScreenSize() (int32, int32) {
	sw, _, _ := procGetSystemMetrics.Call(SM_CXSCREEN)
	sh, _, _ := procGetSystemMetrics.Call(SM_CYSCREEN)
	return int32(sw), int32(sh)
}

// monitorForWindow returns the monitor that currently holds hwnd. MonitorFromWindow follows the
// window across monitors, so this stays right after a drag to another display.
func monitorForWindow(hwnd uintptr) monitorRect {
	var info MONITORINFO
	info.CbSize = uint32(unsafe.Sizeof(info))
	mon, _, _ := procMonitorFromWindow.Call(hwnd, MONITOR_DEFAULTTONEAREST)
	if mon != 0 && procGetMonitorInfoW.Find() == nil {
		procGetMonitorInfoW.Call(mon, uintptr(unsafe.Pointer(&info)))
	}
	if info.RcMonitor.Right <= info.RcMonitor.Left || info.RcMonitor.Bottom <= info.RcMonitor.Top {
		sw, sh := getScreenSize()
		info.RcMonitor = RECT{0, 0, sw, sh}
	}
	return monitorRect{
		left:   info.RcMonitor.Left,
		top:    info.RcMonitor.Top,
		right:  info.RcMonitor.Right,
		bottom: info.RcMonitor.Bottom,
		scale:  dpiScale(hwnd),
	}
}

func getWindowRect(hwnd uintptr) RECT {
	var r RECT
	procGetWindowRect.Call(hwnd, uintptr(unsafe.Pointer(&r)))
	return r
}

// pointArg packs a virtual-screen point into the single 64-bit register the Win32 API takes a
// POINT by value in (low 32 bits x, high 32 bits y).
func pointArg(x, y int32) uintptr {
	return uintptr(uint32(x)) | uintptr(uint32(y))<<32
}

// monitorAtPoint returns the monitor nearest the given virtual-screen point.
func monitorAtPoint(x, y int32) (monitorRect, bool) {
	var info MONITORINFO
	info.CbSize = uint32(unsafe.Sizeof(info))
	mon, _, _ := procMonitorFromPoint.Call(pointArg(x, y), MONITOR_DEFAULTTONEAREST)
	if mon == 0 || procGetMonitorInfoW.Find() != nil {
		return monitorRect{}, false
	}
	procGetMonitorInfoW.Call(mon, uintptr(unsafe.Pointer(&info)))
	if info.RcMonitor.Right <= info.RcMonitor.Left || info.RcMonitor.Bottom <= info.RcMonitor.Top {
		return monitorRect{}, false
	}
	return monitorRect{
		left:   info.RcMonitor.Left,
		top:    info.RcMonitor.Top,
		right:  info.RcMonitor.Right,
		bottom: info.RcMonitor.Bottom,
		scale:  dpiForMonitor(mon),
	}, true
}

// dpiForMonitor asks the system for a monitor's DPI.
func dpiForMonitor(mon uintptr) float64 {
	dpi := uintptr(96)
	if mon != 0 && procGetDpiForMonitor.Find() == nil {
		var dx, dy uintptr
		procGetDpiForMonitor.Call(mon, 0, uintptr(unsafe.Pointer(&dx)), uintptr(unsafe.Pointer(&dy)))
		if dx > 0 {
			dpi = dx
		}
	}
	return float64(dpi) / 96.0
}

func clampWithin(x, y *int32, w, h int32, mon monitorRect) {
	margin := int32(36 * mon.scale)
	if *x < mon.left {
		*x = mon.left
	}
	if *y < mon.top {
		*y = mon.top
	}
	if *x+w > mon.right {
		*x = mon.right - w
	}
	if *y+h > mon.bottom-margin {
		*y = mon.bottom - h - margin
	}
	if *x < mon.left {
		*x = mon.left
	}
	if *y < mon.top {
		*y = mon.top
	}
}

func clampPos(x, y, w, h int32) (int32, int32) {
	mon := monitorForWindow(mainHwnd)
	margin := int32(36 * mon.scale)
	if x < mon.left {
		x = mon.left
	}
	if y < mon.top {
		y = mon.top
	}
	if x+w > mon.right {
		x = mon.right - w
	}
	if y+h > mon.bottom-margin {
		y = mon.bottom - h - margin
	}
	if x < mon.left {
		x = mon.left
	}
	if y < mon.top {
		y = mon.top
	}
	return x, y
}

func runOnUI(fn func()) {
	select {
	case uiQueue <- fn:
		if mainHwnd != 0 {
			procPostMessageW.Call(mainHwnd, WM_APP_RUN, 0, 0)
		}
	default:
	}
}

func reportPosition() {
	if mainHwnd == 0 || chromium == nil {
		return
	}
	r := getWindowRect(mainHwnd)
	mon := monitorForWindow(mainHwnd)
	// Logical position relative to the monitor the pet sits on, the space the page works in.
	lx := float64(r.Left-mon.left) / mon.scale
	ly := float64(r.Top-mon.top) / mon.scale
	bw := float64(r.Right-r.Left) / mon.scale
	bh := float64(r.Bottom-r.Top) / mon.scale
	// Display first: the page stamps the saved position with the monitor origin it reports.
	sendDisplayInfo()
	js := fmt.Sprintf("window.__onHostMoved && window.__onHostMoved(%d, %d, %d, %d);",
		int(lx+0.5), int(ly+0.5), int(bw+0.5), int(bh+0.5))
	chromium.Eval(js)
}

// sendDisplayInfo hands the page the size of the monitor the pet is on, in logical pixels.
func sendDisplayInfo() {
	if mainHwnd == 0 || chromium == nil {
		return
	}
	mon := monitorForWindow(mainHwnd)
	sw := float64(mon.right-mon.left) / mon.scale
	sh := float64(mon.bottom-mon.top) / mon.scale
	// The monitor's physical origin identifies the display across a restart.
	js := fmt.Sprintf("window.__onHostDisplay && window.__onHostDisplay(%d, %d, %d, %d);",
		int(sw+0.5), int(sh+0.5), mon.left, mon.top)
	chromium.Eval(js)
}

func handleJSMessage(raw string, _ *edge.ICoreWebView2, _ *edge.ICoreWebView2WebMessageReceivedEventArgs) {
	var m hostMessage
	if err := json.Unmarshal([]byte(raw), &m); err != nil {
		return
	}
	switch m.Type {
	case "hello":
		runOnUI(func() {
			reportPosition()
		})
	case "drag":
		runOnUI(func() {
			procReleaseCapture.Call()
			procSendMessageW.Call(mainHwnd, WM_NCLBUTTONDOWN, HTCAPTION, 0)
			reportPosition()
		})
	case "resize":
		runOnUI(func() {
			if m.Width < 120 || m.Height < 120 {
				return
			}
			scale := dpiScale(mainHwnd)
			nw := int32(float64(m.Width)*scale + 0.5)
			nh := int32(float64(m.Height)*scale + 0.5)
			r := getWindowRect(mainHwnd)
			oldW := r.Right - r.Left
			nx := r.Left - (nw-oldW)/2
			ny := r.Top
			if m.AnchorBottom {
				ny = r.Bottom - nh
			}
			nx, ny = clampPos(nx, ny, nw, nh)
			z := HWND_NOTOPMOST
			if isTop {
				z = HWND_TOPMOST
			}
			procSetWindowPos.Call(mainHwnd, z, uintptr(nx), uintptr(ny), uintptr(nw), uintptr(nh), SWP_NOACTIVATE)
			if chromium != nil {
				chromium.Resize()
			}
		})
	case "place":
		// Restore a position saved on a specific monitor (identified by its origin), if that
		// monitor is still attached; otherwise fall back to the monitor the pet is on now.
		runOnUI(func() {
			mon := monitorForWindow(mainHwnd)
			if len(m.Screen) == 2 {
				if target, ok := monitorAtPoint(m.Screen[0]+1, m.Screen[1]+1); ok && target.left == m.Screen[0] && target.top == m.Screen[1] {
					mon = target
				}
			}
			r := getWindowRect(mainHwnd)
			w := r.Right - r.Left
			h := r.Bottom - r.Top
			nx := mon.left + int32(float64(m.X)*mon.scale+0.5)
			ny := mon.top + int32(float64(m.Y)*mon.scale+0.5)
			clampWithin(&nx, &ny, w, h, mon)
			procSetWindowPos.Call(mainHwnd, 0, uintptr(nx), uintptr(ny), 0, 0, SWP_NOSIZE|SWP_NOZORDER|SWP_NOACTIVATE)
			reportPosition()
		})
	case "move":
		runOnUI(func() {
			mon := monitorForWindow(mainHwnd)
			r := getWindowRect(mainHwnd)
			w := r.Right - r.Left
			h := r.Bottom - r.Top
			nx := mon.left + int32(float64(m.X)*mon.scale+0.5)
			ny := mon.top + int32(float64(m.Y)*mon.scale+0.5)
			nx, ny = clampPos(nx, ny, w, h)
			procSetWindowPos.Call(mainHwnd, 0, uintptr(nx), uintptr(ny), 0, 0, SWP_NOSIZE|SWP_NOZORDER|SWP_NOACTIVATE)
		})
	case "reset-pos":
		runOnUI(func() {
			r := getWindowRect(mainHwnd)
			w := r.Right - r.Left
			h := r.Bottom - r.Top
			mon := monitorForWindow(mainHwnd)
			nx := mon.right - w - int32(28*mon.scale)
			ny := mon.bottom - h - int32(64*mon.scale)
			nx, ny = clampPos(nx, ny, w, h)
			procSetWindowPos.Call(mainHwnd, 0, uintptr(nx), uintptr(ny), 0, 0, SWP_NOSIZE|SWP_NOZORDER|SWP_NOACTIVATE)
			reportPosition()
		})
	case "top":
		runOnUI(func() {
			isTop = m.Top
			z := HWND_NOTOPMOST
			if isTop {
				z = HWND_TOPMOST
			}
			procSetWindowPos.Call(mainHwnd, z, 0, 0, 0, 0, SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE)
		})
	case "quit":
		runOnUI(func() {
			procDestroyWindow.Call(mainHwnd)
		})
	}
}

func wndProc(hwnd uintptr, msg uint32, wParam, lParam uintptr) uintptr {
	switch msg {
	case WM_ERASEBKGND:
		return 1
	case WM_SIZE:
		if chromium != nil {
			chromium.Resize()
		}
		return 0
	case WM_MOVE:
		if chromium != nil {
			_ = chromium.NotifyParentWindowPositionChanged()
		}
		return 0
	case WM_EXITSIZEMOVE:
		reportPosition()
		return 0
	case WM_DISPLAYCHANGE:
		reportPosition()
		return 0
	case WM_APP_RUN:
		for {
			select {
			case fn := <-uiQueue:
				fn()
			default:
				return 0
			}
		}
	case WM_DESTROY:
		procPostQuitMessage.Call(0)
		return 0
	}
	ret, _, _ := procDefWindowProcW.Call(hwnd, uintptr(msg), wParam, lParam)
	return ret
}

func acquireSingleton() (uintptr, bool) {
	name, _ := syscall.UTF16PtrFromString("Local\\MagpiePetDesktopSingleton")
	h, _, err := procCreateMutexW.Call(0, 0, uintptr(unsafe.Pointer(name)))
	if h == 0 {
		return 0, true
	}
	if errno, ok := err.(syscall.Errno); ok && errno == ERROR_ALREADY_EXISTS {
		procCloseHandle.Call(h)
		return 0, false
	}
	return h, true
}

// profileOwnerPid reads the pid out of a profile folder name ("p<PID>"), or 0 when the name
// is not one of ours (the legacy shared "EBWebView" folder).
func profileOwnerPid(name string) int {
	if len(name) < 2 || name[0] != 'p' {
		return 0
	}
	pid := 0
	if _, err := fmt.Sscanf(name[1:], "%d", &pid); err != nil {
		return 0
	}
	return pid
}

func processAlive(pid int) bool {
	h, err := syscall.OpenProcess(0x1000, false, uint32(pid)) // PROCESS_QUERY_LIMITED_INFORMATION
	if err != nil {
		return false
	}
	_ = syscall.CloseHandle(h)
	return true
}

func main() {
	runtime.LockOSThread()

	serviceURL := flag.String("service", "http://127.0.0.1:38425", "Magpie Pet plugin loopback service URL")
	flag.Parse()

	mutex, ok := acquireSingleton()
	if !ok {
		return
	}
	defer func() {
		if mutex != 0 {
			procCloseHandle.Call(mutex)
		}
	}()

	// Per-monitor DPI awareness for crisp Retina-grade SVG rendering
	if procSetProcessDpiAwareness.Find() == nil {
		procSetProcessDpiAwareness.Call(2)
	}

	hInstance, _, _ := procGetModuleHandleW.Call(0)
	className, _ := syscall.UTF16PtrFromString("MagpiePetWebView2Host")
	cursor, _, _ := procLoadCursorW.Call(0, IDC_ARROW)

	wc := WNDCLASSEXW{
		CbSize:        uint32(unsafe.Sizeof(WNDCLASSEXW{})),
		LpfnWndProc:   syscall.NewCallback(wndProc),
		HInstance:     hInstance,
		HCursor:       cursor,
		HbrBackground: 0,
		LpszClassName: className,
	}
	procRegisterClassExW.Call(uintptr(unsafe.Pointer(&wc)))

	sw, sh := getScreenSize()
	initW, initH := int32(236), int32(226)
	initX := sw - initW - 28
	initY := sh - initH - 64

	title, _ := syscall.UTF16PtrFromString("Magpie Pet")
	hwnd, _, _ := procCreateWindowExW.Call(
		WS_EX_TOPMOST|WS_EX_TOOLWINDOW,
		uintptr(unsafe.Pointer(className)),
		uintptr(unsafe.Pointer(title)),
		WS_POPUP|WS_VISIBLE,
		uintptr(initX),
		uintptr(initY),
		uintptr(initW),
		uintptr(initH),
		0, 0, hInstance, 0,
	)
	if hwnd == 0 {
		os.Exit(1)
	}
	mainHwnd = hwnd

	// Extend DWM glass frame across entire client area to enable true per-pixel alpha transparency
	margins := MARGINS{-1, -1, -1, -1}
	procDwmExtendFrame.Call(hwnd, uintptr(unsafe.Pointer(&margins)))

	// Adjust initial window size to actual window DPI
	scale := dpiScale(hwnd)
	physW := int32(float64(initW)*scale + 0.5)
	physH := int32(float64(initH)*scale + 0.5)
	physX, physY := clampPos(sw-physW-int32(28*scale), sh-physH-int32(64*scale), physW, physH)
	procSetWindowPos.Call(hwnd, HWND_TOPMOST, uintptr(physX), uintptr(physY), uintptr(physW), uintptr(physH), SWP_NOACTIVATE)

	// WebView2 holds an exclusive lock on its user data folder. A previous pet instance that
	// was killed (plugin off, host restart) can leave that lock behind, and the next
	// CreateCoreWebView2Controller then fails with 0x800800AA / 0x8000FFFF. So every run gets
	// its own profile folder; folders of earlier runs are dropped once their process is gone
	// (a live instance keeps its folder, its WebView2 browser is reading it).
	profileRoot := filepath.Join(os.Getenv("LOCALAPPDATA"), "MagpiePet", "webview2")
	dataDir := filepath.Join(profileRoot, fmt.Sprintf("p%d", os.Getpid()))
	_ = os.MkdirAll(dataDir, 0o755)
	if entries, err := os.ReadDir(profileRoot); err == nil {
		for _, entry := range entries {
			if !entry.IsDir() || entry.Name() == filepath.Base(dataDir) {
				continue
			}
			if pid := profileOwnerPid(entry.Name()); pid > 0 && processAlive(pid) {
				continue
			}
			_ = os.RemoveAll(filepath.Join(profileRoot, entry.Name()))
		}
	}

	chromium = edge.NewChromium()
	chromium.DataPath = dataDir
	chromium.MessageCallback = handleJSMessage
	chromium.AdditionalBrowserArgs = []string{"--disable-features=msWebOOUI,msPdfOOUI"}
	chromium.Embed(hwnd)
	chromium.SetBackgroundColour(0, 0, 0, 0)
	if settings, err := chromium.GetSettings(); err == nil && settings != nil {
		_ = settings.PutAreDefaultContextMenusEnabled(false)
		_ = settings.PutIsStatusBarEnabled(false)
		_ = settings.PutIsZoomControlEnabled(false)
		_ = settings.PutAreDevToolsEnabled(false)
	}
	chromium.Resize()

	token := os.Getenv("MAGPIE_PET_TOKEN")
	if token == "" {
		if b, err := os.ReadFile(filepath.Join(os.Getenv("LOCALAPPDATA"), "MagpiePet", "service-token")); err == nil {
			token = string(b)
		}
	}
	targetURL := fmt.Sprintf("%s/pet?pid=%d&token=%s", *serviceURL, os.Getpid(), token)
	chromium.Navigate(targetURL)

	procShowWindow.Call(hwnd, SW_SHOW)
	procUpdateWindow.Call(hwnd)

	// Lightweight cursor-tracking goroutine so the kitten's eyes smoothly follow the mouse across the whole screen
	// and reliably report whether the pointer is still inside the pet/card window.
	go func() {
		var prevX, prevY int32 = -9999, -9999
		prevInside := false
		ticker := time.NewTicker(55 * time.Millisecond)
		defer ticker.Stop()
		for range ticker.C {
			if mainHwnd == 0 || chromium == nil {
				return
			}
			// The window may land on another monitor (drag, OS window move, resolution change):
			// tell the page its new monitor size and monitor-relative position.
			mon := monitorForWindow(mainHwnd)
			if mon != lastReportedMonitor {
				lastReportedMonitor = mon
				runOnUI(func() { reportPosition() })
			}
			var pt POINT
			procGetCursorPos.Call(uintptr(unsafe.Pointer(&pt)))
			r := getWindowRect(mainHwnd)
			inside := pt.X >= r.Left && pt.X <= r.Right && pt.Y >= r.Top && pt.Y <= r.Bottom
			if pt.X == prevX && pt.Y == prevY && inside == prevInside {
				continue
			}
			prevX, prevY = pt.X, pt.Y
			prevInside = inside
			// Kitten head sits near horizontal center, ~120 logical px above bottom edge
			scale := dpiScale(mainHwnd)
			cx := float64(r.Left+r.Right) / 2.0
			cy := float64(r.Bottom) - 120.0*scale
			dx := float64(pt.X) - cx
			dy := float64(pt.Y) - cy
			dist := math.Hypot(dx, dy)
			nx, ny := 0.0, 0.0
			if dist > 1 {
				mag := math.Min(1.0, dist/(360.0*scale))
				nx = (dx / dist) * mag
				ny = (dy / dist) * mag
			}
			js := fmt.Sprintf("window.__setGlobalGaze && window.__setGlobalGaze(%.3f, %.3f, %t);", nx, ny, inside)
			runOnUI(func() {
				if chromium != nil {
					chromium.Eval(js)
				}
			})
		}
	}()

	var msg MSG
	for {
		ret, _, _ := procGetMessageW.Call(uintptr(unsafe.Pointer(&msg)), 0, 0, 0)
		if int32(ret) <= 0 {
			break
		}
		procTranslateMessage.Call(uintptr(unsafe.Pointer(&msg)))
		procDispatchMessageW.Call(uintptr(unsafe.Pointer(&msg)))
	}
}
