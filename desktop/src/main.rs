//! Trazo, the desktop app: one window around the diary page, with the diary's server inside.
//!
//! Layout next to the exe:  python\  (the official embeddable Python)   app\  (server.py, ai_engine.py, static\ …)
//! The app starts the server unless one already answers on 127.0.0.1:7450, then opens the diary. Its window cannot be
//! seen until it stands in its place with the page painted (see `opener`); a server that takes long is waited for on the
//! app's own opening page. The server and anything it starts (the AI's llama-server) live in a Windows job object that
//! is closed when the app exits, so closing the window stops all of it.
//!
//! To run a second one beside the diary in use, with everything of its own: TRAZO_PORT, TRAZO_HOME and DIARY_DIR.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs::{File, OpenOptions};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime};

use tauri::{Manager, RunEvent, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// The diary's address on this computer: 7450, or TRAZO_PORT.
fn port() -> u16 {
    static PORT: std::sync::OnceLock<u16> = std::sync::OnceLock::new();
    *PORT.get_or_init(|| own_port().unwrap_or(7450))
}
fn own_port() -> Option<u16> {
    std::env::var("TRAZO_PORT").ok()?.parse().ok()
}
const TITLE: &str = "Trazo"; // GlazeWM's scratchpad rule matches this title

static SERVER: Mutex<Option<Child>> = Mutex::new(None);
static T0: std::sync::OnceLock<Instant> = std::sync::OnceLock::new();

/// One line in %LOCALAPPDATA%\trazo\app.log, with milliseconds since the app started.
fn note(what: &str) {
    use std::io::Write;
    let ms = T0.get_or_init(Instant::now).elapsed().as_millis();
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(data_dir().join("app.log")) {
        let _ = writeln!(f, "{ms:>6} ms  {what}");
    }
}

// Links that leave the diary (the helpline page, tel: numbers, links written in the diary) open in the system's own
// apps, never inside the window. The page opens links with window.open; here that becomes a navigation, which
// on_navigation below refuses and hands to the system browser, so the diary stays where it was.
const LINKS_OUTSIDE: &str = r#"
document.addEventListener("click", (e) => {
  const a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
  if (!a) return;
  const u = new URL(a.href, location.href);
  if (u.origin !== location.origin) { e.preventDefault(); location.assign(u.href); }
}, true);
(() => {
  const open = window.open;
  window.open = function (url, ...rest) {
    try {
      const u = new URL(url, location.href);
      if (u.origin !== location.origin) { location.assign(u.href); return null; }
    } catch (err) { /* not an address: leave it to the browser */ }
    return open.call(window, url, ...rest);
  };
})();
"#;

fn answers(within: u64) -> bool {
    let addr: SocketAddr = ([127, 0, 0, 1], port()).into();
    TcpStream::connect_timeout(&addr, Duration::from_millis(within)).is_ok()
}

/// Whether a diary server runs already. (Windows only gives up on a port nobody listens to after the whole time given:
/// taking the port for a moment tells at once that it is free.)
fn listening() -> bool {
    TcpListener::bind(("127.0.0.1", port())).is_err() && answers(300)
}

fn exe_dir() -> PathBuf {
    std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf)).unwrap_or_default()
}

fn data_dir() -> PathBuf {
    if own_port().is_some() {
        return qd_home().join("app");
    }
    let base = dirs::data_local_dir().unwrap_or_else(std::env::temp_dir);
    base.join("trazo")
}

fn qd_home() -> PathBuf {
    if let Some(set) = ["TRAZO_HOME", "CANDLEWICK_HOME", "QD_HOME"].into_iter().find_map(std::env::var_os) {
        return PathBuf::from(set);
    }
    let home = dirs::home_dir().unwrap_or_default();
    // a folder that could not be moved yet (see move_old_folders) is used where it is, as ai_engine.py does
    [".trazo", ".candlewick", ".quiet-diary"].into_iter().map(|n| home.join(n)).find(|p| p.is_dir())
        .unwrap_or_else(|| home.join(".trazo"))
}

/// Folders of the app's earlier names (Candlewick, and Quiet Diary before it) move once to the new one (same drive: instant).
/// Not while a diary server runs: that may be the earlier app, still writing to them.
fn move_old_folders() {
    if listening() {
        return;
    }
    let local = dirs::data_local_dir().unwrap_or_else(std::env::temp_dir);
    let home = dirs::home_dir().unwrap_or_default();
    let moves = [
        (&home, [".candlewick", ".quiet-diary"], ".trazo"),
        (&local, ["candlewick", "quiet-diary"], "trazo"),
        (&local, ["local.candlewick", "local.quietdiary"], "local.trazo"), // the webview's own storage
    ];
    for (dir, olds, new) in moves {
        for old in olds {
            if dir.join(old).is_dir() && !dir.join(new).exists() {
                let _ = std::fs::rename(dir.join(old), dir.join(new));
            }
        }
    }
}

/// Start the bundled server. Returns a message for the loading page when it can't.
fn start_server() -> Result<(), String> {
    note("checking for a running server");
    if listening() {
        note("a server is already running");
        return Ok(()); // a diary server is already running (for example one started before the app existed)
    }
    let dir = exe_dir();
    let python = dir.join("python").join("pythonw.exe");
    let server = dir.join("app").join("server.py");
    if !python.is_file() || !server.is_file() {
        return Err(format!("The diary's files are missing next to the app ({}).", dir.display()));
    }
    std::fs::create_dir_all(data_dir()).ok();
    let log_path = data_dir().join("server.log");
    let log = OpenOptions::new().create(true).append(true).open(&log_path)
        .or_else(|_| File::create(std::env::temp_dir().join("trazo-server.log")))
        .map_err(|e| e.to_string())?;
    let mut cmd = Command::new(&python);
    cmd.arg(&server).current_dir(dir.join("app")).env("PORT", port().to_string())
        .stdin(Stdio::null()).stdout(log.try_clone().map_err(|e| e.to_string())?).stderr(log);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = cmd.spawn().map_err(|e| format!("Could not start the diary server: {e}"))?;
    #[cfg(windows)]
    win::keep_in_job(&child);
    note("server started");
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(25) {
        if answers(50) {
            note("server answers");
            *SERVER.lock().unwrap() = Some(child);
            return Ok(());
        }
        if let Ok(Some(status)) = child.try_wait() {
            return Err(format!("The diary server stopped ({status}). Its log is {}.", log_path.display()));
        }
        std::thread::sleep(Duration::from_millis(15));
    }
    let _ = child.kill();
    Err(format!("The diary server did not answer. Its log is {}.", log_path.display()))
}

fn show_error(win: &WebviewWindow, msg: &str) {
    let js = format!(
        "document.body.dataset.state='error';document.getElementById('opening-msg').textContent={};",
        serde_json::to_string(msg).unwrap_or_default()
    );
    let _ = win.eval(&js);
}

/// One of the choices made in Settings, as the server keeps it.
fn pref(key: &str) -> Option<String> {
    let s = std::fs::read_to_string(qd_home().join("prefs.json")).ok()?;
    let v = serde_json::from_str::<serde_json::Value>(&s).ok()?;
    v.get(key)?.as_str().map(str::to_string)
}

/// The page's look (Settings → Look): light, dark or auto.
fn page_theme() -> String {
    pref("diary.theme").unwrap_or_else(|| "auto".into())
}

/// Nothing chosen and nothing written yet: a new diary, which begins in Upland (is_new in server.py, static/index.html).
fn new_diary() -> bool {
    if qd_home().join("prefs.json").exists() {
        return false;
    }
    let diary = std::env::var_os("DIARY_DIR").map(PathBuf::from).unwrap_or_else(|| dirs::home_dir().unwrap_or_default().join("diary"));
    let written = |name: &str| name == "kept.md" || (name.len() == 4 && name.bytes().all(|b| b.is_ascii_digit()));
    !std::fs::read_dir(diary).is_ok_and(|mut all| all.any(|e| e.is_ok_and(|e| written(&e.file_name().to_string_lossy()))))
}

/// Settings → Look: the style, only ever as one of the names the pages know. All but Modern put the diary in a frame of
/// their own, which the title bar belongs to.
fn style() -> &'static str {
    if new_diary() {
        return "upland";
    }
    let style = pref("diary.style").unwrap_or_default();
    ["terminal", "almanac", "upland", "loom"].into_iter().find(|s| *s == style).unwrap_or("modern")
}

/// One choice of a style's own settings: the one that is stored if it is among these names, else the first of them.
fn chosen(key: &str, field: &str, names: &[&'static str]) -> &'static str {
    let set = pref(key).and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|v| v.get(field).and_then(|g| g.as_str()).map(str::to_string)).unwrap_or_default();
    names.iter().copied().find(|n| *n == set).unwrap_or(names[0])
}

/// The Almanac's colours in the dark.
fn night() -> &'static str {
    chosen("diary.almanac", "night", &["midnight", "verdigris", "ink"])
}

/// Upland's colours in the dark.
fn dusk() -> &'static str {
    chosen("diary.upland", "night", &["northern", "lastlight", "spruce", "umber"])
}

/// The Loom's dyed wool.
fn dye() -> &'static str {
    chosen("diary.loom", "dye", &["madder", "indigo", "walnut"])
}

/// The look for the opening page, only ever as one of the names it knows.
fn look_script() -> String {
    let theme = page_theme();
    let theme = ["light", "dark"].into_iter().find(|t| *t == theme).unwrap_or("auto");
    let style = style();
    let glow = chosen("diary.terminal", "glow", &["amber", "copper", "cream", "green"]);
    let night = night();
    let (dusk, dye) = (dusk(), dye());
    format!("window.__cwTheme = '{theme}'; window.__cwStyle = '{style}'; window.__cwGlow = '{glow}'; window.__cwNight = '{night}'; \
             window.__cwDusk = '{dusk}'; window.__cwDye = '{dye}';")
}

/// The paper in the light and in the dark, for the diary's page to have before its styles are there.
fn paper_script() -> String {
    let hex = |dark| {
        let (r, g, b) = paper(dark);
        format!("#{r:02X}{g:02X}{b:02X}")
    };
    format!("window.__cwPaper = {{ light: '{}', dark: '{}' }};", hex(false), hex(true))
}

/// The colour of the page's paper, or of what is behind it.
fn paper(dark: bool) -> (u8, u8, u8) {
    match (style(), dark) {
        ("terminal", true) => (0x06, 0x04, 0x03),
        ("terminal", false) => (0x2A, 0x21, 0x1A),
        ("almanac", true) => match night() {
            "verdigris" => (0x09, 0x10, 0x11),
            "ink" => (0x0B, 0x09, 0x08),
            _ => (0x09, 0x0D, 0x16),
        },
        ("almanac", false) => (0xE2, 0xD3, 0xC0),
        ("upland", true) => match dusk() {
            "lastlight" => (0x0D, 0x0B, 0x0F),
            "spruce" => (0x08, 0x0C, 0x0B),
            "umber" => (0x0D, 0x0A, 0x07),
            _ => (0x08, 0x0C, 0x0D),
        },
        ("upland", false) => (0xEF, 0xE1, 0xD3),
        ("loom", true) => (0x2A, 0x21, 0x1B),
        ("loom", false) => (0xEC, 0xE1, 0xD0),
        (_, true) => (0x1C, 0x1A, 0x17),
        (_, false) => (0xF2, 0xEE, 0xE6),
    }
}

fn wants_dark(win: &WebviewWindow) -> bool {
    match page_theme().as_str() {
        "dark" => true,
        "light" => false,
        _ => matches!(win.theme(), Ok(tauri::Theme::Dark)),
    }
}

/// Keep the title bar in the page's paper colour (the frame's or the sky's in the other styles), following Settings → Look and the system theme.
fn follow_theme(win: WebviewWindow) {
    #[cfg(windows)]
    std::thread::spawn(move || {
        let prefs = qd_home().join("prefs.json");
        let mut last: Option<(bool, Option<SystemTime>)> = None;
        loop {
            let stamp = std::fs::metadata(&prefs).and_then(|m| m.modified()).ok();
            let dark = wants_dark(&win);
            if last != Some((dark, stamp)) {
                if let Ok(h) = win.hwnd() {
                    win::paint_frame(h.0 as _, dark, style(), if style() == "upland" { dusk() } else { night() }, dye());
                }
                last = Some((dark, stamp));
            }
            std::thread::sleep(Duration::from_millis(700));
        }
    });
}

fn allowed(url: &Url) -> bool {
    match url.scheme() {
        "tauri" | "about" | "data" => true,
        "http" | "https" => matches!(url.host_str(), Some("tauri.localhost") | Some("127.0.0.1") | Some("localhost"))
            && (url.host_str() == Some("tauri.localhost") || url.port() == Some(port())),
        _ => false,
    }
}

/// What happens while the app opens.
enum Step {
    Server(Result<(), String>),
    /// A page is painted: the app's own ("shell") or the diary's.
    Painted { diary: bool },
}

/// How long the diary's page is waited for before the app's own opening page is shown instead.
const SLOW: Duration = Duration::from_millis(2500);
/// After this the window is shown whatever is in it.
const LATEST: Duration = Duration::from_secs(8);
/// How long the stroke takes to be written, and its stop.
const WRITTEN: Duration = Duration::from_millis(1600);

/// Sees the opening through: the diary's page is opened as soon as the server answers, the window is shown once a page is
/// painted in it, and the stroke begins as it comes up.
fn opener(win: &WebviewWindow, steps: &Receiver<Step>) {
    let start = Instant::now();
    let (mut shown, mut shell, mut failed): (Option<Instant>, bool, Option<String>) = (None, false, None);
    let mut left = false; // the app's own page, for the diary's
    loop {
        let wait = match shown {
            Some(_) => Duration::from_secs(3600),
            None if start.elapsed() < SLOW => SLOW - start.elapsed(),
            None => Duration::from_millis(100),
        };
        let mut painted = false;
        match steps.recv_timeout(wait) {
            Ok(Step::Server(Ok(()))) => {
                // (a stroke that is seen is written to its end first, and the diary's page starts with the mark there)
                let written = shown.map_or(String::new(), |t| {
                    std::thread::sleep(WRITTEN.saturating_sub(t.elapsed()));
                    format!("?written={}", t.elapsed().as_millis())
                });
                note("opening the diary page");
                let url: Url = format!("http://127.0.0.1:{}/{written}", port()).parse().expect("diary url");
                match win.navigate(url) {
                    Ok(()) => (left, shell) = (true, false),
                    Err(e) => failed = Some(format!("Could not open the diary: {e}")),
                }
            }
            Ok(Step::Server(Err(msg))) => failed = Some(msg),
            Ok(Step::Painted { diary }) => {
                note(if diary { "the diary is painted" } else { "the opening page is painted" });
                shell |= !diary && !left;
                painted = diary;
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return,
        }
        if shell {
            if let Some(msg) = &failed {
                show_error(win, msg);
            }
        }
        let late = start.elapsed() >= LATEST || (shell && (failed.is_some() || start.elapsed() >= SLOW));
        if painted || late {
            // (a page that comes after the window was shown carries on where the stroke is)
            let ms = shown.map_or(0, |t| t.elapsed().as_millis());
            if shown.is_none() {
                shown = Some(Instant::now());
                in_place(win);
                let _ = win.eval("window.__cwGo && window.__cwGo(0)");
                come_up(win);
                note("the window is shown");
            } else if painted {
                let _ = win.eval(format!("window.__cwGo && window.__cwGo({ms})"));
            }
        }
    }
}

/// Waits until nobody moves the window any more: a window manager puts it in its place just after it opens.
fn in_place(win: &WebviewWindow) {
    let at = || (win.outer_position().ok(), win.outer_size().ok());
    let (mut last, mut still) = (at(), 0);
    for _ in 0..25 {
        std::thread::sleep(Duration::from_millis(16));
        let now = at();
        still = if now == last { still + 1 } else { 0 };
        last = now;
        if still == 3 {
            return;
        }
    }
}

/// The window, unseen until now, comes up in a sixth of a second.
fn come_up(win: &WebviewWindow) {
    #[cfg(windows)]
    if let Ok(h) = win.hwnd() {
        for step in 1..=10 {
            let left = 1.0 - step as f32 / 10.0;
            win::see_through(h.0 as _, (255.0 * (1.0 - left * left)) as u8);
            std::thread::sleep(Duration::from_millis(16));
        }
    }
    #[cfg(not(windows))]
    let _ = win.show();
}

fn main() {
    T0.get_or_init(Instant::now);
    move_old_folders();
    let mut builder = tauri::Builder::default();
    if own_port().is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }));
    }
    builder
        .setup(|app| {
            note("---- app start");
            // The server starts while the window and its webview are being created (each takes about a second).
            let (tx, rx) = std::sync::mpsc::channel();
            let painted = tx.clone();
            std::thread::spawn(move || {
                let _ = tx.send(Step::Server(start_server()));
            });
            let mut window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()));
            if own_port().is_some() {
                window = window.data_directory(data_dir().join("webview"));
            }
            let win = window
                .title(TITLE)
                .inner_size(920.0, 1000.0)
                .min_inner_size(420.0, 420.0)
                // on a small screen: smaller, and clear of the taskbar
                .prevent_overflow_with_margin(tauri::LogicalSize::new(24.0, 24.0))
                .center()
                .visible(false)
                .initialization_script(LINKS_OUTSIDE)
                // the pages say when they are painted and wait for the word before the stroke begins
                .initialization_script("window.__cwHold = true;")
                .initialization_script(paper_script())
                // the opening page follows Settings → Look too, not only the system's light or dark
                .initialization_script(look_script())
                .on_navigation(move |url| {
                    if allowed(url) {
                        return true;
                    }
                    if url.scheme() == "trazo" {
                        let _ = painted.send(Step::Painted { diary: url.path() == "painted-diary" });
                        return false;
                    }
                    if matches!(url.scheme(), "https" | "http" | "tel" | "mailto") {
                        #[cfg(windows)]
                        win::open_outside(url.as_str());
                    }
                    false
                })
                .build()?;
            note("window created");
            // the colour under the pages, for wherever one is not painted yet
            let dark = wants_dark(&win);
            let (r, g, b) = paper(dark);
            let _ = win.set_background_color(Some(tauri::window::Color(r, g, b, 255)));
            // Open, but seen through: the page is painted and a window manager finds the window and puts it in its place,
            // and none of it shows. (The cloak covers the moment before the window can be seen through.)
            #[cfg(windows)]
            if let Ok(h) = win.hwnd() {
                let h = h.0 as _;
                win::paint_frame(h, dark, style(), if style() == "upland" { dusk() } else { night() }, dye());
                win::cloak(h, true);
                let _ = win.show();
                win::see_through(h, 0);
                win::cloak(h, false);
                let _ = win.set_focus();
            }
            follow_theme(win.clone());
            std::thread::spawn(move || opener(&win, &rx));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("the diary app could not start")
        .run(|_app, event| {
            if let RunEvent::Exit = event {
                if let Some(mut c) = SERVER.lock().unwrap().take() {
                    let _ = c.kill(); // the job object then ends whatever the server started
                }
            }
        });
}

#[cfg(windows)]
mod win {
    use std::ffi::c_void;
    use std::os::windows::io::AsRawHandle;
    use std::process::Child;
    use std::sync::OnceLock;

    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_CAPTION_COLOR, DWMWA_CLOAK, DWMWA_TEXT_COLOR,
        DWMWA_USE_IMMERSIVE_DARK_MODE,
    };
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetLayeredWindowAttributes, SetWindowLongPtrW, GWL_EXSTYLE, LWA_ALPHA, SW_SHOWNORMAL,
        WS_EX_LAYERED,
    };

    struct Job(isize);
    static JOB: OnceLock<Job> = OnceLock::new();

    /// Put the server in a job that Windows closes with this app, taking the server and its children with it.
    pub fn keep_in_job(child: &Child) {
        let job = JOB.get_or_init(|| unsafe {
            let h = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if !h.is_null() {
                let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                SetInformationJobObject(h, JobObjectExtendedLimitInformation, &info as *const _ as *const c_void,
                    std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32);
            }
            Job(h as isize)
        });
        if job.0 != 0 {
            unsafe { AssignProcessToJobObject(job.0 as _, child.as_raw_handle() as _) };
        }
    }

    /// A cloaked window is open and draws, but is not on the screen.
    pub fn cloak(hwnd: HWND, on: bool) {
        let on = on as i32;
        unsafe { DwmSetWindowAttribute(hwnd, DWMWA_CLOAK as _, &on as *const i32 as *const c_void, 4) };
    }

    /// How much of the window is seen, frame and all: 0 nothing, 255 all of it.
    pub fn see_through(hwnd: HWND, seen: u8) {
        unsafe {
            let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            if style & WS_EX_LAYERED as isize == 0 {
                SetWindowLongPtrW(hwnd, GWL_EXSTYLE, style | WS_EX_LAYERED as isize);
            }
            SetLayeredWindowAttributes(hwnd, 0, seen, LWA_ALPHA);
        }
    }

    fn colorref(rgb: u32) -> u32 {
        ((rgb & 0xFF) << 16) | (rgb & 0xFF00) | ((rgb >> 16) & 0xFF) // 0xRRGGBB → Windows' 0x00BBGGRR
    }

    /// Title bar, its text and the window border in the diary's colours (Windows 11).
    pub fn paint_frame(hwnd: HWND, dark: bool, style: &str, night: &str, dye: &str) {
        let (paper, ink) = match (style, dark) {
            ("terminal", true) => (0x40382E, 0xA99C87),
            ("terminal", false) => (0xEADFCE, 0x51432E),
            ("almanac", true) => (match night { "verdigris" => 0x0A1213, "ink" => 0x0D0B0A, _ => 0x0A0F1A }, 0xA99A88),
            ("almanac", false) => (0xEBDFCE, 0x5E4F3E),
            ("upland", true) => (match night { "lastlight" => 0x17151D, "spruce" => 0x101716, "umber" => 0x1B1613, _ => 0x0F1719 }, 0xA99A88),
            ("upland", false) => (0xE7DAD2, 0x5B4C41),
            ("loom", true) => (0x191410, 0xB5A48E),
            ("loom", false) => (if dye == "indigo" { 0xDDD5C6 } else { 0xE3D3BA }, 0x55432F),
            (_, true) => (0x1C1A17, 0xE7E1D5),
            (_, false) => (0xF2EEE6, 0x23211E),
        };
        let (caption, text, border, dark_mode) = (colorref(paper), colorref(ink), colorref(paper), dark as i32);
        unsafe {
            DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE as _, &dark_mode as *const i32 as *const c_void, 4);
            DwmSetWindowAttribute(hwnd, DWMWA_CAPTION_COLOR as _, &caption as *const u32 as *const c_void, 4);
            DwmSetWindowAttribute(hwnd, DWMWA_TEXT_COLOR as _, &text as *const u32 as *const c_void, 4);
            DwmSetWindowAttribute(hwnd, DWMWA_BORDER_COLOR as _, &border as *const u32 as *const c_void, 4);
        }
    }

    pub fn open_outside(url: &str) {
        let wide = |s: &str| s.encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>();
        let (verb, target) = (wide("open"), wide(url));
        unsafe {
            ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), target.as_ptr(), std::ptr::null(), std::ptr::null(),
                SW_SHOWNORMAL);
        }
    }
}
