//! The host of the tgk spike: it shows the mdb page in the terminal with tgk and Ladybird, and
//! passes the calls of the page to the Node sidecar.
//!
//! Usage: mdb-tgk-host <start options as JSON> | [mdb arguments]
//!
//! The mdb CLI starts this program when `MDB_ENGINE=tgk`, with the start options as JSON.
//!
//! Environment:
//! - `MDB_SPIKE_BUILD`: the folder that `node spike/build.mjs` made.
//! - `MDB_TGK_NODE`: the Node program for the sidecar. The default is `node`.
//! - `MDB_TGK_TRANSPORT`: `shared`, `file`, or `inline`. The default is the choice of tgk.
//! - `MDB_TGK_FPS`: the most frames in each second. The default is 60.
//! - `MDB_SPIKE_TRACE`: a file for the frame trace of tgk.
//! - `MDB_SPIKE_DEBUG`: a folder for the log, and for the control socket that the tests use.

use std::error::Error;
use std::fs::{self, File, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::UnixListener;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Instant;

use tgk::json::Json;
use tgk::ladybird::{LadybirdOptions, LadybirdRenderer, Page};
use tgk::{App, DisplayMode, Event, Options, RendererEvent, Step, SurfaceOptions, Transport};

const DEFAULT_BUILD: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../build");

#[derive(Clone)]
struct Log {
    file: Option<Arc<Mutex<File>>>,
    started: Instant,
}

impl Log {
    fn line(&self, text: &str) {
        if let Some(file) = &self.file {
            let ms = self.started.elapsed().as_millis();
            let _ = writeln!(file.lock().unwrap(), "{ms:>7} ms  {text}");
        }
    }
}

/// Encodes all bytes that are not letters or digits, for a value in the query of a URL.
fn percent(text: &str) -> String {
    let mut out = String::new();
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

/// Gives the terminal the title `mdb · <name>`, as mdb does through pixel. tgk has no call for
/// the title. Thus this writes to the terminal directly, and the bytes can land in the middle of
/// a frame that tgk writes at the same time. A real port needs a call in tgk for this.
fn set_terminal_title(page_title: &str) {
    if page_title.starts_with("file://") {
        return;
    }
    let name: String = page_title.chars().filter(|c| !c.is_control()).take(120).collect();
    if let Ok(mut tty) = OpenOptions::new().write(true).open("/dev/tty") {
        let _ = write!(tty, "\x1b]2;mdb \u{b7} {name}\x1b\\");
    }
}

/// Serves the control socket: `eval <javascript>` and `shot` each give a request number. The
/// main loop writes the answer to `reply-<n>.json` or `shot-<n>.png` in the debug folder.
fn serve_control(dir: &Path, page: Page, log: Log) {
    let path = dir.join("ctl.sock");
    let _ = fs::remove_file(&path);
    let Ok(listener) = UnixListener::bind(&path) else {
        log.line("control socket: cannot bind");
        return;
    };
    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let mut line = String::new();
            let mut reader = BufReader::new(&stream);
            if reader.read_line(&mut line).is_err() {
                continue;
            }
            let line = line.trim_end();
            let request = if line == "shot" {
                page.snapshot().ok()
            } else if let Some(source) = line.strip_prefix("eval ") {
                page.evaluate(source).ok()
            } else {
                None
            };
            let answer = request.map_or("error".to_owned(), |id| id.to_string());
            let _ = writeln!(&stream, "{answer}");
        }
    });
}

fn main() -> Result<(), Box<dyn Error>> {
    let started = Instant::now();
    let build = PathBuf::from(std::env::var("MDB_SPIKE_BUILD").unwrap_or(DEFAULT_BUILD.to_owned()));
    let build = fs::canonicalize(&build)?;
    let debug = std::env::var_os("MDB_SPIKE_DEBUG").map(PathBuf::from);
    if let Some(dir) = &debug {
        fs::create_dir_all(dir)?;
    }
    let open_log = |name: &str| -> Option<File> {
        let dir = debug.as_ref()?;
        OpenOptions::new().create(true).append(true).open(dir.join(name)).ok()
    };
    let log = Log { file: open_log("host.log").map(|file| Arc::new(Mutex::new(file))), started };

    // The sidecar does the work of the Electron main process.
    let node = std::env::var_os("MDB_TGK_NODE").unwrap_or("node".into());
    let mut sidecar = Command::new(node)
        .arg(build.join("sidecar.cjs"))
        .args(std::env::args_os().skip(1))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(open_log("sidecar.log").map_or(Stdio::null(), Stdio::from))
        .spawn()?;
    let mut to_sidecar = sidecar.stdin.take().ok_or("no sidecar stdin")?;
    let mut from_sidecar = BufReader::new(sidecar.stdout.take().ok_or("no sidecar stdout")?);

    // The sidecar asks the terminal for its colors before tgk takes the terminal.
    writeln!(to_sidecar, r#"{{"id":0,"method":"theme"}}"#)?;
    let mut line = String::new();
    from_sidecar.read_line(&mut line)?;
    let theme = Json::parse(line.trim())
        .ok()
        .and_then(|reply| reply.get("result").map(ToString::to_string))
        .unwrap_or("null".to_owned());
    log.line(&format!("theme {theme}"));

    let renderer = LadybirdRenderer::new(
        &LadybirdOptions::new().log(debug.as_ref().map(|dir| dir.join("ladybird.log"))),
    )?;
    let page = renderer.page();
    let url = format!("file://{}/page/index.html?theme={}", build.display(), percent(&theme));
    page.navigate(&url)?;
    log.line("ladybird host started");

    let transport = std::env::var("MDB_TGK_TRANSPORT").or(std::env::var("MDB_SPIKE_TRANSPORT"));
    let transport = match transport.as_deref() {
        Ok("shared" | "shm") => Some(Transport::SharedMemory),
        Ok("file") => Some(Transport::TempFile),
        Ok("inline") => Some(Transport::Inline),
        _ => None,
    };
    let fps = std::env::var("MDB_TGK_FPS").ok().and_then(|fps| fps.parse::<f64>().ok());
    let options = Options::default()
        .transport(transport)
        .max_fps(fps.unwrap_or(60.0))
        .trace(std::env::var_os("MDB_SPIKE_TRACE").map(PathBuf::from));
    let mut app = App::open(options)?;
    let surface = app.add_surface(
        DisplayMode::Fullscreen { chrome_rows: 0 },
        SurfaceOptions::default().interactive(true),
        Some(Box::new(renderer)),
    )?;
    log.line(&format!(
        "app open: transport {:?}, grid {:?}, cell {:?}, dpr {}",
        app.transport(),
        app.grid(),
        app.cell_size(),
        app.device_pixel_ratio()
    ));

    // Answers and events of the sidecar go to the page. `Page` works from any thread.
    {
        let page = page.clone();
        let log = log.clone();
        thread::spawn(move || {
            for line in from_sidecar.lines().map_while(Result::ok) {
                if page.run_script(&format!("window.__mdbHost({line});")).is_err() {
                    log.line("cannot send to the page");
                    break;
                }
            }
            log.line("sidecar closed");
        });
    }
    if let Some(dir) = &debug {
        serve_control(dir, page.clone(), log.clone());
    }

    let result = (|| -> Result<(), Box<dyn Error>> {
        loop {
            let event = match app.next(None)? {
                Step::Exit(exit) => {
                    log.line(&format!("exit {exit:?}"));
                    return Ok(());
                }
                Step::Event(Event::Surface(_, event)) => event,
                Step::Event(Event::Resized(grid)) => {
                    log.line(&format!("resized {grid:?} surface {:?}", app.surface_size(surface)));
                    continue;
                }
                Step::Event(Event::Key(key)) => {
                    log.line(&format!("key for the app {key:?}"));
                    continue;
                }
                _ => continue,
            };
            match event {
                RendererEvent::Message(message) => {
                    match message.get("method").and_then(Json::as_str) {
                        Some("quit") => {
                            log.line("page quit");
                            return Ok(());
                        }
                        Some("copy") => log.line("copy without the clipboard of the page"),
                        Some(method) => {
                            if method == "ready" {
                                log.line("page ready");
                            }
                            writeln!(to_sidecar, "{message}")?;
                        }
                        None => log.line(&format!("unknown message {message}")),
                    }
                }
                RendererEvent::Ready => log.line("ladybird ready (page loaded)"),
                RendererEvent::Title(title) => {
                    log.line(&format!("title {title}"));
                    set_terminal_title(&title);
                }
                RendererEvent::Console(entry) => {
                    log.line(&format!("console {}: {}", entry.level, entry.text));
                }
                RendererEvent::Reply { request, result } => {
                    if let Some(dir) = &debug {
                        let text = match result {
                            Ok(value) => format!(r#"{{"value":{value}}}"#),
                            Err(error) => format!(r#"{{"error":{}}}"#, Json::from(error)),
                        };
                        fs::write(dir.join(format!("reply-{request}.json")), text)?;
                    }
                }
                RendererEvent::Snapshot { request, picture } => {
                    if let (Some(dir), Some(picture)) = (&debug, picture) {
                        let png = tgk::png::encode(picture.view());
                        fs::write(dir.join(format!("shot-{request}.png")), png)?;
                    }
                }
                RendererEvent::Error(error) => log.line(&format!("renderer error {error}")),
                RendererEvent::Closed => {
                    log.line("renderer closed");
                    return Ok(());
                }
                other => log.line(&format!("event {other:?}").chars().take(200).collect::<String>()),
            }
        }
    })();
    let closed = app.close();
    drop(to_sidecar);
    let _ = sidecar.wait();
    result?;
    closed?;
    Ok(())
}
