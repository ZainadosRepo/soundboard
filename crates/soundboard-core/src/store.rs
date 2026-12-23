//! The sound set library on disk: one `<set id>.soundset` folder per set, holding `Set.json`,
//! a `Sounds/` folder with a private copy of every audio file and a `Waveforms/` cache.
//! Sets travel between machines as a single `.soundset` zip file with the same layout.

use crate::model::{SoundSet, Tile};
use crate::waveform::{self, Peak};
use crate::Uuid;
use std::collections::HashSet;
use std::fmt;
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use zip::write::SimpleFileOptions;

pub const PACKAGE_EXTENSION: &str = "soundset";
const SET_FILE: &str = "Set.json";
/// `Set.json` of a deleted set, whose folder stays until the deletion can't be undone anymore.
const DELETED_FILE: &str = "Deleted.json";
const SOUNDS: &str = "Sounds";
const WAVEFORMS: &str = "Waveforms";
const FOLDERS: [&str; 2] = [SOUNDS, WAVEFORMS];
/// A set being imported, renamed to `PACKAGE_EXTENSION` once it is complete.
const IMPORTING_EXTENSION: &str = "importing";
/// An imported set larger than this once unpacked is refused rather than filling the disk.
const MAX_IMPORT_BYTES: u64 = 8 * 1024 * 1024 * 1024;
/// Limits of an imported set's description, far above any real one.
const MAX_SET_BYTES: u64 = 16 * 1024 * 1024;
const MAX_IMPORT_TILES: usize = 5_000;
const MAX_IMPORT_ENTRIES: usize = 20_000;

#[derive(Debug)]
pub struct StoreError(pub String);

impl fmt::Display for StoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for StoreError {}

impl From<io::Error> for StoreError {
    fn from(e: io::Error) -> Self {
        StoreError(e.to_string())
    }
}

impl From<serde_json::Error> for StoreError {
    fn from(e: serde_json::Error) -> Self {
        StoreError(format!("fichier de set illisible ({e})"))
    }
}

impl From<zip::result::ZipError> for StoreError {
    fn from(e: zip::result::ZipError) -> Self {
        StoreError(format!("archive illisible ({e})"))
    }
}

pub type Result<T> = std::result::Result<T, StoreError>;

pub struct LibraryContents {
    pub sets: Vec<SoundSet>,
    /// One line per folder that couldn't be read: its name and why.
    pub unreadable: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct SetStore {
    directory: PathBuf,
}

impl SetStore {
    pub fn new(directory: PathBuf) -> Self {
        SetStore { directory }
    }

    pub fn directory(&self) -> &Path {
        &self.directory
    }

    /// Every readable set, for the launch; an unreadable folder (damaged, newer format…) is
    /// reported and skipped so it can't hide the others. Fails only if the library folder can't
    /// be listed. What an import or a deletion cut short left behind is deleted.
    pub fn load_all(&self) -> Result<LibraryContents> {
        let mut contents = LibraryContents {
            sets: vec![],
            unreadable: vec![],
        };
        if !self.directory.exists() {
            return Ok(contents);
        }
        for entry in fs::read_dir(&self.directory)? {
            let path = entry?.path();
            if !path.is_dir() {
                continue;
            }
            let left_behind = match path.extension().and_then(|e| e.to_str()) {
                Some(PACKAGE_EXTENSION) => {
                    path.join(DELETED_FILE).exists() && !path.join(SET_FILE).exists()
                }
                Some(IMPORTING_EXTENSION) => true,
                _ => continue,
            };
            if left_behind {
                if let Err(e) = fs::remove_dir_all(&path) {
                    eprintln!("{} left behind: {e}", path.display());
                }
                continue;
            }
            let set = fs::read(path.join(SET_FILE))
                .map_err(StoreError::from)
                .and_then(|data| read_set(&data));
            match set {
                Ok(set) => contents.sets.push(set),
                Err(e) => contents
                    .unreadable
                    .push(format!("{} : {e}", file_name(&path))),
            }
        }
        Ok(contents)
    }

    pub fn save(&self, set: &SoundSet) -> Result<()> {
        write_set(&self.package_path(set.id), set)
    }

    /// Writes the set (its file, sounds and waveforms) as one `.soundset` zip at `destination`,
    /// with nothing its tiles don't use.
    pub fn export(&self, set: &SoundSet, destination: &Path) -> Result<()> {
        let folder = self.package_path(set.id);
        let tmp = destination.with_extension("soundset.tmp");
        let mut zip = zip::ZipWriter::new(fs::File::create(&tmp)?);
        // Sounds are already compressed: storing them is as small and much faster.
        let stored =
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
        zip.start_file(SET_FILE, SimpleFileOptions::default())?;
        zip.write_all(&serde_json::to_vec_pretty(&set.without_private_details())?)?;
        let used = UsedFiles::of(set);
        for name in FOLDERS {
            let Ok(entries) = fs::read_dir(folder.join(name)) else {
                continue;
            };
            for entry in entries {
                let path = entry?.path();
                if path.is_file() && used.contain(name, &file_name(&path)) {
                    zip.start_file(format!("{name}/{}", file_name(&path)), stored)?;
                    io::copy(&mut fs::File::open(&path)?, &mut zip)?;
                }
            }
        }
        zip.finish()?;
        fs::rename(tmp, destination)?;
        Ok(())
    }

    /// The set a `.soundset` file holds, without adding it to the library.
    pub fn read_package(&self, source: &Path) -> Result<SoundSet> {
        let mut archive = zip::ZipArchive::new(fs::File::open(source)?)?;
        let mut data = Vec::new();
        archive
            .by_name(SET_FILE)
            .map_err(|_| StoreError(format!("{SET_FILE} manquant")))?
            .take(MAX_SET_BYTES + 1)
            .read_to_end(&mut data)?;
        if data.len() as u64 > MAX_SET_BYTES {
            return Err(StoreError(format!("{SET_FILE} est trop volumineux.")));
        }
        let set = read_set(&data)?;
        if set.tiles.len() > MAX_IMPORT_TILES {
            return Err(StoreError("le set contient trop de tuiles.".into()));
        }
        Ok(set)
    }

    /// Adds a copy of an exported `.soundset` file to the library, with fresh identifiers so
    /// importing the same file twice gives two independent sets.
    pub fn import_package(&self, source: &Path) -> Result<SoundSet> {
        let set = self.read_package(source)?.with_fresh_identifiers();
        // Quitting halfway must not leave a set without its description in the library.
        let folder = self.package_path(set.id);
        let importing = folder.with_extension(IMPORTING_EXTENSION);
        let imported = unpack(source, &importing, &UsedFiles::of(&set))
            .and_then(|()| write_set(&importing, &set))
            .and_then(|()| Ok(fs::rename(&importing, &folder)?));
        if let Err(e) = imported {
            let _ = fs::remove_dir_all(&importing);
            return Err(e);
        }
        Ok(set)
    }

    /// Takes the set out of the library but keeps its files, for `restore`. Only its file is
    /// renamed: Windows refuses to rename a folder while one of its sounds is being read.
    pub fn set_aside(&self, set_id: Uuid) -> Result<()> {
        self.rename_file(set_id, SET_FILE, DELETED_FILE)
    }

    /// Puts back a set taken out by `set_aside`.
    pub fn restore(&self, set_id: Uuid) -> Result<()> {
        self.rename_file(set_id, DELETED_FILE, SET_FILE)
    }

    /// A set deleted before it was ever saved has no file yet.
    fn rename_file(&self, set_id: Uuid, from: &str, to: &str) -> Result<()> {
        let folder = self.package_path(set_id);
        if folder.join(from).exists() {
            fs::rename(folder.join(from), folder.join(to))?;
        }
        Ok(())
    }

    /// Deletes the set's folder, including its copied sounds.
    pub fn delete(&self, set_id: Uuid) -> Result<()> {
        let folder = self.package_path(set_id);
        if folder.exists() {
            fs::remove_dir_all(folder)?;
        }
        Ok(())
    }

    /// Copies an audio file into the set's folder so the set no longer depends on the original.
    pub fn import_sound(&self, source: &Path, tile: &Tile, set_id: Uuid) -> Result<()> {
        let destination = self.sound_path(tile, set_id);
        fs::create_dir_all(destination.parent().expect("sounds live in a folder"))?;
        // Copy the real file behind a link, not the link itself.
        fs::copy(fs::canonicalize(source)?, destination)?;
        Ok(())
    }

    /// Deletes the copy of a tile's sound and its waveforms; a copy already gone is not an error.
    pub fn remove_sound(&self, tile: &Tile, set_id: Uuid) -> Result<()> {
        let sound = self.sound_path(tile, set_id);
        if sound.exists() {
            fs::remove_file(sound)?;
        }
        let waveforms = self.package_path(set_id).join(WAVEFORMS);
        if let Ok(entries) = fs::read_dir(waveforms) {
            let prefix = tile.file_id.to_string();
            for entry in entries {
                let path = entry?.path();
                if file_name(&path).starts_with(&prefix) {
                    fs::remove_file(path)?;
                }
            }
        }
        Ok(())
    }

    /// Peaks saved for the tile's sound at this resolution: the sound file never changes, so
    /// its id is enough to find them.
    pub fn saved_waveform(&self, tile: &Tile, set_id: Uuid, bins: usize) -> Option<Vec<Peak>> {
        let path = self.waveform_path(tile, set_id, bins);
        // An imported set brings its own waveforms: never load more than these bins need.
        let length = fs::metadata(&path).ok()?.len();
        if length > waveform::file::encoded_len(bins) {
            return None;
        }
        waveform::file::decode(&fs::read(path).ok()?)
    }

    pub fn save_waveform(
        &self,
        peaks: &[Peak],
        tile: &Tile,
        set_id: Uuid,
        bins: usize,
    ) -> Result<()> {
        let path = self.waveform_path(tile, set_id, bins);
        fs::create_dir_all(path.parent().expect("waveforms live in a folder"))?;
        fs::write(path, waveform::file::encode(peaks))?;
        Ok(())
    }

    pub fn sound_path(&self, tile: &Tile, set_id: Uuid) -> PathBuf {
        self.package_path(set_id)
            .join(SOUNDS)
            .join(sound_name(tile))
    }

    fn waveform_path(&self, tile: &Tile, set_id: Uuid, bins: usize) -> PathBuf {
        self.package_path(set_id)
            .join(WAVEFORMS)
            .join(format!("{}-{bins}.peaks", tile.file_id))
    }

    fn package_path(&self, set_id: Uuid) -> PathBuf {
        self.directory.join(format!("{set_id}.{PACKAGE_EXTENSION}"))
    }
}

fn read_set(data: &[u8]) -> Result<SoundSet> {
    let set: SoundSet = serde_json::from_slice(data)?;
    if set.format_version > SoundSet::FORMAT_VERSION {
        return Err(StoreError(format!(
            "« {} » a été enregistré par une version plus récente de Soundboard (format {}).",
            set.title, set.format_version
        )));
    }
    Ok(set)
}

/// Writes `Set.json` through a temporary file, so a crash never leaves half a set.
fn write_set(folder: &Path, set: &SoundSet) -> Result<()> {
    fs::create_dir_all(folder)?;
    let tmp = folder.join("Set.json.tmp");
    fs::write(&tmp, serde_json::to_vec_pretty(set)?)?;
    fs::rename(tmp, folder.join(SET_FILE))?;
    Ok(())
}

fn sound_name(tile: &Tile) -> String {
    match tile.extension() {
        "" => tile.file_id.to_string(),
        extension => format!("{}.{extension}", tile.file_id),
    }
}

/// The files a set's tiles use: `Sounds/<id>.wav`, whatever the case as disks ignore it, and
/// `Waveforms/<id>-600.peaks`.
struct UsedFiles {
    sounds: HashSet<String>,
    ids: HashSet<String>,
}

impl UsedFiles {
    fn of(set: &SoundSet) -> UsedFiles {
        let names = set.tiles.iter().map(|t| sound_name(t).to_ascii_lowercase());
        UsedFiles {
            sounds: names.collect(),
            ids: set.tiles.iter().map(|t| t.file_id.to_string()).collect(),
        }
    }

    fn contain(&self, folder: &str, name: &str) -> bool {
        let name = name.to_ascii_lowercase();
        if folder == SOUNDS {
            return self.sounds.contains(&name);
        }
        let bins = name.strip_suffix(".peaks").and_then(|n| n.rsplit_once('-'));
        bins.is_some_and(|(id, bins)| {
            self.ids.contains(id) && bins.bytes().all(|b| b.is_ascii_digit())
        })
    }
}

/// Extracts the sounds and waveforms the set uses from an archive. Only `Sounds/<file>` and
/// `Waveforms/<file>` entries are accepted: a path climbing out of the folder could otherwise
/// write anywhere on the disk.
fn unpack(source: &Path, folder: &Path, used: &UsedFiles) -> Result<()> {
    let mut archive = zip::ZipArchive::new(fs::File::open(source)?)?;
    if archive.len() > MAX_IMPORT_ENTRIES {
        return Err(StoreError("le set contient trop de fichiers.".into()));
    }
    let mut written: u64 = 0;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i)?;
        let name = entry.name()?.into_owned();
        if entry.is_dir() || name == SET_FILE {
            continue;
        }
        let parts: Vec<&str> = name.split('/').collect();
        let [dir, file] = parts[..] else {
            return Err(unexpected(&name));
        };
        let safe = FOLDERS.contains(&dir)
            && !file.is_empty()
            && !file.contains(['\\', ':'])
            && file != "."
            && file != "..";
        if !safe {
            return Err(unexpected(&name));
        }
        if !used.contain(dir, file) {
            continue;
        }
        let target = folder.join(dir).join(file);
        fs::create_dir_all(target.parent().expect("inside a folder"))?;
        let mut out = fs::File::create(&target)?;
        let mut limited = (&mut entry).take(MAX_IMPORT_BYTES - written + 1);
        written += io::copy(&mut limited, &mut out)?;
        if written > MAX_IMPORT_BYTES {
            return Err(StoreError(
                "le set est trop volumineux une fois décompressé.".into(),
            ));
        }
    }
    Ok(())
}

fn unexpected(name: &str) -> StoreError {
    StoreError(format!(
        "le set contient un fichier inattendu (« {name} ») : il n’est pas importé par sécurité."
    ))
}

fn file_name(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::tests::tile;

    fn store() -> (tempfile::TempDir, SetStore) {
        let dir = tempfile::tempdir().unwrap();
        let store = SetStore::new(dir.path().join("Sets"));
        (dir, store)
    }

    fn set_with_sound(store: &SetStore, dir: &Path) -> SoundSet {
        let source = dir.join("bip.wav");
        fs::write(&source, b"RIFF fake").unwrap();
        let mut set = SoundSet::new("Effets");
        let t = tile("bip");
        store.import_sound(&source, &t, set.id).unwrap();
        set.tiles.push(t);
        store.save(&set).unwrap();
        set
    }

    #[test]
    fn saves_and_loads() {
        let (dir, store) = store();
        let set = set_with_sound(&store, dir.path());
        let loaded = store.load_all().unwrap();
        assert_eq!(loaded.sets, [set]);
        assert!(loaded.unreadable.is_empty());
    }

    #[test]
    fn a_deleted_set_can_be_put_back_until_the_next_launch() {
        let (dir, store) = store();
        let set = set_with_sound(&store, dir.path());
        store.set_aside(set.id).unwrap();
        store.restore(set.id).unwrap();
        assert_eq!(store.load_all().unwrap().sets, std::slice::from_ref(&set));
        assert!(store.sound_path(&set.tiles[0], set.id).exists());

        store.set_aside(set.id).unwrap();
        let loaded = store.load_all().unwrap();
        assert!(loaded.sets.is_empty() && loaded.unreadable.is_empty());
        assert!(!store.package_path(set.id).exists());
        store.set_aside(set.id).unwrap();
        store.restore(set.id).unwrap();
    }

    #[test]
    fn unreadable_and_newer_sets_are_reported_not_fatal() {
        let (dir, store) = store();
        set_with_sound(&store, dir.path());
        let broken = store.directory().join("x.soundset");
        fs::create_dir_all(&broken).unwrap();
        fs::write(broken.join(SET_FILE), b"{").unwrap();
        fs::create_dir_all(store.directory().join("vide.soundset")).unwrap();
        let mut newer = SoundSet::new("Futur");
        newer.format_version = 99;
        store.save(&newer).unwrap();
        let loaded = store.load_all().unwrap();
        assert_eq!(loaded.sets.len(), 1);
        assert_eq!(loaded.unreadable.len(), 3);
    }

    #[test]
    fn imports_cut_short_leave_no_set() {
        let (dir, store) = store();
        let set = set_with_sound(&store, dir.path());
        let cut = store.package_path(Uuid::new_v4());
        let cut = cut.with_extension(IMPORTING_EXTENSION);
        fs::create_dir_all(cut.join(SOUNDS)).unwrap();
        fs::write(cut.join(SOUNDS).join("a.wav"), b"half").unwrap();
        let loaded = store.load_all().unwrap();
        assert_eq!(loaded.sets, [set]);
        assert!(loaded.unreadable.is_empty());
        assert!(!cut.exists(), "its files are not kept forever");
    }

    #[test]
    fn export_then_import_gives_an_independent_copy() {
        let (dir, store) = store();
        let set = set_with_sound(&store, dir.path());
        store
            .save_waveform(
                &[Peak {
                    low: 0.0,
                    high: 1.0,
                }],
                &set.tiles[0],
                set.id,
                600,
            )
            .unwrap();
        let file = dir.path().join("Effets.soundset");
        store.export(&set, &file).unwrap();
        assert_eq!(store.read_package(&file).unwrap().id, set.id);

        let imported = store.import_package(&file).unwrap();
        assert_ne!(imported.id, set.id);
        assert_ne!(imported.tiles[0].id, set.tiles[0].id);
        let sound = store.sound_path(&imported.tiles[0], imported.id);
        assert_eq!(fs::read(sound).unwrap(), b"RIFF fake");
        assert!(store
            .saved_waveform(&imported.tiles[0], imported.id, 600)
            .is_some());
        assert_eq!(store.load_all().unwrap().sets.len(), 2);
    }

    #[test]
    fn exports_leave_private_details_and_unused_files_behind() {
        let (dir, store) = store();
        let mut set = set_with_sound(&store, dir.path());
        set.tiles[0].original_file_name = "Démo client secret.wav".into();
        set.tiles[0].last_played = Some(1.0);
        set.tiles[0].notes = "au signal".into();
        store.save(&set).unwrap();
        let sounds = store.package_path(set.id).join("Sounds");
        fs::write(sounds.join(format!("{}.wav", Uuid::new_v4())), b"left").unwrap();
        let file = dir.path().join("Effets.soundset");
        store.export(&set, &file).unwrap();

        let shared = store.read_package(&file).unwrap();
        assert_eq!(shared.id, set.id, "opening it again shows this set");
        assert_eq!(shared.tiles[0].last_played, None);
        assert_eq!(shared.tiles[0].original_file_name, "son.wav");
        assert_eq!(shared.tiles[0].notes, "au signal");
        assert_eq!(
            store.load_all().unwrap().sets,
            [set],
            "the library keeps it all"
        );
        let mut zip = zip::ZipArchive::new(fs::File::open(&file).unwrap()).unwrap();
        let names: Vec<String> = (0..zip.len())
            .map(|i| zip.by_index(i).unwrap().name().unwrap().into_owned())
            .collect();
        let sound = format!("Sounds/{}.wav", shared.tiles[0].file_id);
        assert_eq!(names, [SET_FILE.to_owned(), sound]);

        let imported = store.import_package(&file).unwrap();
        assert!(store.sound_path(&imported.tiles[0], imported.id).exists());
    }

    /// A `.soundset` holding `description` as its set file and one entry per name.
    fn archive(path: &Path, description: &[u8], names: impl IntoIterator<Item = String>) {
        let mut zip = zip::ZipWriter::new(fs::File::create(path).unwrap());
        zip.start_file(SET_FILE, SimpleFileOptions::default())
            .unwrap();
        zip.write_all(description).unwrap();
        for name in names {
            zip.start_file(name, SimpleFileOptions::default()).unwrap();
        }
        zip.finish().unwrap();
    }

    #[test]
    fn oversized_descriptions_and_archives_are_refused() {
        let (dir, store) = store();
        let file = dir.path().join("bomb.soundset");
        archive(&file, &vec![b' '; MAX_SET_BYTES as usize + 1], []);
        let error = store.import_package(&file).unwrap_err();
        assert!(error.0.contains("volumineux"), "{error}");

        let set = serde_json::to_vec(&SoundSet::new("Trop")).unwrap();
        let names = (0..MAX_IMPORT_ENTRIES).map(|i| format!("Sounds/{i}.wav"));
        archive(&file, &set, names);
        let error = store.import_package(&file).unwrap_err();
        assert!(error.0.contains("trop de fichiers"), "{error}");

        let mut set = SoundSet::new("Trop");
        set.tiles = vec![tile("bip"); MAX_IMPORT_TILES + 1];
        archive(&file, &serde_json::to_vec(&set).unwrap(), []);
        let error = store.import_package(&file).unwrap_err();
        assert!(error.0.contains("trop de tuiles"), "{error}");
        assert!(store.load_all().unwrap().sets.is_empty());
    }

    #[test]
    fn files_no_tile_uses_are_not_unpacked() {
        let (dir, store) = store();
        let file = dir.path().join("extra.soundset");
        let mut set = SoundSet::new("Extra");
        set.tiles.push(tile("bip"));
        let id = set.tiles[0].file_id;
        let used = format!("{id}.WAV");
        let names = [
            format!("Sounds/{used}"),
            "Sounds/autre.wav".into(),
            format!("Sounds/{id}.exe"),
            format!("Waveforms/{id}-600.peaks"),
            format!("Waveforms/{id}-x.peaks"),
        ];
        archive(&file, &serde_json::to_vec(&set).unwrap(), names);
        let imported = store.import_package(&file).unwrap();
        let unpacked = |name| {
            let files = fs::read_dir(store.package_path(imported.id).join(name)).unwrap();
            let names = files.map(|e| file_name(&e.unwrap().path()));
            names.collect::<Vec<String>>()
        };
        assert_eq!(unpacked(SOUNDS), [used]);
        assert_eq!(unpacked(WAVEFORMS), [format!("{id}-600.peaks")]);
    }

    #[test]
    fn waveforms_larger_than_their_bins_are_not_loaded() {
        let (dir, store) = store();
        let set = set_with_sound(&store, dir.path());
        let peak = Peak {
            low: 0.0,
            high: 1.0,
        };
        let tile = &set.tiles[0];
        store.save_waveform(&[peak; 4], tile, set.id, 4).unwrap();
        assert!(store.saved_waveform(tile, set.id, 4).is_some());
        store.save_waveform(&[peak; 5], tile, set.id, 4).unwrap();
        assert!(store.saved_waveform(tile, set.id, 4).is_none());
    }

    #[test]
    fn archives_escaping_their_folder_are_refused() {
        let (dir, store) = store();
        let file = dir.path().join("evil.soundset");
        let mut zip = zip::ZipWriter::new(fs::File::create(&file).unwrap());
        zip.start_file(SET_FILE, SimpleFileOptions::default())
            .unwrap();
        zip.write_all(&serde_json::to_vec(&SoundSet::new("Evil")).unwrap())
            .unwrap();
        zip.start_file("Sounds/../../evil.txt", SimpleFileOptions::default())
            .unwrap();
        zip.write_all(b"x").unwrap();
        zip.finish().unwrap();
        let error = store.import_package(&file).unwrap_err();
        assert!(error.0.contains("inattendu"), "{error}");
        assert!(
            store.load_all().unwrap().sets.is_empty(),
            "nothing is left behind"
        );
    }

    #[test]
    fn removing_a_sound_removes_its_waveforms() {
        let (dir, store) = store();
        let set = set_with_sound(&store, dir.path());
        let t = &set.tiles[0];
        store.save_waveform(&[], t, set.id, 600).unwrap();
        store.remove_sound(t, set.id).unwrap();
        assert!(!store.sound_path(t, set.id).exists());
        assert!(store.saved_waveform(t, set.id, 600).is_none());
        store.remove_sound(t, set.id).unwrap();
        store.delete(set.id).unwrap();
        assert!(store.load_all().unwrap().sets.is_empty());
    }
}
