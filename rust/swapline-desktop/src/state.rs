// Laufzeit-Zustand (nicht gespeichert): Chats und ihre Claude-Prozesse, „!“-Befehle, Anmeldungen, Fernzugriff.
use crate::core::{PendingReq, Tab};
use indexmap::IndexMap;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::sync::atomic::AtomicBool;
use tokio::sync::mpsc;

pub struct Session {
    pub sid: u64,
    pub tab: Tab,
    pub stdin: mpsc::UnboundedSender<String>,
    pub pid: Option<u32>,
    pub exited: Arc<AtomicBool>,
    pub pending: IndexMap<String, PendingReq>, // offene Berechtigungsanfragen der CLI
    pub busy: bool,
    pub last_cost: f64,
    pub tasks: HashSet<String>,   // laufende Hintergrund-Aufgaben
    pub outputs: HashSet<String>, // gemeldete Ausgabedateien (klein geschrieben)
}
pub struct BashRun { pub pid: u32, pub run: u64 }
#[derive(Clone, Default)]
pub struct ChatInfo { pub title: String, pub preview: String, pub updated: u64 }

#[derive(Default)]
pub struct State {
    pub sessions: IndexMap<String, Session>,
    pub bash_runs: HashMap<String, BashRun>,
    pub bash_context: HashMap<String, Vec<String>>,
    pub seen_outputs: HashSet<String>,
    pub logins: HashMap<String, (u64, u32)>, // Konto -> (Lauf, PID von „claude auth login“)
    pub model_cache: HashMap<String, Value>,
    pub model_exe: Option<std::time::SystemTime>, // Stand von claude.exe zu model_cache
    pub resolved_claude: Option<Option<String>>,
    pub env: HashMap<String, Option<String>>, // zur Laufzeit gesetzte/entfernte Token-Variablen (nur Name -> Wert im Speicher)
    // Haupt-PC
    pub remote_tabs: IndexMap<String, (String, String)>, // interne Tab-ID -> (Geräte-ID, Tab-ID am Gerät)
    pub device_chat_info: HashMap<String, ChatInfo>,
    pub open_tabs: Vec<Value>,
    pub attach_of: HashMap<String, String>, // "<Geräte-ID>:<Tab am Gerät>" -> Tab-ID am Haupt-PC
    pub host: crate::host::HostState,
    pub upload_day: HashMap<String, (String, u64)>,
    pub public_addr: Option<Value>, // { address, found } nach UPnP
    pub public_at: u64,
    pub public_busy: bool,
    // Gerät
    pub clients: HashMap<String, crate::client::Client>,
    pub ssh_state: HashMap<String, Value>,
    pub update: Value,
    pub cc_update: Value, // Claude Code: { status, current, version }
    pub tabs_gen: u64,
    pub store_gen: u64,
    pub pair_window: Option<crate::host::PairWindow>,
}
