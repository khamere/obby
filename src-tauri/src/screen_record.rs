//! Recording a rectangle of the desktop, natively.
//!
//! The browser's screen capture always asks the person to pick a screen, which
//! is the wrong question when they have already drawn a rectangle. Each system
//! ships something that records a given rect directly, so that is what we
//! drive: macOS has `screencapture`, and elsewhere it is ffmpeg, or
//! wf-recorder on a wlroots compositor.

use std::path::PathBuf;
#[cfg(not(target_os = "windows"))]
use std::process::Child;
use std::process::Command;
use std::sync::Mutex;
use std::time::Duration;
#[cfg(not(target_os = "windows"))]
use std::time::Instant;
use tauri::Manager;

/// How long a recorder gets to finish its file once asked to stop. A slow
/// machine can still be encoding queued frames, and we wait off the main thread.
const STOP_TIMEOUT: Duration = Duration::from_secs(120);
/// How long a recorder gets when its file is thrown away, at cancel or when
/// the app quits, which nobody should wait on.
const QUIT_TIMEOUT: Duration = Duration::from_secs(2);
/// A recorder that cannot open the display or its encoder exits within this.
#[cfg(not(target_os = "windows"))]
const STARTUP_CHECK: Duration = Duration::from_millis(500);

/// The rectangle to record, in desktop points with the origin at the top left
/// of the primary screen.
#[derive(Debug, Clone, Copy, serde::Deserialize)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

/// `finished` holds the one file the webview is allowed to ask for, so naming
/// a path from JavaScript can never reach anything else on disk.
#[derive(Default)]
pub struct RecorderState {
    running: Mutex<Option<Recording>>,
    finished: Mutex<Option<PathBuf>>,
}

pub struct Recording {
    backend: Backend,
    path: PathBuf,
}

/// Where the pixels come from. Most systems ship a recorder we can drive as a
/// command; Windows ships the pieces as an API instead.
enum Backend {
    #[cfg(not(target_os = "windows"))]
    Process(Child),
    #[cfg(target_os = "windows")]
    Native(crate::screen_record_windows::WindowsRecording),
}

/// The program and arguments that record `rect` into `path`. Split out so the
/// per-system flags can be checked without recording anything.
#[cfg(not(target_os = "windows"))]
pub fn record_command(rect: Rect, path: &str, audio: bool) -> (String, Vec<String>) {
    #[cfg(target_os = "macos")]
    {
        let mut args = vec![
            "-v".into(),
            // No shutter sound, and no interactive selection: the rectangle is
            // already chosen.
            "-x".into(),
            format!("-R{},{},{},{}", rect.x, rect.y, rect.width, rect.height),
        ];
        if audio {
            args.push("-g".into());
        }
        args.push(path.into());
        ("screencapture".into(), args)
    }

    #[cfg(not(target_os = "macos"))]
    {
        #[cfg(target_os = "linux")]
        if wayland_session() && has_binary("wf-recorder") {
            let mut args = vec![
                "-g".into(),
                format!("{},{} {}x{}", rect.x, rect.y, rect.width, rect.height),
                "-f".into(),
                path.into(),
            ];
            if audio {
                args.push("--audio".into());
            }
            return ("wf-recorder".into(), args);
        }
        let mut args = vec![
            "-nostdin".into(),
            "-f".into(),
            "x11grab".into(),
            "-framerate".into(),
            "30".into(),
            "-video_size".into(),
            format!("{}x{}", rect.width, rect.height),
            "-i".into(),
            x11_input(std::env::var("DISPLAY").ok().as_deref(), rect.x, rect.y),
        ];
        if audio {
            args.extend(["-f".into(), "pulse".into(), "-i".into(), "default".into()]);
        }
        args.extend([
            "-c:v".into(),
            "libx264".into(),
            "-preset".into(),
            "ultrafast".into(),
            "-pix_fmt".into(),
            "yuv420p".into(),
            "-y".into(),
            path.into(),
        ]);
        ("ffmpeg".into(), args)
    }
}

/// The x11grab input for a rectangle on the display this session runs on,
/// which is not always the first one.
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn x11_input(display: Option<&str>, x: i32, y: i32) -> String {
    let display = display
        .filter(|display| !display.is_empty())
        .unwrap_or(":0.0");
    format!("{display}+{x},{y}")
}

/// What the recorder itself writes. macOS records QuickTime whatever the file
/// is called, so that is remuxed to MP4 afterwards.
pub fn capture_extension() -> &'static str {
    if cfg!(target_os = "macos") {
        "mov"
    } else {
        "mp4"
    }
}

/// How a finished recording is turned into MP4, or None when the file already
/// is one. Nothing is re-encoded: the same video and audio are put into the
/// container every client can play.
pub fn remux_command(source: &str, target: &str) -> Option<(String, Vec<String>)> {
    if capture_extension() == "mp4" {
        return None;
    }
    // Shipped with macOS, so every Mac takes the same path whether or not
    // someone happens to have installed ffmpeg.
    if has_binary("avconvert") {
        return Some((
            "avconvert".into(),
            vec![
                "--source".into(),
                source.into(),
                "--output".into(),
                target.into(),
                "--preset".into(),
                "PresetPassthrough".into(),
            ],
        ));
    }
    if has_binary("ffmpeg") {
        return Some((
            "ffmpeg".into(),
            vec![
                "-v".into(),
                "error".into(),
                "-i".into(),
                source.into(),
                "-c".into(),
                "copy".into(),
                // Puts the index first so a player can start before the whole
                // file has arrived.
                "-movflags".into(),
                "+faststart".into(),
                "-y".into(),
                target.into(),
            ],
        ));
    }
    None
}

pub fn has_binary(name: &str) -> bool {
    Command::new("which")
        .arg(name)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

/// A session running through XWayland sets WAYLAND_DISPLAY too, and there it
/// is X11 that answers, so GDK_BACKEND has the last word.
#[cfg(target_os = "linux")]
fn wayland_session() -> bool {
    if std::env::var("GDK_BACKEND")
        .map(|v| v == "x11")
        .unwrap_or(false)
    {
        return false;
    }
    std::env::var("WAYLAND_DISPLAY").is_ok()
        || std::env::var("XDG_SESSION_TYPE")
            .map(|v| v == "wayland")
            .unwrap_or(false)
}

/// True when this system can both place the picker over the desktop and record
/// the rectangle it returns. Windows records through an API that is part of the
/// system, so there is nothing there that could be missing.
#[tauri::command]
pub fn region_recording_supported() -> bool {
    if cfg!(mobile) {
        return false;
    }
    if cfg!(target_os = "windows") {
        return true;
    }
    if cfg!(target_os = "macos") {
        return has_binary("screencapture");
    }
    #[cfg(target_os = "linux")]
    {
        // Wayland gives a window no say in where it goes, so the picker cannot
        // be put over a chosen screen at all.
        if wayland_session() {
            return false;
        }
    }
    has_binary("ffmpeg")
}

#[cfg(target_os = "macos")]
#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGPreflightScreenCaptureAccess() -> bool;
    fn CGRequestScreenCaptureAccess() -> bool;
}

/// True when this app may record the screen. On macOS `screencapture` records
/// as us, so we ask before drawing anything; the system shows its own prompt
/// only the first time and answers false silently after that.
#[tauri::command]
pub fn screen_recording_allowed() -> bool {
    #[cfg(target_os = "macos")]
    // SAFETY: both calls take no arguments and only read or request the
    // Screen Recording permission of this process.
    unsafe {
        CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess()
    }
    #[cfg(not(target_os = "macos"))]
    true
}

#[tauri::command]
pub async fn start_region_recording(
    state: tauri::State<'_, RecorderState>,
    rect: Rect,
    crop: Rect,
    audio: bool,
    monitor: Option<usize>,
) -> Result<String, String> {
    let path = start(&state, rect, crop, audio, monitor)?;
    // A recorder that fails says so at once, so we report it now rather than
    // when the person presses stop.
    #[cfg(not(target_os = "windows"))]
    {
        tokio::time::sleep(STARTUP_CHECK).await;
        check_started(&state)?;
    }
    Ok(path)
}

fn start(
    state: &RecorderState,
    rect: Rect,
    crop: Rect,
    audio: bool,
    monitor: Option<usize>,
) -> Result<String, String> {
    let mut slot = state.running.lock().map_err(|e| e.to_string())?;
    if slot.is_some() {
        return Err("a recording is already running".into());
    }
    if rect.width == 0 || rect.height == 0 {
        return Err("the chosen area is empty".into());
    }
    discard_finished(state)?;

    let path = std::env::temp_dir().join(format!(
        "obby-screen-{}.{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or_default(),
        capture_extension()
    ));
    let path_str = path.to_string_lossy().to_string();
    #[cfg(target_os = "linux")]
    create_private_file(&path)?;

    #[cfg(target_os = "windows")]
    let backend = {
        let _ = (audio, rect);
        Backend::Native(crate::screen_record_windows::start(
            crop,
            &path_str,
            monitor.unwrap_or(0),
        )?)
    };
    #[cfg(not(target_os = "windows"))]
    let backend = {
        let _ = (monitor, crop);
        let (program, args) = record_command(rect, &path_str, audio);
        Backend::Process(recorder_command(&program, &args).spawn().map_err(|e| {
            let _ = std::fs::remove_file(&path);
            format!("could not start {program}: {e}")
        })?)
    };

    *slot = Some(Recording { backend, path });
    Ok(path_str)
}

/// We give the recorder no input, since one reading a terminal can wait on a
/// question nobody sees, such as whether to overwrite the file we created.
#[cfg(not(target_os = "windows"))]
fn recorder_command(program: &str, args: &[String]) -> Command {
    let mut command = Command::new(program);
    command.args(args).stdin(std::process::Stdio::null());
    command
}

#[cfg(not(target_os = "windows"))]
fn check_started(state: &RecorderState) -> Result<(), String> {
    let mut slot = state.running.lock().map_err(|e| e.to_string())?;
    let exited = match slot.as_mut() {
        Some(Recording {
            backend: Backend::Process(child),
            ..
        }) => child.try_wait().ok().flatten(),
        None => None,
    };
    let Some(status) = exited else {
        return Ok(());
    };
    if let Some(recording) = slot.take() {
        let _ = std::fs::remove_file(&recording.path);
    }
    Err(format!("the recorder stopped at once ({status})"))
}

/// Waiting for the recorder and moving the file take a while, so we do them
/// away from the thread that runs the window.
async fn off_the_main_thread<T: Send + 'static>(
    app: tauri::AppHandle,
    work: fn(&RecorderState) -> Result<T, String>,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || work(&app.state::<RecorderState>()))
        .await
        .map_err(|e| e.to_string())?
}

/// Ends the recording and returns the finished file. The recorder is asked to
/// stop rather than killed, since only a clean stop writes the index a player
/// needs to open the file at all.
#[tauri::command]
pub async fn stop_region_recording(app: tauri::AppHandle) -> Result<String, String> {
    off_the_main_thread(app, |state| stop(state, STOP_TIMEOUT)).await
}

fn stop(state: &RecorderState, timeout: Duration) -> Result<String, String> {
    let mut slot = state.running.lock().map_err(|e| e.to_string())?;
    let Some(recording) = slot.take() else {
        return Err("nothing is recording".into());
    };
    if let Err(e) = finish(recording.backend, timeout) {
        let _ = std::fs::remove_file(&recording.path);
        return Err(e);
    }
    let written = std::fs::metadata(&recording.path)
        .map(|meta| meta.len() > 0)
        .unwrap_or(false);
    if !written {
        let _ = std::fs::remove_file(&recording.path);
        return Err("the recorder wrote no file".into());
    }
    let ready = to_mp4(&recording.path);
    *state.finished.lock().map_err(|e| e.to_string())? = Some(PathBuf::from(&ready));
    Ok(ready)
}

/// Linux shares its temp directory between users, so the recording file is
/// ours alone before the recorder writes into it, and a name someone else
/// already took is refused. macOS and Windows give each user a private one.
#[cfg(target_os = "linux")]
fn create_private_file(path: &std::path::Path) -> Result<(), String> {
    use std::os::unix::fs::OpenOptionsExt;

    std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)
        .map(|_| ())
        .map_err(|e| format!("could not create {}: {e}", path.display()))
}

/// Remuxes into MP4 when this system records something else, keeping the
/// original only if there is nothing here that can do it.
fn to_mp4(source: &std::path::Path) -> String {
    let source_str = source.to_string_lossy().to_string();
    let target = source.with_extension("mp4");
    let target_str = target.to_string_lossy().to_string();
    let Some((program, args)) = remux_command(&source_str, &target_str) else {
        return source_str;
    };
    let ran = Command::new(&program)
        .args(&args)
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    if ran && target.exists() {
        let _ = std::fs::remove_file(source);
        return target_str;
    }
    source_str
}

#[tauri::command]
pub async fn cancel_region_recording(app: tauri::AppHandle) -> Result<(), String> {
    off_the_main_thread(app, |state| cancel(state, QUIT_TIMEOUT)).await
}

/// Ends a recording still running when the app quits, so its recorder does not
/// go on filling the disk, and removes the files nobody will take now.
pub fn shut_down(state: &RecorderState) {
    let _ = cancel(state, QUIT_TIMEOUT);
}

fn cancel(state: &RecorderState, timeout: Duration) -> Result<(), String> {
    let mut slot = state.running.lock().map_err(|e| e.to_string())?;
    if let Some(recording) = slot.take() {
        let _ = finish(recording.backend, timeout);
        let _ = std::fs::remove_file(&recording.path);
    }
    discard_finished(state)
}

/// Takes the waiting recording off disk. A recording never outlives the message
/// it was made for, so an abandoned one goes before the next one starts.
fn discard_finished(state: &RecorderState) -> Result<(), String> {
    if let Some(path) = state.finished.lock().map_err(|e| e.to_string())?.take() {
        let _ = std::fs::remove_file(path);
    }
    Ok(())
}

/// Hands the finished recording to the webview as raw bytes and takes it off
/// disk. The page accepts both shapes a byte response can arrive in, so the
/// file reaches the filehost exactly as it was written.
#[tauri::command]
pub async fn take_recording(app: tauri::AppHandle) -> Result<tauri::ipc::Response, String> {
    off_the_main_thread(app, take)
        .await
        .map(tauri::ipc::Response::new)
}

fn take(state: &RecorderState) -> Result<Vec<u8>, String> {
    let path = state
        .finished
        .lock()
        .map_err(|e| e.to_string())?
        .take()
        .ok_or("no recording is waiting")?;
    let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(&path);
    Ok(bytes)
}

/// Ends a recording so the file is complete, whichever way it was made.
fn finish(backend: Backend, timeout: Duration) -> Result<(), String> {
    match backend {
        #[cfg(not(target_os = "windows"))]
        Backend::Process(mut child) => {
            interrupt(&child);
            if wait_or_kill(&mut child, timeout) {
                Ok(())
            } else {
                Err("the recorder did not finish its file in time".into())
            }
        }
        #[cfg(target_os = "windows")]
        Backend::Native(recording) => {
            let _ = timeout;
            recording.stop()
        }
    }
}

/// Kills a recorder that has not exited within `timeout`, so one that hangs
/// cannot hold up whoever waits for it. False when it had to be killed, since
/// a killed recorder leaves a file without the index a player needs.
#[cfg(not(target_os = "windows"))]
fn wait_or_kill(child: &mut Child, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        match child.try_wait() {
            Ok(Some(_)) => return true,
            Ok(None) => std::thread::sleep(Duration::from_millis(50)),
            Err(_) => break,
        }
    }
    let _ = child.kill();
    let _ = child.wait();
    false
}

#[cfg(unix)]
fn interrupt(child: &Child) {
    // SIGINT is what tells screencapture, ffmpeg and wf-recorder alike to
    // finish the file they are writing.
    unsafe {
        libc::kill(child.id() as libc::pid_t, libc::SIGINT);
    }
}

#[cfg(all(test, not(target_os = "windows")))]
mod tests {
    use super::*;

    fn rect() -> Rect {
        Rect {
            x: 12,
            y: 34,
            width: 640,
            height: 480,
        }
    }

    #[test]
    fn records_the_given_rectangle() {
        let (program, args) = record_command(rect(), "/tmp/out.mov", false);
        let joined = args.join(" ");
        assert!(!program.is_empty());
        if cfg!(target_os = "macos") {
            assert_eq!(program, "screencapture");
            // The rect is passed through as-is: no picker, no whole screen.
            assert!(joined.contains("-R12,34,640,480"), "{joined}");
            assert!(joined.contains("-v"), "{joined}");
        } else {
            assert!(joined.contains("640x480"), "{joined}");
        }
        assert!(joined.contains("/tmp/out.mov"), "{joined}");
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn records_from_the_display_the_session_runs_on() {
        std::env::set_var("DISPLAY", ":1");
        let (program, args) = record_command(rect(), "/tmp/out.mp4", false);
        if program == "ffmpeg" {
            assert_eq!(args[0], "-nostdin");
            assert!(args.contains(&":1+12,34".to_string()), "{args:?}");
        }
        assert_eq!(x11_input(Some(":1.0"), 5, 6), ":1.0+5,6");
        assert_eq!(x11_input(None, 5, 6), ":0.0+5,6");
        assert_eq!(x11_input(Some(""), 5, 6), ":0.0+5,6");
    }

    #[test]
    fn a_recorder_that_exits_at_once_is_reported_at_start() {
        let path = std::env::temp_dir().join(format!("obby-early-test-{}.mp4", std::process::id()));
        std::fs::write(&path, b"").unwrap();
        let child = Command::new("sh").args(["-c", "exit 1"]).spawn().unwrap();
        std::thread::sleep(Duration::from_millis(300));
        let state = RecorderState::default();
        *state.running.lock().unwrap() = Some(Recording {
            backend: Backend::Process(child),
            path: path.clone(),
        });

        assert!(check_started(&state).is_err());
        assert!(state.running.lock().unwrap().is_none());
        assert!(!path.exists());
    }

    #[test]
    fn a_recorder_that_keeps_running_counts_as_started() {
        let child = Command::new("sleep").arg("5").spawn().unwrap();
        let state = RecorderState::default();
        *state.running.lock().unwrap() = Some(Recording {
            backend: Backend::Process(child),
            path: PathBuf::from("/nonexistent/obby-test.mp4"),
        });

        assert!(check_started(&state).is_ok());
        let running = state.running.lock().unwrap().take();
        if let Some(Recording {
            backend: Backend::Process(mut child),
            ..
        }) = running
        {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn the_recorder_reads_no_terminal() {
        let args = ["-c".to_string(), "readlink /proc/self/fd/0".to_string()];
        let output = recorder_command("sh", &args)
            .stdout(std::process::Stdio::piped())
            .spawn()
            .unwrap()
            .wait_with_output()
            .unwrap();
        assert_eq!(String::from_utf8_lossy(&output.stdout).trim(), "/dev/null");
    }

    #[test]
    fn asks_for_audio_only_when_wanted() {
        let (_, quiet) = record_command(rect(), "/tmp/out.mov", false);
        let (_, loud) = record_command(rect(), "/tmp/out.mov", true);
        assert!(loud.len() > quiet.len());
    }

    #[test]
    fn a_recorder_that_ignores_the_stop_signal_is_killed() {
        let child = Command::new("sh")
            .args(["-c", "trap '' INT; exec sleep 30"])
            .spawn()
            .unwrap();
        let pid = child.id() as libc::pid_t;
        let (done, finished) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            // The shell needs a moment to set the trap before the signal comes.
            std::thread::sleep(Duration::from_millis(200));
            let _ = finish(Backend::Process(child), Duration::from_millis(300));
            let _ = done.send(());
        });
        assert!(
            finished.recv_timeout(Duration::from_secs(5)).is_ok(),
            "stopping waited for a recorder that never exits"
        );
        // SAFETY: signal 0 only asks whether the process still exists.
        assert_ne!(unsafe { libc::kill(pid, 0) }, 0);
    }

    // We throw a recording away when its recorder is killed at stop, so only a
    // stuck recorder may be killed there.
    #[test]
    fn a_recorder_slow_to_finish_its_file_gets_time_at_stop() {
        assert!(STOP_TIMEOUT >= Duration::from_secs(60));
        assert!(QUIT_TIMEOUT < STOP_TIMEOUT);
    }

    #[test]
    fn a_recorder_killed_at_stop_hands_over_no_file() {
        let path =
            std::env::temp_dir().join(format!("obby-killed-test-{}.mp4", std::process::id()));
        std::fs::write(&path, b"no index yet").unwrap();
        let child = Command::new("sh")
            .args(["-c", "trap '' INT; exec sleep 30"])
            .spawn()
            .unwrap();
        // The shell needs a moment to set the trap before the signal comes.
        std::thread::sleep(Duration::from_millis(200));
        let state = RecorderState::default();
        *state.running.lock().unwrap() = Some(Recording {
            backend: Backend::Process(child),
            path: path.clone(),
        });

        assert!(stop(&state, Duration::from_millis(300)).is_err());
        assert!(!path.exists());
        assert!(state.finished.lock().unwrap().is_none());
        assert!(take(&state).is_err());
    }

    #[test]
    fn quitting_ends_the_recorder_and_removes_its_files() {
        let dir = std::env::temp_dir().join(format!("obby-quit-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let running_path = dir.join("running.mp4");
        let finished_path = dir.join("finished.mp4");
        std::fs::write(&running_path, b"partial").unwrap();
        std::fs::write(&finished_path, b"done").unwrap();
        let child = Command::new("sh")
            .args(["-c", "trap '' INT; exec sleep 30"])
            .spawn()
            .unwrap();
        let pid = child.id() as libc::pid_t;
        std::thread::sleep(Duration::from_millis(200));
        let state = RecorderState::default();
        *state.running.lock().unwrap() = Some(Recording {
            backend: Backend::Process(child),
            path: running_path.clone(),
        });
        *state.finished.lock().unwrap() = Some(finished_path.clone());

        shut_down(&state);

        // SAFETY: signal 0 only asks whether the process still exists.
        assert_ne!(unsafe { libc::kill(pid, 0) }, 0);
        assert!(!running_path.exists());
        assert!(!finished_path.exists());
        assert!(state.running.lock().unwrap().is_none());
        let _ = std::fs::remove_dir(&dir);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn the_recording_file_is_private_and_never_one_that_already_exists() {
        use std::os::unix::fs::PermissionsExt;

        let path =
            std::env::temp_dir().join(format!("obby-private-test-{}.mp4", std::process::id()));
        let _ = std::fs::remove_file(&path);
        create_private_file(&path).unwrap();
        let mode = std::fs::metadata(&path).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
        assert!(create_private_file(&path).is_err());
        std::fs::remove_file(&path).unwrap();
    }

    // Sending QuickTime would mean sending something half the clients reading
    // the channel cannot play, so a recording leaves as MP4.
    #[test]
    fn a_quicktime_recording_is_remuxed_to_mp4() {
        let command = remux_command("/tmp/in.mov", "/tmp/out.mp4");
        if capture_extension() == "mp4" {
            assert!(command.is_none());
            return;
        }
        let (program, args) = command.expect("a mac has avconvert even without ffmpeg");
        let joined = args.join(" ");
        assert!(joined.contains("/tmp/out.mp4"), "{joined}");
        assert!(joined.contains("/tmp/in.mov"), "{joined}");
        // Whichever tool it picks, it must not re-encode.
        let passthrough = joined.contains("-c copy") || joined.contains("PresetPassthrough");
        assert!(passthrough, "{program} {joined}");
    }
}
