//! Built-in AI engine on desktop: llama.cpp's `llama-server` (MIT) runs as a child process on 127.0.0.1.
//! Setup downloads a pinned Windows Vulkan build and a GGUF model (Apache-2.0) into `<app data>/ai/`,
//! and checks the sha256 of both. The server gets a random port and API key and dies with the app.
//! It runs on the graphics card when there is one; when that fails, the rest of the session runs on the CPU.
use crate::fetch::{agent, check, download, find_file, hex, SetupProgress, CANCELLED};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{ipc::Channel, AppHandle, Manager, State};

/// llama.cpp release b13368 (2026-12-16), Vulkan x64 build for Windows; it also holds the CPU backends.
const LLAMA_URL: &str = "https://github.com/ggml-org/llama.cpp/releases/download/b13368/llama-b13368-bin-win-vulkan-x64.zip";
const LLAMA_SHA256: &str = "77549767d85ad0fa04d8c5823394baad7b24ee032e2f444b065c65d51e125a07";
const LLAMA_ZIP_BYTES: u64 = 30_696_248;
/// One folder per pinned build, so an update leaves the old engine alone until the new one has started.
const BIN_DIR: &str = "bin-b13368";
/// The CPU build b11849 of earlier Nito versions.
const OLD_BIN_DIR: &str = "bin";
const SERVER_EXE: &str = "llama-server.exe";
/// Room for the unpacked binary and the log next to the downloads.
const DISK_MARGIN: u64 = 300 << 20;
const CONTEXT: &str = "8192";

pub struct ModelSpec {
    pub id: &'static str,
    file: &'static str,
    url: &'static str,
    bytes: u64,
    sha256: &'static str,
    /// Extra llama-server flags for this model.
    args: &'static [&'static str],
    /// More flags on the graphics card.
    gpu_args: &'static [&'static str],
    /// File name of the model this one replaced; it keeps working until the update is downloaded.
    old_file: Option<&'static str>,
}

/// Both Apache-2.0 (checked on the Hugging Face model cards). URLs are pinned to a repo commit.
/// Qwen2.5-7B was tried for "quality" and dropped: it slipped into Chinese on this PC.
/// Both are hybrid models: the flags make them answer directly, no <think> block.
pub const MODELS: [ModelSpec; 2] = [
    ModelSpec {
        id: "fast",
        file: "Qwen3.5-4B-Q4_K_M.gguf",
        url: "https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/e87f176479d0855a907a41277aca2f8ee7a09523/Qwen3.5-4B-Q4_K_M.gguf",
        bytes: 2_740_937_888,
        sha256: "00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4",
        args: &["--reasoning", "off"],
        gpu_args: &[],
        old_file: Some("Qwen3-4B-Instruct-2507-Q4_K_M.gguf"),
    },
    ModelSpec {
        id: "quality",
        file: "Qwen3-8B-Q4_K_M.gguf",
        url: "https://huggingface.co/Qwen/Qwen3-8B-GGUF/resolve/7c41481f57cb95916b40956ab2f0b139b296d974/Qwen3-8B-Q4_K_M.gguf",
        bytes: 5_027_783_488,
        sha256: "d98cdcbd03e17ce47681435b5150e34c1417f50b5c0019dd560e4882c5745785",
        args: &["--reasoning-budget", "0"],
        // A smaller cache leaves room for more layers in 6 GB: 8.6 -> 11.3 tokens/s on an RTX 3060 Laptop.
        gpu_args: &["-ctk", "q8_0", "-ctv", "q8_0"],
        old_file: None,
    },
];

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ModelInfo {
    id: &'static str,
    size_bytes: u64,
    installed: bool,
    /// Only the older model file is there.
    outdated: bool,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AiStatus {
    /// False where no engine build exists (desktop other than Windows x64).
    supported: bool,
    has_binary: bool,
    /// Only the engine of an earlier Nito version is there (CPU only).
    engine_outdated: bool,
    models: Vec<ModelInfo>,
    /// Model id of the running server.
    running: Option<String>,
    /// 0 when unknown.
    ram_bytes: u64,
    free_bytes: u64,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Endpoint {
    url: String,
    key: String,
    /// The graphics card was wanted but failed in this session; the CPU answers.
    gpu_failed: bool,
}

struct Server {
    child: Child,
    model: String,
    gpu: bool,
    endpoint: Endpoint,
    #[cfg(windows)]
    _job: Option<win::Job>,
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Default)]
pub struct AiState {
    server: Mutex<Option<Server>>,
    cancel: AtomicBool,
    /// The graphics card failed once; stay on the CPU until Nito restarts.
    gpu_failed: AtomicBool,
}

impl AiState {
    /// Kills the server (app exit).
    pub fn shutdown(&self) {
        if let Ok(mut s) = self.server.lock() {
            s.take();
        }
    }

    /// Clears a server that died by itself; after a crash on the graphics card the CPU takes over.
    fn reap(&self, slot: &mut Option<Server>) {
        if slot.as_mut().is_some_and(|s| !matches!(s.child.try_wait(), Ok(None))) && slot.take().is_some_and(|s| s.gpu) {
            self.gpu_failed.store(true, Ordering::Relaxed);
        }
    }
}

pub fn spec(model: &str) -> Result<&'static ModelSpec, String> {
    MODELS.iter().find(|m| m.id == model).ok_or_else(|| format!("Bilinmeyen model: {model}"))
}

fn ai_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("ai"))
}

fn model_path(dir: &Path, m: &ModelSpec) -> PathBuf {
    dir.join("models").join(m.file)
}

fn old_model_path(dir: &Path, m: &ModelSpec) -> Option<PathBuf> {
    m.old_file.map(|f| dir.join("models").join(f))
}

/// The model file to run: the current one, else the one it replaced.
fn installed_model(dir: &Path, m: &ModelSpec) -> Option<PathBuf> {
    Some(model_path(dir, m)).into_iter().chain(old_model_path(dir, m)).find(|p| p.is_file())
}

fn server_exe(dir: &Path) -> Option<PathBuf> {
    find_file(&dir.join(BIN_DIR), SERVER_EXE, 3)
}

/// Ways to start the engine, best first: graphics card, CPU, then the engine from before an update.
fn attempts(dir: &Path, gpu: bool) -> Vec<(PathBuf, bool)> {
    let new = server_exe(dir);
    let old = find_file(&dir.join(OLD_BIN_DIR), SERVER_EXE, 3);
    let on_gpu = new.clone().filter(|_| gpu).map(|e| (e, true));
    on_gpu.into_iter().chain(new.into_iter().chain(old).map(|e| (e, false))).collect()
}

/// `exe` runs with `m`: deletes the older engine and model file it replaced.
fn remove_replaced(dir: &Path, m: &ModelSpec, exe: &Path) {
    if exe.starts_with(dir.join(BIN_DIR)) {
        let _ = fs::remove_dir_all(dir.join(OLD_BIN_DIR));
    }
    if let Some(old) = old_model_path(dir, m).filter(|_| model_path(dir, m).is_file()) {
        let _ = fs::remove_file(old);
    }
}

pub fn status(dir: &Path, running: Option<String>) -> AiStatus {
    let _ = fs::create_dir_all(dir);
    AiStatus {
        supported: cfg!(all(windows, target_arch = "x86_64")),
        has_binary: !attempts(dir, false).is_empty(),
        engine_outdated: server_exe(dir).is_none() && !attempts(dir, false).is_empty(),
        models: MODELS
            .iter()
            .map(|m| {
                let installed = installed_model(dir, m).is_some();
                ModelInfo { id: m.id, size_bytes: m.bytes, installed, outdated: installed && !model_path(dir, m).is_file() }
            })
            .collect(),
        running,
        ram_bytes: sys::ram_bytes(),
        free_bytes: sys::free_bytes(dir),
    }
}

/// Bytes still to download for `model`, with a margin; 0 when everything is there.
pub fn needed_bytes(dir: &Path, m: &ModelSpec) -> u64 {
    let bin = if server_exe(dir).is_none() { LLAMA_ZIP_BYTES * 4 } else { 0 };
    let model = if model_path(dir, m).is_file() { 0 } else { m.bytes };
    if bin + model == 0 { 0 } else { bin + model + DISK_MARGIN }
}

const GB: f64 = (1u64 << 30) as f64;

/// Installs or updates the engine and `model` in `dir`; files that are already current are kept.
pub fn setup(dir: &Path, model: &str, progress: &mut dyn FnMut(SetupProgress), cancel: &AtomicBool) -> Result<(), String> {
    let m = spec(model)?;
    if !cfg!(all(windows, target_arch = "x86_64")) {
        return Err("Dahili yapay zekâ şimdilik yalnız Windows (x64) üzerinde çalışıyor.".into());
    }
    fs::create_dir_all(dir).map_err(|e| format!("Klasör oluşturulamadı: {e}"))?;
    let need = needed_bytes(dir, m);
    let free = sys::free_bytes(dir);
    if need > 0 && free > 0 && free < need {
        return Err(format!(
            "Yeterli disk alanı yok: {:.1} GB gerekiyor, {:.1} GB boş. Yer açıp yeniden dene.",
            need as f64 / GB,
            free as f64 / GB
        ));
    }
    let agent = agent()?;
    if server_exe(dir).is_none() {
        let zip_path = dir.join("llama-x64.zip");
        let sha = download(&agent, LLAMA_URL, &zip_path, "binary", progress, Some(cancel))?;
        check(&sha, LLAMA_SHA256, &zip_path)?;
        let tmp = dir.join("bin.new");
        let _ = fs::remove_dir_all(&tmp);
        let file = fs::File::open(&zip_path).map_err(|e| e.to_string())?;
        let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
        archive.extract(&tmp).map_err(|e| format!("Arşiv açılamadı: {e}"))?;
        drop(archive);
        let _ = fs::remove_file(&zip_path);
        let bin = dir.join(BIN_DIR);
        let _ = fs::remove_dir_all(&bin);
        fs::rename(&tmp, &bin).map_err(|e| e.to_string())?;
        server_exe(dir).ok_or("llama-server.exe arşivde bulunamadı")?;
    }
    if cancel.load(Ordering::Relaxed) {
        return Err(CANCELLED.into());
    }
    let path = model_path(dir, m);
    if !path.is_file() {
        let sha = download(&agent, m.url, &path, "model", progress, Some(cancel))?;
        check(&sha, m.sha256, &path)?;
    }
    Ok(())
}

fn free_port() -> Result<u16, String> {
    let l = std::net::TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    Ok(l.local_addr().map_err(|e| e.to_string())?.port())
}

fn random_key(port: u16) -> String {
    let mut h = Sha256::new();
    h.update(format!("{:?}{}{}", Instant::now(), std::process::id(), port));
    h.update(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos().to_le_bytes());
    hex(&h.finalize())[..32].to_string()
}

/// Last `n` bytes of the server log, for error messages.
fn log_tail(log: &Path, n: u64) -> String {
    let Ok(mut f) = fs::File::open(log) else { return String::new() };
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    let _ = f.seek(SeekFrom::Start(len.saturating_sub(n)));
    let mut s = String::new();
    let _ = f.read_to_string(&mut s);
    s.lines().filter(|l| !l.trim().is_empty()).last().unwrap_or("").to_string()
}

/// llama-server flags after the address and key.
fn server_args(m: &ModelSpec, gpu: bool) -> Vec<&'static str> {
    // --cache-ram 0: the default keeps up to 8 GB of old prompts in RAM; follow-up questions do not need it.
    let mut a = vec!["-c", CONTEXT, "-np", "1", "--no-webui", "--cache-ram", "0"];
    a.extend(m.args);
    a.extend(if gpu { m.gpu_args } else { &["--device", "none"] });
    a
}

/// Starts the server for `model` the best way that works.
fn start(dir: &Path, model: &str, gpu: bool) -> Result<Server, String> {
    let m = spec(model)?;
    let path = installed_model(dir, m).ok_or("Bu model indirilmemiş.")?;
    let mut err = "Yapay zekâ motoru kurulu değil.".to_string();
    for (exe, gpu) in attempts(dir, gpu) {
        match spawn(dir, &exe, m, &path, gpu).and_then(|s| if gpu { answers_sensibly(&s).map(|_| s) } else { Ok(s) }) {
            Ok(s) => {
                remove_replaced(dir, m, &exe);
                return Ok(s);
            }
            Err(e) => err = e,
        }
    }
    Err(err)
}

/// Broken graphics drivers can answer with garbage. This also compiles the shaders before the first real question.
fn answers_sensibly(s: &Server) -> Result<(), String> {
    let answer = chat(s, "Türkiye'nin başkenti neresidir? Yalnız şehrin adını yaz.", 16)?;
    if answer.contains("Ankara") { Ok(()) } else { Err(format!("Ekran kartı bozuk yanıt verdi: {answer}")) }
}

fn chat(s: &Server, question: &str, max_tokens: u32) -> Result<String, String> {
    let body: serde_json::Value = ureq::post(&format!("{}/v1/chat/completions", s.endpoint.url))
        .timeout(Duration::from_secs(180))
        .set("Authorization", &format!("Bearer {}", s.endpoint.key))
        .send_json(serde_json::json!({
            "messages": [{ "role": "user", "content": question }],
            "temperature": 0,
            "max_tokens": max_tokens
        }))
        .map_err(|e| e.to_string())?
        .into_json()
        .map_err(|e| e.to_string())?;
    Ok(body["choices"][0]["message"]["content"].as_str().unwrap_or_default().to_string())
}

/// Starts llama-server and waits until it answers /health.
fn spawn(dir: &Path, exe: &Path, m: &ModelSpec, path: &Path, gpu: bool) -> Result<Server, String> {
    let port = free_port()?;
    let key = random_key(port);
    // Two names, so a failed graphics card start can still be read after the CPU took over.
    let log_path = dir.join(if gpu { "server-gpu.log" } else { "server.log" });
    let log = fs::File::create(&log_path).map_err(|e| e.to_string())?;
    let mut cmd = Command::new(exe);
    cmd.arg("-m").arg(path)
        .args(["--host", "127.0.0.1", "--port", &port.to_string(), "--api-key", &key])
        .args(server_args(m, gpu))
        .stdin(Stdio::null())
        .stdout(log.try_clone().map_err(|e| e.to_string())?)
        .stderr(log);
    if let Some(d) = exe.parent() {
        cmd.current_dir(d);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let child = cmd.spawn().map_err(|e| format!("Yapay zekâ motoru başlatılamadı: {e}"))?;
    let mut server = Server {
        #[cfg(windows)]
        _job: win::Job::kill_on_close(&child),
        child,
        model: m.id.to_string(),
        gpu,
        endpoint: Endpoint { url: format!("http://127.0.0.1:{port}"), key, gpu_failed: false },
    };
    let health = format!("{}/health", server.endpoint.url);
    let probe = ureq::AgentBuilder::new().timeout(Duration::from_secs(2)).build();
    let deadline = Instant::now() + Duration::from_secs(240);
    loop {
        if let Ok(Some(code)) = server.child.try_wait() {
            let tail = log_tail(&log_path, 4096);
            return Err(format!("Yapay zekâ motoru başlatılamadı ({code}). {tail}"));
        }
        if probe.get(&health).call().is_ok() {
            return Ok(server);
        }
        if Instant::now() > deadline {
            return Err("Yapay zekâ motoru 4 dakikada açılmadı. Bilgisayarı yeniden başlatıp dene.".into());
        }
        std::thread::sleep(Duration::from_millis(300));
    }
}

fn running_model(state: &AiState) -> Option<String> {
    let mut guard = state.server.try_lock().ok()?;
    state.reap(&mut guard);
    guard.as_ref().map(|s| s.model.clone())
}

#[tauri::command]
pub fn ai_status(app: AppHandle, state: State<'_, AiState>) -> Result<AiStatus, String> {
    Ok(status(&ai_dir(&app)?, running_model(&state)))
}

#[tauri::command]
pub async fn ai_setup(app: AppHandle, model: String, on_progress: Channel<SetupProgress>) -> Result<AiStatus, String> {
    let dir = ai_dir(&app)?;
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = handle.state::<AiState>();
        state.cancel.store(false, Ordering::Relaxed);
        setup(&dir, &model, &mut |p| {
            let _ = on_progress.send(p);
        }, &state.cancel)?;
        // The next ai_start must run what was just downloaded, not a server from before the update.
        state.shutdown();
        Ok(status(&dir, running_model(&state)))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn ai_cancel_setup(state: State<'_, AiState>) {
    state.cancel.store(true, Ordering::Relaxed);
}

/// Starts (or reuses) the server for `model`; returns its URL and API key. `gpu` allows the graphics card.
#[tauri::command]
pub async fn ai_start(app: AppHandle, model: String, gpu: bool) -> Result<Endpoint, String> {
    let dir = ai_dir(&app)?;
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = handle.state::<AiState>();
        let mut guard = state.server.lock().map_err(|_| "AI lock poisoned")?;
        state.reap(&mut guard);
        let failed = || state.gpu_failed.load(Ordering::Relaxed);
        let want = gpu && server_exe(&dir).is_some();
        if let Some(s) = guard.as_ref() {
            if s.model == model && s.gpu == (want && !failed()) {
                return Ok(s.endpoint.clone());
            }
        }
        guard.take();
        let mut server = start(&dir, &model, want && !failed())?;
        if want && !server.gpu {
            state.gpu_failed.store(true, Ordering::Relaxed);
        }
        server.endpoint.gpu_failed = want && failed();
        let ep = server.endpoint.clone();
        *guard = Some(server);
        Ok(ep)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn ai_stop(state: State<'_, AiState>) {
    state.shutdown();
}

/// Deletes a downloaded model (stops the server first when it uses it).
#[tauri::command]
pub fn ai_delete(app: AppHandle, state: State<'_, AiState>, model: String) -> Result<AiStatus, String> {
    let dir = ai_dir(&app)?;
    let m = spec(&model)?;
    if running_model(&state).as_deref() == Some(m.id) {
        state.shutdown();
    }
    for file in Some(model_path(&dir, m)).into_iter().chain(old_model_path(&dir, m)) {
        match fs::remove_file(file) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(format!("Model silinemedi: {e}")),
        }
    }
    Ok(status(&dir, running_model(&state)))
}

/// RAM and free disk space without extra crates.
mod sys {
    use std::path::Path;

    #[cfg(windows)]
    pub fn ram_bytes() -> u64 {
        super::win::ram_bytes()
    }
    #[cfg(windows)]
    pub fn free_bytes(dir: &Path) -> u64 {
        super::win::free_bytes(dir)
    }
    #[cfg(not(windows))]
    pub fn ram_bytes() -> u64 {
        0
    }
    #[cfg(not(windows))]
    pub fn free_bytes(_dir: &Path) -> u64 {
        0
    }
}

#[cfg(windows)]
mod win {
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::io::AsRawHandle;
    use std::path::Path;

    #[repr(C)]
    #[derive(Default)]
    struct MemoryStatusEx {
        length: u32,
        load: u32,
        total_phys: u64,
        avail_phys: u64,
        total_page: u64,
        avail_page: u64,
        total_virtual: u64,
        avail_virtual: u64,
        avail_extended: u64,
    }

    #[repr(C)]
    #[derive(Default)]
    struct BasicLimit {
        per_process_user_time: i64,
        per_job_user_time: i64,
        limit_flags: u32,
        min_working_set: usize,
        max_working_set: usize,
        active_process_limit: u32,
        affinity: usize,
        priority_class: u32,
        scheduling_class: u32,
    }

    #[repr(C)]
    #[derive(Default)]
    struct ExtendedLimit {
        basic: BasicLimit,
        io: [u64; 6],
        process_memory_limit: usize,
        job_memory_limit: usize,
        peak_process_memory: usize,
        peak_job_memory: usize,
    }

    const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION: i32 = 9;
    const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: u32 = 0x2000;

    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalMemoryStatusEx(buf: *mut MemoryStatusEx) -> i32;
        fn GetDiskFreeSpaceExW(dir: *const u16, avail: *mut u64, total: *mut u64, free: *mut u64) -> i32;
        fn CreateJobObjectW(attrs: *const c_void, name: *const u16) -> *mut c_void;
        fn SetInformationJobObject(job: *mut c_void, class: i32, info: *const c_void, len: u32) -> i32;
        fn AssignProcessToJobObject(job: *mut c_void, process: *mut c_void) -> i32;
        fn CloseHandle(h: *mut c_void) -> i32;
    }

    pub fn ram_bytes() -> u64 {
        let mut m = MemoryStatusEx { length: std::mem::size_of::<MemoryStatusEx>() as u32, ..Default::default() };
        if unsafe { GlobalMemoryStatusEx(&mut m) } != 0 { m.total_phys } else { 0 }
    }

    pub fn free_bytes(dir: &Path) -> u64 {
        let wide: Vec<u16> = dir.as_os_str().encode_wide().chain([0]).collect();
        let mut avail = 0u64;
        let ok = unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut avail, std::ptr::null_mut(), std::ptr::null_mut()) };
        if ok != 0 { avail } else { 0 }
    }

    /// A job that kills the server when its handle closes, so it dies with Nito even after a crash.
    pub struct Job(*mut c_void);
    // The handle is only used to close the job.
    unsafe impl Send for Job {}

    impl Job {
        pub fn kill_on_close(child: &std::process::Child) -> Option<Job> {
            unsafe {
                let h = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if h.is_null() {
                    return None;
                }
                let job = Job(h);
                let mut info = ExtendedLimit::default();
                info.basic.limit_flags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                let len = std::mem::size_of::<ExtendedLimit>() as u32;
                if SetInformationJobObject(h, JOB_OBJECT_EXTENDED_LIMIT_INFORMATION, &info as *const _ as *const c_void, len) == 0 {
                    return None;
                }
                if AssignProcessToJobObject(h, child.as_raw_handle() as *mut c_void) == 0 {
                    return None;
                }
                Some(job)
            }
        }
    }

    impl Drop for Job {
        fn drop(&mut self) {
            unsafe { CloseHandle(self.0) };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_models_only() {
        assert!(spec("fast").is_ok() && spec("quality").is_ok());
        assert!(spec("../evil").is_err());
        assert!(MODELS.iter().all(|m| m.url.ends_with(m.file) && m.sha256.len() == 64));
    }

    #[test]
    fn empty_dir_needs_everything() {
        let d = std::env::temp_dir().join("nito-ai-empty-test");
        let s = status(&d, None);
        assert!(!s.has_binary && s.models.iter().all(|m| !m.installed) && s.running.is_none());
        let m = spec("fast").unwrap();
        assert!(needed_bytes(&d, m) > m.bytes);
        #[cfg(windows)]
        assert!(s.ram_bytes > 1 << 30 && s.free_bytes > 0);
    }

    #[test]
    fn ports_and_keys() {
        let p = free_port().unwrap();
        assert!(p > 0);
        let (a, b) = (random_key(p), random_key(p));
        assert_eq!(a.len(), 32);
        assert_ne!(a, b);
    }

    #[test]
    fn bad_checksum_removes_file() {
        let f = std::env::temp_dir().join("nito-ai-bad.part2");
        fs::write(&f, b"x").unwrap();
        assert!(check("aa", "bb", &f).is_err());
        assert!(!f.exists());
    }

    /// A fresh app folder holding empty files at `files`.
    fn fake_install(name: &str, files: &[&str]) -> PathBuf {
        let d = std::env::temp_dir().join(name);
        let _ = fs::remove_dir_all(&d);
        for f in files {
            let p = d.join(f);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, b"x").unwrap();
        }
        d
    }

    #[test]
    fn cpu_only_runs_turn_the_graphics_card_off() {
        let m = spec("quality").unwrap();
        assert!(server_args(m, true).ends_with(m.gpu_args) && !server_args(m, true).contains(&"--device"));
        assert!(server_args(m, false).ends_with(&["--device", "none"]) && !server_args(m, false).contains(&"-ctk"));
        assert!(m.args.iter().all(|a| server_args(m, true).contains(a)));
    }

    #[test]
    fn tries_graphics_card_then_cpu_then_old_engine() {
        let d = fake_install("nito-ai-attempts-test", &["bin/llama-server.exe", "bin-b13368/llama-server.exe"]);
        let (old, new) = (d.join("bin").join(SERVER_EXE), d.join(BIN_DIR).join(SERVER_EXE));
        assert_eq!(attempts(&d, true), [(new.clone(), true), (new.clone(), false), (old.clone(), false)]);
        assert_eq!(attempts(&d, false), [(new, false), (old, false)]);
    }

    #[test]
    fn old_install_keeps_working_until_the_update_has_run() {
        let m = &MODELS[0];
        let old_model = format!("models/{}", m.old_file.unwrap());
        let d = fake_install("nito-ai-upgrade-test", &["bin/llama-server.exe", &old_model]);
        let s = status(&d, None);
        assert!(s.has_binary && s.engine_outdated && s.models[0].installed && s.models[0].outdated);
        assert_eq!(attempts(&d, true), [(d.join("bin").join(SERVER_EXE), false)]);
        assert_eq!(installed_model(&d, m), Some(d.join(&old_model)));
        assert!(needed_bytes(&d, m) > m.bytes);

        // The old engine running does not delete anything.
        remove_replaced(&d, m, &d.join("bin").join(SERVER_EXE));
        assert!(d.join("bin").is_dir() && d.join(&old_model).is_file());

        let d = fake_install("nito-ai-upgrade-test", &["bin/llama-server.exe", "bin-b13368/llama-server.exe", &old_model, &format!("models/{}", m.file), "models/other.gguf"]);
        remove_replaced(&d, m, &server_exe(&d).unwrap());
        assert!(!d.join("bin").exists() && !d.join(&old_model).exists());
        assert!(model_path(&d, m).is_file() && d.join("models/other.gguf").is_file());
        let s = status(&d, None);
        assert!(s.has_binary && !s.engine_outdated && s.models[0].installed && !s.models[0].outdated);
        assert_eq!(needed_bytes(&d, m), 0);
    }

    #[test]
    #[cfg(windows)]
    fn a_crash_on_the_graphics_card_moves_the_session_to_the_cpu() {
        for gpu in [false, true] {
            let mut child = Command::new("cmd").args(["/C", "exit 1"]).spawn().unwrap();
            child.wait().unwrap();
            let state = AiState::default();
            let endpoint = Endpoint { url: String::new(), key: String::new(), gpu_failed: false };
            let mut slot = Some(Server { child, model: "fast".into(), gpu, endpoint, _job: None });
            state.reap(&mut slot);
            assert!(slot.is_none());
            assert_eq!(state.gpu_failed.load(Ordering::Relaxed), gpu);
        }
    }

    /// Real download + start + one Turkish chat.
    /// `NITO_AI_DIR=<dir> NITO_AI_MODEL=fast NITO_AI_GPU=1 cargo test --lib ai::tests::real -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_setup_start_chat() {
        let dir = PathBuf::from(std::env::var("NITO_AI_DIR").expect("NITO_AI_DIR"));
        let model = std::env::var("NITO_AI_MODEL").unwrap_or("fast".into());
        let cancel = AtomicBool::new(false);
        let mut last = 0u64;
        setup(&dir, &model, &mut |p| {
            if p.received >= last + (200 << 20) || p.received == p.total {
                last = p.received;
                eprintln!("{} {}/{} MB", p.stage, p.received >> 20, p.total >> 20);
            }
        }, &cancel)
        .unwrap();
        let t0 = Instant::now();
        let server = start(&dir, &model, std::env::var("NITO_AI_GPU").as_deref() != Ok("0")).unwrap();
        eprintln!("server up in {:.1} s at {}, graphics card: {}", t0.elapsed().as_secs_f32(), server.endpoint.url, server.gpu);
        let t1 = Instant::now();
        let answer = chat(&server, "TCP ile UDP arasındaki farkı iki cümleyle Türkçe açıkla.", 300).unwrap();
        eprintln!("answer in {:.1} s: {answer}", t1.elapsed().as_secs_f32());
        // Without the key the server refuses.
        assert!(ureq::post(&format!("{}/v1/chat/completions", server.endpoint.url)).send_json(serde_json::json!({})).is_err());
    }
}
