use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;
use url::Url;
use uuid::Uuid;

type Message<T> = Result<T, String>;

pub struct Workspace {
    root: PathBuf,
    active: Arc<AtomicBool>,
}

impl Workspace {
    pub fn new(root: PathBuf) -> io::Result<Self> {
        fs::create_dir_all(&root)?;
        for (directory, mut record) in records(&root)? {
            if record.status == Status::Building {
                record.stage = current_stage(&directory);
                record.status = Status::Interrupted;
                record.error = Some("Dexto closed before this build finished. Start a new build to try again.".into());
                save(&directory, &record)?;
            }
        }
        Ok(Self { root, active: Arc::new(AtomicBool::new(false)) })
    }

    pub fn is_building(&self) -> bool {
        self.active.load(Ordering::Acquire)
    }
}

struct BuildSlot(Arc<AtomicBool>);

impl Drop for BuildSlot {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    url: String,
    name: String,
    description: String,
    icon: String,
    width: u32,
    height: u32,
    resizable: bool,
    dark_mode: bool,
    internal_navigation: bool,
    new_window: bool,
    enable_find: bool,
    always_on_top: bool,
}

#[derive(Clone, Copy, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Status {
    Building,
    Succeeded,
    Failed,
    Interrupted,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
enum Stage {
    Preparing,
    Compiling,
    Packaging,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Build {
    id: String,
    url: String,
    name: String,
    description: String,
    icon: String,
    created_at: u64,
    status: Status,
    stage: Stage,
    installer: Option<String>,
    output_path: Option<PathBuf>,
    error: Option<String>,
    removed: bool,
}

fn error(cause: impl std::fmt::Display) -> String {
    cause.to_string()
}

fn save(directory: &Path, record: &Build) -> io::Result<()> {
    let mut temporary = tempfile::NamedTempFile::new_in(directory)?;
    serde_json::to_writer(temporary.as_file_mut(), record)?;
    temporary.as_file().sync_all()?;
    temporary.persist(directory.join("build.json")).map_err(|cause| cause.error)?;
    Ok(())
}

fn read(directory: &Path) -> io::Result<Build> {
    Ok(serde_json::from_reader(File::open(directory.join("build.json"))?)?)
}

fn records(root: &Path) -> io::Result<Vec<(PathBuf, Build)>> {
    let mut builds = Vec::new();
    for entry in fs::read_dir(root)? {
        let entry = entry?;
        if !entry.file_type()?.is_dir() || Uuid::parse_str(&entry.file_name().to_string_lossy()).is_err() {
            continue;
        }
        let directory = entry.path();
        match read(&directory) {
            Ok(record) => builds.push((directory, record)),
            Err(cause) if cause.kind() == io::ErrorKind::NotFound => {}
            Err(cause) => return Err(cause),
        }
    }
    Ok(builds)
}

fn build_directory(root: &Path, id: &str) -> Message<PathBuf> {
    let id = Uuid::parse_str(id).map_err(|_| "Invalid build identifier.".to_string())?;
    Ok(root.join(id.to_string()))
}

fn valid_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or_default().trim_end().to_ascii_uppercase();
    let numbered_device = ["COM", "LPT"].iter().any(|prefix| {
        stem.strip_prefix(*prefix)
            .is_some_and(|suffix| suffix.len() == 1 && ("1"..="9").contains(&suffix))
    });
    let letter_or_digit = |character: char| {
        character.is_ascii_alphanumeric() || ('\u{4e00}'..='\u{9fff}').contains(&character)
    };
    name.chars().count() <= 48
        && name.chars().next().is_some_and(letter_or_digit)
        && !name.ends_with('.')
        && name.chars().all(|character| letter_or_digit(character) || matches!(character, ' ' | '.' | '-'))
        && !numbered_device
        && !matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
}

fn validate(draft: &mut Draft) -> Message<()> {
    let url = Url::parse(draft.url.trim()).map_err(|_| "Enter a complete website URL.".to_string())?;
    if !matches!(url.scheme(), "http" | "https") || url.host().is_none() || !url.username().is_empty() || url.password().is_some() || url.as_str().len() > 2048 {
        return Err("Enter an HTTP or HTTPS website URL without credentials (up to 2048 characters).".into());
    }
    draft.url = url.into();
    draft.name = draft.name.trim().into();
    draft.description = draft.description.trim().into();
    if !valid_name(&draft.name) {
        return Err("Use letters A–Z, Chinese characters, numbers, spaces, dots or hyphens for the app name (up to 48 characters).".into());
    }
    if draft.description.chars().count() > 300 {
        return Err("The description can contain up to 300 characters.".into());
    }
    if !(320..=3840).contains(&draft.width) || !(240..=2160).contains(&draft.height) {
        return Err("Enter a width from 320 to 3840 and a height from 240 to 2160.".into());
    }
    if !draft.icon.is_empty() {
        let (prefix, data) = draft.icon.split_once(',').ok_or("Choose a valid PNG or ICO image.")?;
        if data.len() > 1_398_104 {
            return Err("Choose an icon up to 1 MB.".into());
        }
        let bytes = STANDARD.decode(data).map_err(|_| "Choose a valid PNG or ICO image.")?;
        let valid = match prefix {
            "data:image/png;base64" => bytes.starts_with(&[137, 80, 78, 71, 13, 10, 26, 10]),
            "data:image/x-icon;base64" => bytes.starts_with(&[0, 0, 1, 0]),
            _ => false,
        };
        if !valid || bytes.len() > 1024 * 1024 {
            return Err("Choose a valid PNG or ICO image up to 1 MB.".into());
        }
    }
    Ok(())
}

fn current_stage(path: &Path) -> Stage {
    if path.join("packaging").exists() {
        Stage::Packaging
    } else if path.join("compiling").exists() {
        Stage::Compiling
    } else {
        Stage::Preparing
    }
}

#[tauri::command]
pub fn list_builds(state: State<'_, Workspace>) -> Message<Vec<Build>> {
    let mut builds = records(&state.root).map_err(error)?;
    for (directory, record) in &mut builds {
        if record.status == Status::Building {
            record.stage = current_stage(directory);
        }
    }
    builds.sort_by(|(_, left), (_, right)| right.created_at.cmp(&left.created_at));
    Ok(builds.into_iter().map(|(_, record)| record).collect())
}

#[tauri::command]
pub fn start_build(app: AppHandle, state: State<'_, Workspace>, mut draft: Draft) -> Message<Build> {
    validate(&mut draft)?;
    if state.active.swap(true, Ordering::AcqRel) {
        return Err("A build is already running.".into());
    }
    let slot = BuildSlot(state.active.clone());
    let id = Uuid::new_v4().to_string();
    let directory = state.root.join(&id);
    let record = Build {
        id,
        url: draft.url.clone(),
        name: draft.name.clone(),
        description: draft.description.clone(),
        icon: draft.icon.clone(),
        created_at: SystemTime::now().duration_since(UNIX_EPOCH).map_err(error)?.as_millis() as u64,
        status: Status::Building,
        stage: Stage::Preparing,
        installer: None,
        output_path: None,
        error: None,
        removed: false,
    };
    let resource_dir = app.path().resource_dir().map_err(error)?;
    fs::create_dir(&directory).map_err(error)?;
    save(&directory, &record).map_err(error)?;
    let mut finished = record.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let result = package(&resource_dir, &directory, draft);
        finished.stage = current_stage(&directory);
        match result {
            Ok(installer) => {
                finished.status = Status::Succeeded;
                finished.stage = Stage::Packaging;
                finished.installer = Some(installer);
                finished.output_path = Some(directory.join("output"));
            }
            Err(cause) => {
                finished.status = Status::Failed;
                finished.error = Some(cause);
            }
        }
        if let Err(cause) = save(&directory, &finished) {
            let message = format!("Could not save the build result: {cause}");
            if let Ok(mut log) = fs::OpenOptions::new().create(true).append(true).open(directory.join("build.log")) {
                let _ = writeln!(log, "{message}");
            }
            let _ = tauri::Emitter::emit(&app, "build-error", message);
        }
        drop(slot);
        let _ = tauri::Emitter::emit(&app, "build-changed", ());
    });
    Ok(record)
}

fn command(resource_dir: &Path) -> Message<Command> {
    let mut runner = resource_dir.join("engine").join("build.mjs");
    if cfg!(debug_assertions) && !runner.is_file() {
        runner = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources").join("engine").join("build.mjs");
    }
    if !runner.is_file() {
        return Err("The local build engine is missing. Reinstall Dexto and try again.".into());
    }
    let mut process = Command::new("node.exe");
    process.arg(runner).env_remove("NODE_OPTIONS").env_remove("NODE_PATH");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        process.creation_flags(0x08000000);
    }
    Ok(process)
}

fn package(resources: &Path, directory: &Path, draft: Draft) -> Message<String> {
    let output = directory.join("output");
    fs::create_dir(&output).map_err(error)?;
    let request = serde_json::to_vec(&draft).map_err(error)?;
    let log = File::create(directory.join("build.log")).map_err(error)?;
    let mut child = command(resources)?
        .arg(directory)
        .current_dir(&output)
        .stdin(Stdio::piped())
        .stdout(Stdio::from(log.try_clone().map_err(error)?))
        .stderr(Stdio::from(log))
        .spawn()
        .map_err(|cause| {
            if cause.kind() == io::ErrorKind::NotFound {
                "Install Node.js 22.12 or newer with npm, restart Dexto, and try again.".into()
            } else {
                format!("Could not start the local build engine. {cause}")
            }
        })?;
    let input_result = child.stdin.take().expect("piped standard input").write_all(&request);
    let exit = child.wait().map_err(error)?;
    if !exit.success() {
        let tail = log_tail(&directory.join("build.log")).unwrap_or_default();
        let details = tail.lines().rev().find_map(|line| line.strip_prefix("Dexto error: "));
        return Err(details.unwrap_or("The Windows installer build failed. Review the build log for details.").into());
    }
    input_result.map_err(error)?;
    let expected = fs::read_to_string(directory.join("installer.txt")).map_err(error)?;
    if !installer_path(&output, &expected)?.is_file() {
        return Err("The Windows installer is missing from its output folder.".into());
    }
    Ok(expected)
}

fn installer_path(output: &Path, installer: &str) -> Message<PathBuf> {
    let path = Path::new(installer);
    if path.file_name().and_then(|name| name.to_str()) != Some(installer)
        || !path.extension().is_some_and(|extension| extension.eq_ignore_ascii_case("msi"))
    {
        return Err("Invalid Windows installer filename.".into());
    }
    Ok(output.join(path))
}

fn log_tail(path: &Path) -> io::Result<String> {
    let mut file = match File::open(path) {
        Ok(file) => file,
        Err(cause) if cause.kind() == io::ErrorKind::NotFound => return Ok(String::new()),
        Err(cause) => return Err(cause),
    };
    let start = file.metadata()?.len().saturating_sub(96 * 1024);
    file.seek(SeekFrom::Start(start))?;
    let mut buffer = Vec::new();
    file.take(96 * 1024).read_to_end(&mut buffer)?;
    let text = String::from_utf8_lossy(&buffer);
    Ok(if start > 0 {
        format!("Showing the last 96 KB of the build log.\n\n{text}")
    } else {
        text.into_owned()
    })
}

#[tauri::command]
pub fn build_log(state: State<'_, Workspace>, id: String) -> Message<String> {
    let directory = build_directory(&state.root, &id)?;
    log_tail(&directory.join("build.log")).map_err(error)
}

#[tauri::command]
pub fn open_output(app: AppHandle, state: State<'_, Workspace>, id: String) -> Message<()> {
    let directory = build_directory(&state.root, &id)?;
    let record = read(&directory).map_err(error)?;
    let output = directory.join("output");
    if record.status != Status::Succeeded || record.removed || !output.is_dir() {
        return Err("The installer folder is no longer available.".into());
    }
    app.opener().open_path(output.to_string_lossy().into_owned(), None::<&str>).map_err(error)
}

#[tauri::command]
pub fn remove_output(state: State<'_, Workspace>, id: String) -> Message<()> {
    let directory = build_directory(&state.root, &id)?;
    let mut record = read(&directory).map_err(error)?;
    if record.status != Status::Succeeded || record.removed {
        return Err("This build has no local installer to remove.".into());
    }
    let output = directory.join("output");
    let installer = record.installer.as_deref().ok_or("This build has no local installer to remove.")?;
    match fs::remove_file(installer_path(&output, installer)?) {
        Ok(()) => {}
        Err(cause) if cause.kind() == io::ErrorKind::NotFound => {}
        Err(cause) => return Err(error(cause)),
    }
    record.removed = true;
    save(&directory, &record).map_err(error)?;
    let _ = fs::remove_dir(output);
    Ok(())
}
