//! App preferences in `settings.json` of the app config folder: master volume, shown set,
//! audio outputs, OSC, MIDI output and the global shortcut. Sets live in their own files.

use crate::audio::Output;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use soundboard_core::gain::MasterVolume;
use soundboard_core::Uuid;
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct OscPrefs {
    pub input_enabled: bool,
    pub input_port: u16,
    /// Listens to this machine only; off, anything on the network can play and stop tiles.
    pub input_local_only: bool,
    pub output_enabled: bool,
    pub output_host: String,
    pub output_port: u16,
}

impl Default for OscPrefs {
    fn default() -> Self {
        OscPrefs {
            input_enabled: false,
            input_port: 8080,
            input_local_only: true,
            output_enabled: false,
            output_host: "127.0.0.1".into(),
            output_port: 8081,
        }
    }
}

/// A second output to hear a sound before playing it live (headphones), off by default.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PreviewPrefs {
    pub enabled: bool,
    /// `None` plays on the system's default output.
    pub device: Option<String>,
    /// 0…1, the pre-listening output's own master volume.
    pub volume: f32,
}

impl Default for PreviewPrefs {
    fn default() -> Self {
        PreviewPrefs {
            enabled: false,
            device: None,
            volume: 1.0,
        }
    }
}

impl PreviewPrefs {
    pub fn output(&self) -> Output {
        match (self.enabled, &self.device) {
            (false, _) => Output::Off,
            (true, None) => Output::System,
            (true, Some(name)) => Output::Named(name.clone()),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Prefs {
    pub master: MasterVolume,
    pub selected_set: Option<Uuid>,
    /// Device that plays the tiles (a virtual cable for a stream…); `None` is the system's.
    pub output_device: Option<String>,
    pub preview: PreviewPrefs,
    pub osc: OscPrefs,
    /// Name of the MIDI output that gets pad lights; `None` sends nothing.
    pub midi_output: Option<String>,
    /// Velocity of lit pads, 1…127; many pad controllers read it as a colour.
    pub midi_velocity: u8,
    /// Tauri accelerator, e.g. `Ctrl+Alt+S`.
    pub global_shortcut: Option<String>,
    /// Obeys `soundboard://` links, which any program or web page can open.
    pub links: bool,
    /// Asks GitHub for a newer release at launch.
    pub check_updates: bool,
    #[serde(skip)]
    path: PathBuf,
}

impl Default for Prefs {
    fn default() -> Self {
        Prefs {
            master: MasterVolume::default(),
            selected_set: None,
            output_device: None,
            preview: PreviewPrefs::default(),
            osc: OscPrefs::default(),
            midi_output: None,
            midi_velocity: 127,
            global_shortcut: None,
            links: true,
            check_updates: true,
            path: PathBuf::new(),
        }
    }
}

impl Prefs {
    pub fn output(&self) -> Output {
        self.output_device
            .clone()
            .map_or(Output::System, Output::Named)
    }

    /// A missing file gives the defaults; an unreadable one is moved to `settings.json.bad`
    /// and reported, so a damaged file is never silently overwritten.
    pub fn load(path: PathBuf) -> (Prefs, Option<String>) {
        let (mut prefs, warning) = match fs::read(&path) {
            Err(_) => (Prefs::default(), None),
            Ok(data) => match parse(&data) {
                Ok(prefs) => (prefs, None),
                Err(e) => {
                    let _ = fs::rename(&path, path.with_extension("json.bad"));
                    (
                        Prefs::default(),
                        Some(format!("Réglages illisibles ({e}) : valeurs par défaut, l’ancien fichier est gardé en settings.json.bad.")),
                    )
                }
            },
        };
        prefs.path = path;
        (prefs, warning)
    }

    /// Writes through a temporary file so a crash never leaves half a file.
    pub fn save(&self) -> Result<(), String> {
        let write = || -> std::io::Result<()> {
            if let Some(folder) = self.path.parent() {
                fs::create_dir_all(folder)?;
            }
            let tmp = self.path.with_extension("json.tmp");
            fs::write(
                &tmp,
                serde_json::to_vec_pretty(self).expect("prefs serialize"),
            )?;
            fs::rename(tmp, &self.path)
        };
        write().map_err(|e| format!("Impossible d’enregistrer les réglages : {e}"))
    }
}

fn parse(data: &[u8]) -> serde_json::Result<Prefs> {
    let mut settings: Value = serde_json::from_slice(data)?;
    // Versions without this setting listened to the whole network: whoever uses reception keeps
    // the controllers it works with.
    if let Some(osc) = settings.get_mut("osc").and_then(Value::as_object_mut) {
        let in_use = osc.get("inputEnabled") == Some(&Value::Bool(true));
        osc.entry("inputLocalOnly").or_insert(Value::Bool(!in_use));
    }
    serde_json::from_value(settings)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn osc_stays_open_to_the_network_only_where_it_was_in_use() {
        let local_only = |osc: &str| {
            let settings = format!(r#"{{"osc": {osc}}}"#);
            parse(settings.as_bytes()).unwrap().osc.input_local_only
        };
        assert!(!local_only(r#"{"inputEnabled": true, "inputPort": 9000}"#));
        assert!(local_only(r#"{"inputEnabled": false}"#));
        assert!(!local_only(
            r#"{"inputEnabled": false, "inputLocalOnly": false}"#
        ));
        assert!(local_only(
            r#"{"inputEnabled": true, "inputLocalOnly": true}"#
        ));
        assert!(Prefs::default().osc.input_local_only);
    }

    #[test]
    fn round_trips_and_keeps_damaged_files() {
        let dir = std::env::temp_dir().join(format!("soundboard-prefs-{}", Uuid::new_v4()));
        let path = dir.join("settings.json");
        let (mut prefs, warning) = Prefs::load(path.clone());
        assert!(warning.is_none());
        prefs.midi_velocity = 64;
        prefs.save().unwrap();
        assert_eq!(Prefs::load(path.clone()).0.midi_velocity, 64);

        fs::write(&path, b"{oops").unwrap();
        let (prefs, warning) = Prefs::load(path.clone());
        assert!(warning.is_some());
        assert_eq!(prefs.midi_velocity, 127);
        assert!(path.with_extension("json.bad").exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn outputs_follow_the_settings() {
        let mut prefs = Prefs::default();
        assert_eq!(prefs.output(), Output::System);
        assert_eq!(prefs.preview.output(), Output::Off);
        prefs.output_device = Some("CABLE Input".into());
        prefs.preview.device = Some("Casque".into());
        assert_eq!(prefs.output(), Output::Named("CABLE Input".into()));
        assert_eq!(
            prefs.preview.output(),
            Output::Off,
            "a device alone does not switch it on"
        );
        prefs.preview.enabled = true;
        assert_eq!(prefs.preview.output(), Output::Named("Casque".into()));
        prefs.preview.device = None;
        assert_eq!(prefs.preview.output(), Output::System);
    }

    #[test]
    fn settings_from_older_versions_keep_their_defaults() {
        let prefs: Prefs = serde_json::from_str(r#"{"midiVelocity": 64}"#).unwrap();
        assert_eq!(prefs.output(), Output::System);
        assert_eq!(prefs.preview, PreviewPrefs::default());
        assert!(prefs.links && prefs.check_updates);
    }
}
