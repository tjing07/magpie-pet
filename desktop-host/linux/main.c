// Magpie Pet desktop host for Linux: a borderless transparent GTK3 + WebKitGTK window showing the
// pet page served by the plugin's loopback service. Same JS contract as the Windows host
// (desktop-host/main.go):
//
//   page -> host (JSON via window.webkit.messageHandlers.magpiePet.postMessage):
//     {type:"drag"} {type:"resize",width,height,anchorBottom} {type:"move",x,y}
//     {type:"top",top} {type:"reset-pos"} {type:"quit"}
//   host -> page (webkit_web_view_evaluate_javascript):
//     window.__setGlobalGaze(nx, ny, inside)   ~55 ms while the cursor moves
//     window.__onHostMoved(x, y, w, h)         after a native drag or reset
//
// Transparency needs a compositing window manager. Absolute window positioning only works under
// X11: Wayland forbids clients from moving their own top-level windows, so on a Wayland session
// with XWayland available we prefer the X11 backend; a pure Wayland session shows the pet at
// whatever position the compositor picks (dragging and walking have no effect there).
//
// Build: gcc -O2 main.c -o ../../bin/magpie-pet-desktop-linux \
//          $(pkg-config --cflags --libs gtk+-3.0 webkit2gtk-4.1) -lm

#include <glib-unix.h>
#include <gtk/gtk.h>
#include <webkit2/webkit2.h>

#include <fcntl.h>
#include <limits.h>
#include <math.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <unistd.h>

static GtkWidget *g_window;
static WebKitWebView *g_web;
static gboolean g_is_top = TRUE;
static guint g_drag_timer = 0;
static double g_drag_mouse_x;
static double g_drag_mouse_y;
static int g_drag_win_x;
static int g_drag_win_y;
static double g_last_mouse_x = -9999;
static double g_last_mouse_y = -9999;
static gboolean g_last_inside = FALSE;
static GdkRectangle g_last_monitor = {-1, -1, -1, -1};

// ---- tiny JSON readers (the page sends flat objects from JSON.stringify) ---------------------

static const char *find_field(const char *json, const char *key, const char *sep) {
  char pattern[64];
  snprintf(pattern, sizeof pattern, "\"%s\":%s", key, sep);
  const char *hit = strstr(json, pattern);
  if (!hit) return NULL;
  hit += strlen(pattern);
  while (*hit == ' ') hit++;
  return hit;
}

static int json_int(const char *json, const char *key, int fallback) {
  const char *p = find_field(json, key, "");
  if (!p) return fallback;
  char *end = NULL;
  long v = strtol(p, &end, 10);
  return end == p ? fallback : (int)v;
}

static gboolean json_bool(const char *json, const char *key, gboolean fallback) {
  const char *p = find_field(json, key, "");
  if (!p) return fallback;
  if (!strncmp(p, "true", 4)) return TRUE;
  if (!strncmp(p, "false", 5)) return FALSE;
  return fallback;
}

// Reads a two-number array field like "screen":[-1920,0] into out[0], out[1].
static gboolean json_pair(const char *json, const char *key, int *out) {
  char pattern[64];
  snprintf(pattern, sizeof pattern, "\"%s\":[", key);
  const char *p = strstr(json, pattern);
  if (!p) return FALSE;
  p += strlen(pattern);
  while (*p == ' ') p++;
  char *end = NULL;
  long first = strtol(p, &end, 10);
  if (end == p) return FALSE;
  p = end;
  while (*p == ',' || *p == ' ') p++;
  long second = strtol(p, &end, 10);
  if (end == p) return FALSE;
  out[0] = (int)first;
  out[1] = (int)second;
  return TRUE;
}

static gboolean json_string(const char *json, const char *key, char *out, size_t out_size) {
  const char *p = find_field(json, key, "\"");
  if (!p) return FALSE;
  size_t i = 0;
  while (*p && *p != '"' && i + 1 < out_size) out[i++] = *p++;
  out[i] = '\0';
  return TRUE;
}

// ---- screen, window and pointer geometry ----------------------------------------------------

static void primary_bounds(int *width, int *height) {
  GdkDisplay *display = gdk_display_get_default();
  GdkMonitor *monitor = display ? gdk_display_get_primary_monitor(display) : NULL;
  if (!monitor && display) monitor = gdk_display_get_monitor(display, 0);
  GdkRectangle geometry = {0, 0, 1920, 1080};
  if (monitor) gdk_monitor_get_geometry(monitor, &geometry);
  *width = geometry.width;
  *height = geometry.height;
}

static void window_rect(int *x, int *y, int *width, int *height) {
  gtk_window_get_position(GTK_WINDOW(g_window), x, y);
  gtk_window_get_size(GTK_WINDOW(g_window), width, height);
}

// The monitor the window currently sits on: the pet page works in coordinates relative to this
// rectangle, so walking stays on the display the pet was dragged to.
static void current_monitor_rect(GdkRectangle *out) {
  out->x = 0;
  out->y = 0;
  out->width = 1920;
  out->height = 1080;
  GdkDisplay *display = gdk_display_get_default();
  if (!display) return;
  GdkWindow *gdk_window = gtk_widget_get_window(g_window);
  GdkMonitor *monitor = gdk_window ? gdk_display_get_monitor_at_window(display, gdk_window) : NULL;
  if (!monitor) monitor = gdk_display_get_primary_monitor(display);
  if (!monitor) monitor = gdk_display_get_monitor(display, 0);
  if (monitor) gdk_monitor_get_geometry(monitor, out);
}

// Bounding box of every monitor: dragging may cross from one display to another.
static void union_monitor_rect(GdkRectangle *out) {
  current_monitor_rect(out);
  GdkDisplay *display = gdk_display_get_default();
  if (!display) return;
  int count = gdk_display_get_n_monitors(display);
  for (int i = 0; i < count; i++) {
    GdkMonitor *monitor = gdk_display_get_monitor(display, i);
    if (!monitor) continue;
    GdkRectangle geo;
    gdk_monitor_get_geometry(monitor, &geo);
    int right = geo.x + geo.width > out->x + out->width ? geo.x + geo.width : out->x + out->width;
    int bottom = geo.y + geo.height > out->y + out->height ? geo.y + geo.height : out->y + out->height;
    if (geo.x < out->x) out->x = geo.x;
    if (geo.y < out->y) out->y = geo.y;
    out->width = right - out->x;
    out->height = bottom - out->y;
  }
}

static void clamp_position_within(int *x, int *y, int width, int height, const GdkRectangle *area) {
  if (*x < area->x) *x = area->x;
  if (*y < area->y) *y = area->y;
  if (*x + width > area->x + area->width) *x = area->x + area->width - width;
  if (*y + height > area->y + area->height - 36) *y = area->y + area->height - height - 36;
  if (*x < area->x) *x = area->x;
  if (*y < area->y) *y = area->y;
}

static void clamp_position(int *x, int *y, int width, int height) {
  GdkRectangle area;
  current_monitor_rect(&area);
  clamp_position_within(x, y, width, height, &area);
}

static gboolean pointer_position(int *x, int *y) {
  GdkSeat *seat = gdk_display_get_default_seat(gdk_display_get_default());
  GdkDevice *device = seat ? gdk_seat_get_pointer(seat) : NULL;
  if (!device) return FALSE;
  gdk_device_get_position(device, NULL, x, y);
  return TRUE;
}

static gboolean pointer_button_down(void) {
  GdkSeat *seat = gdk_display_get_default_seat(gdk_display_get_default());
  GdkDevice *device = seat ? gdk_seat_get_pointer(seat) : NULL;
  GdkWindow *root = gdk_get_default_root_window();
  if (!device || !root) return FALSE;
  GdkModifierType mask = 0;
  gdk_device_get_state(device, root, NULL, &mask);
  return (mask & GDK_BUTTON1_MASK) != 0;
}

static void eval_js(const char *script) {
  if (!g_web) return;
  webkit_web_view_evaluate_javascript(g_web, script, -1, NULL, NULL, NULL, NULL, NULL);
}

static void send_display_info(void) {
  GdkRectangle area;
  current_monitor_rect(&area);
  // The monitor's origin identifies the display across a restart.
  char script[180];
  snprintf(script, sizeof script, "window.__onHostDisplay && window.__onHostDisplay(%d, %d, %d, %d);",
           area.width, area.height, area.x, area.y);
  eval_js(script);
}

static void report_position(void);

// place_on_monitor moves the window to (x, y) on the monitor whose origin is (origin_x, origin_y),
// falling back to the current monitor when that display is gone.
static void place_on_monitor(int x, int y, gboolean have_origin, int origin_x, int origin_y) {
  GdkRectangle area;
  current_monitor_rect(&area);
  if (have_origin) {
    GdkDisplay *display = gdk_display_get_default();
    int count = display ? gdk_display_get_n_monitors(display) : 0;
    for (int i = 0; i < count; i++) {
      GdkMonitor *monitor = gdk_display_get_monitor(display, i);
      if (!monitor) continue;
      GdkRectangle geo;
      gdk_monitor_get_geometry(monitor, &geo);
      if (geo.x == origin_x && geo.y == origin_y) {
        area = geo;
        break;
      }
    }
  }
  int width = 0, height = 0, old_x = 0, old_y = 0;
  window_rect(&old_x, &old_y, &width, &height);
  int nx = area.x + x;
  int ny = area.y + y;
  clamp_position_within(&nx, &ny, width, height, &area);
  gtk_window_move(GTK_WINDOW(g_window), nx, ny);
  report_position();
}

static void report_position(void) {
  if (!g_window || !g_web) return;
  GdkRectangle area;
  current_monitor_rect(&area);
  int x, y, width, height;
  window_rect(&x, &y, &width, &height);
  // Display first: the page stamps the saved position with the monitor origin it reports.
  send_display_info();
  char script[192];
  snprintf(script, sizeof script, "window.__onHostMoved && window.__onHostMoved(%d, %d, %d, %d);",
           x - area.x, y - area.y, width, height);
  eval_js(script);
}

// ---- page -> host messages ------------------------------------------------------------------

static void resize_window(int width, int height, gboolean anchor_bottom) {
  if (width < 120 || height < 120) return;
  int x, y, old_w, old_h;
  window_rect(&x, &y, &old_w, &old_h);
  int nx = x - (width - old_w) / 2;
  int ny = anchor_bottom ? y : y + old_h - height;
  clamp_position(&nx, &ny, width, height);
  gtk_window_resize(GTK_WINDOW(g_window), width, height);
  gtk_window_move(GTK_WINDOW(g_window), nx, ny);
}

static void move_window(int x, int y) {
  GdkRectangle area;
  current_monitor_rect(&area);
  int old_x, old_y, width, height;
  window_rect(&old_x, &old_y, &width, &height);
  int nx = area.x + x;
  int ny = area.y + y;
  clamp_position_within(&nx, &ny, width, height, &area);
  gtk_window_move(GTK_WINDOW(g_window), nx, ny);
}

static void reset_position(void) {
  GdkRectangle area;
  current_monitor_rect(&area);
  int x, y, width, height;
  window_rect(&x, &y, &width, &height);
  int nx = area.x + area.width - width - 28;
  int ny = area.y + area.height - height - 64;
  clamp_position_within(&nx, &ny, width, height, &area);
  gtk_window_move(GTK_WINDOW(g_window), nx, ny);
  report_position();
}

static gboolean drag_tick(gpointer data) {
  (void)data;
  if (!pointer_button_down()) {
    g_drag_timer = 0;
    report_position();
    return G_SOURCE_REMOVE;
  }
  int px = 0, py = 0;
  if (!pointer_position(&px, &py)) return G_SOURCE_CONTINUE;
  int nx = g_drag_win_x + (int)lround(px - g_drag_mouse_x);
  int ny = g_drag_win_y + (int)lround(py - g_drag_mouse_y);
  int x, y, width, height;
  window_rect(&x, &y, &width, &height);
  GdkRectangle union_area;
  union_monitor_rect(&union_area);
  clamp_position_within(&nx, &ny, width, height, &union_area);
  gtk_window_move(GTK_WINDOW(g_window), nx, ny);
  return G_SOURCE_CONTINUE;
}

static void start_drag(void) {
  int px = 0, py = 0;
  if (!pointer_position(&px, &py)) return;
  g_drag_mouse_x = px;
  g_drag_mouse_y = py;
  int width = 0, height = 0;
  window_rect(&g_drag_win_x, &g_drag_win_y, &width, &height);
  if (g_drag_timer) g_source_remove(g_drag_timer);
  g_drag_timer = g_timeout_add(16, drag_tick, NULL);
}

static void on_script_message(WebKitUserContentManager *manager, WebKitJavascriptResult *result, gpointer data) {
  (void)manager;
  (void)data;
  JSCValue *value = webkit_javascript_result_get_js_value(result);
  if (!value) return;
  char *raw = jsc_value_to_string(value);
  if (!raw) return;

  char type[32];
  if (json_string(raw, "type", type, sizeof type)) {
    int screen_pair[2] = {0, 0};
    gboolean has_screen = json_pair(raw, "screen", screen_pair);
    if (!strcmp(type, "hello")) {
      report_position();
    } else if (!strcmp(type, "place")) {
      place_on_monitor(json_int(raw, "x", 0), json_int(raw, "y", 0), has_screen, screen_pair[0], screen_pair[1]);
    } else if (!strcmp(type, "drag")) {
      start_drag();
    } else if (!strcmp(type, "resize")) {
      resize_window(json_int(raw, "width", 0), json_int(raw, "height", 0),
                    json_bool(raw, "anchorBottom", FALSE));
    } else if (!strcmp(type, "move")) {
      move_window(json_int(raw, "x", 0), json_int(raw, "y", 0));
    } else if (!strcmp(type, "reset-pos")) {
      reset_position();
    } else if (!strcmp(type, "top")) {
      g_is_top = json_bool(raw, "top", TRUE);
      gtk_window_set_keep_above(GTK_WINDOW(g_window), g_is_top);
    } else if (!strcmp(type, "quit")) {
      gtk_widget_destroy(g_window);
    }
  }
  g_free(raw);
}

// ---- cursor gaze loop -----------------------------------------------------------------------

static gboolean gaze_tick(gpointer data) {
  (void)data;
  if (!g_window || !g_web) return G_SOURCE_CONTINUE;
  GdkRectangle monitor_now;
  current_monitor_rect(&monitor_now);
  if (monitor_now.x != g_last_monitor.x || monitor_now.y != g_last_monitor.y ||
      monitor_now.width != g_last_monitor.width || monitor_now.height != g_last_monitor.height) {
    g_last_monitor = monitor_now;
    report_position();
  }
  int px = 0, py = 0;
  if (!pointer_position(&px, &py)) return G_SOURCE_CONTINUE;
  int x, y, width, height;
  window_rect(&x, &y, &width, &height);
  gboolean inside = px >= x && px <= x + width && py >= y && py <= y + height;
  if (px == g_last_mouse_x && py == g_last_mouse_y && inside == g_last_inside) return G_SOURCE_CONTINUE;
  g_last_mouse_x = px;
  g_last_mouse_y = py;
  g_last_inside = inside;

  // Kitten head sits near horizontal center, ~120 logical px above the window's bottom edge.
  double head_x = x + width / 2.0;
  double head_y = y + height - 120.0;
  double dx = px - head_x;
  double dy = py - head_y;  // screen coordinates grow downwards, same sign as the Win32 host
  double dist = hypot(dx, dy);
  double nx = 0, ny = 0;
  if (dist > 1) {
    double magnitude = fmin(1.0, dist / 360.0);
    nx = dx / dist * magnitude;
    ny = dy / dist * magnitude;
  }
  char script[160];
  snprintf(script, sizeof script, "window.__setGlobalGaze && window.__setGlobalGaze(%.3f, %.3f, %s);",
           nx, ny, inside ? "true" : "false");
  eval_js(script);
  return G_SOURCE_CONTINUE;
}

// ---- startup --------------------------------------------------------------------------------

static char g_data_dir[PATH_MAX];

static void resolve_data_dir(void) {
  const char *local_app_data = getenv("LOCALAPPDATA");
  if (local_app_data && *local_app_data) {
    snprintf(g_data_dir, sizeof g_data_dir, "%s/MagpiePet", local_app_data);
  } else {
    snprintf(g_data_dir, sizeof g_data_dir, "%s/.config/magpie-pet", g_get_home_dir());
  }
  g_mkdir_with_parents(g_data_dir, 0700);
}

// Single instance: exclusive flock released by the kernel when the process exits.
static gboolean acquire_singleton(void) {
  char path[PATH_MAX + 32];
  snprintf(path, sizeof path, "%s/desktop-host.lock", g_data_dir);
  int fd = open(path, O_CREAT | O_RDWR, 0600);
  if (fd < 0) return TRUE;
  if (flock(fd, LOCK_EX | LOCK_NB) != 0) {
    close(fd);
    return FALSE;
  }
  return TRUE;
}

static void read_token(char *out, size_t out_size) {
  out[0] = '\0';
  const char *env = getenv("MAGPIE_PET_TOKEN");
  if (env && *env) {
    snprintf(out, out_size, "%s", env);
    return;
  }
  char path[PATH_MAX + 32];
  snprintf(path, sizeof path, "%s/service-token", g_data_dir);
  FILE *file = fopen(path, "rb");
  if (!file) return;
  size_t n = fread(out, 1, out_size - 1, file);
  fclose(file);
  out[n] = '\0';
  while (n > 0 && (out[n - 1] == '\n' || out[n - 1] == '\r' || out[n - 1] == ' ')) out[--n] = '\0';
}

static gboolean on_quit_signal(gpointer data) {
  (void)data;
  gtk_main_quit();
  return G_SOURCE_REMOVE;
}

static void on_window_destroy(GtkWidget *widget, gpointer data) {
  (void)widget;
  (void)data;
  gtk_main_quit();
}

int main(int argc, char **argv) {
  const char *service_url = "http://127.0.0.1:38425";
  for (int i = 1; i + 1 < argc; i++) {
    if (!strcmp(argv[i], "--service")) service_url = argv[i + 1];
  }

  // Prefer X11 when XWayland is present: Wayland does not let a client position its own windows.
  if (!getenv("GDK_BACKEND") && getenv("WAYLAND_DISPLAY") && getenv("DISPLAY")) {
    setenv("GDK_BACKEND", "x11", 0);
  }

  resolve_data_dir();
  if (!acquire_singleton()) {
    fprintf(stderr, "Magpie Pet desktop host: already running\n");
    return 0;
  }

  gtk_init(&argc, &argv);

  g_window = gtk_window_new(GTK_WINDOW_TOPLEVEL);
  gtk_window_set_decorated(GTK_WINDOW(g_window), FALSE);
  gtk_window_set_skip_taskbar_hint(GTK_WINDOW(g_window), TRUE);
  gtk_window_set_skip_pager_hint(GTK_WINDOW(g_window), TRUE);
  gtk_window_set_keep_above(GTK_WINDOW(g_window), g_is_top);
  gtk_window_set_accept_focus(GTK_WINDOW(g_window), FALSE);
  gtk_window_set_default_size(GTK_WINDOW(g_window), 236, 226);
  gtk_widget_set_app_paintable(g_window, TRUE);

  GdkScreen *screen = gtk_widget_get_screen(g_window);
  if (screen && gdk_screen_is_composited(screen)) {
    GdkVisual *visual = gdk_screen_get_rgba_visual(screen);
    if (visual) gtk_widget_set_visual(g_window, visual);
  }

  WebKitUserContentManager *content_manager = webkit_user_content_manager_new();
  webkit_user_content_manager_register_script_message_handler(content_manager, "magpiePet");
  g_signal_connect(content_manager, "script-message-received::magpiePet", G_CALLBACK(on_script_message), NULL);

  g_web = WEBKIT_WEB_VIEW(webkit_web_view_new_with_user_content_manager(content_manager));
  GdkRGBA transparent = {0, 0, 0, 0};
  webkit_web_view_set_background_color(g_web, &transparent);
  WebKitSettings *settings = webkit_web_view_get_settings(g_web);
  if (settings) {
    webkit_settings_set_enable_developer_extras(settings, FALSE);
    webkit_settings_set_enable_write_console_messages_to_stdout(settings, FALSE);
  }
  gtk_container_add(GTK_CONTAINER(g_window), GTK_WIDGET(g_web));

  g_signal_connect(g_window, "destroy", G_CALLBACK(on_window_destroy), NULL);
  g_unix_signal_add(SIGTERM, on_quit_signal, NULL);
  g_unix_signal_add(SIGINT, on_quit_signal, NULL);

  gtk_widget_show_all(g_window);

  int screen_w, screen_h;
  primary_bounds(&screen_w, &screen_h);
  int init_x = screen_w - 236 - 28;
  int init_y = screen_h - 226 - 64;
  clamp_position(&init_x, &init_y, 236, 226);
  gtk_window_move(GTK_WINDOW(g_window), init_x, init_y);

  char token[512];
  read_token(token, sizeof token);
  char url[1024];
  snprintf(url, sizeof url, "%s/pet?pid=%d&token=%s", service_url, (int)getpid(), token);
  webkit_web_view_load_uri(g_web, url);

  g_timeout_add(55, gaze_tick, NULL);
  gtk_main();
  return 0;
}
