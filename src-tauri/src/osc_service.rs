//! Receives OSC over UDP and sends playing-state feedback to a controller. Reception is off
//! until enabled, so the firewall only asks once it is wanted.

use crate::prefs::OscPrefs;
use soundboard_core::osc::{OscCommand, OscMessage};
use std::net::{SocketAddr, ToSocketAddrs, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;

pub type OnCommand = Arc<dyn Fn(OscCommand) + Send + Sync>;

#[derive(Default)]
pub struct OscService {
    listening: Mutex<Option<(Arc<AtomicBool>, JoinHandle<()>)>>,
    output: Mutex<Option<(UdpSocket, SocketAddr)>>,
    status: Arc<Mutex<String>>,
}

impl OscService {
    pub fn status(&self) -> String {
        self.status.lock().expect("status").clone()
    }

    /// Restarts reception and output with the settings `current` gives; waits for the previous
    /// reception to give its port back.
    pub fn apply(&self, current: impl FnOnce() -> OscPrefs, on_command: OnCommand) {
        let mut listening = self.listening.lock().expect("listening");
        // Read once it is our turn: of two changes in a row, the last must win.
        let prefs = current();
        if let Some((stop, thread)) = listening.take() {
            stop.store(true, Ordering::Relaxed);
            if thread.join().is_err() {
                eprintln!("OSC reception had crashed");
            }
        }
        *self.output.lock().expect("output") = None;
        let set_status = |s: String| *self.status.lock().expect("status") = s;
        if !prefs.input_enabled {
            set_status("Désactivée".into());
        } else if prefs.input_port == 0 {
            set_status("Port invalide".into());
        } else {
            let (address, reach) = if prefs.input_local_only {
                ("127.0.0.1", "cette machine seulement")
            } else {
                ("0.0.0.0", "tout le réseau")
            };
            match UdpSocket::bind((address, prefs.input_port)) {
                Ok(socket) => {
                    let stop = Arc::new(AtomicBool::new(false));
                    set_status(format!("Écoute sur le port {} ({reach})", prefs.input_port));
                    let status = self.status.clone();
                    let stopped = stop.clone();
                    let thread = thread::Builder::new()
                        .name("osc-input".into())
                        .spawn(move || listen(socket, stopped, on_command, status))
                        .expect("OSC thread starts");
                    *listening = Some((stop, thread));
                }
                Err(e) => set_status(format!("Erreur : {e}")),
            }
        }
        if prefs.output_enabled && !prefs.output_host.is_empty() && prefs.output_port > 0 {
            let target = (prefs.output_host.as_str(), prefs.output_port)
                .to_socket_addrs()
                .ok()
                .and_then(|mut a| a.next());
            match (target, UdpSocket::bind(("0.0.0.0", 0))) {
                (Some(target), Ok(socket)) => {
                    *self.output.lock().expect("output") = Some((socket, target))
                }
                _ => eprintln!(
                    "OSC output to {}:{} unavailable",
                    prefs.output_host, prefs.output_port
                ),
            }
        }
    }

    pub fn send(&self, message: &OscMessage) {
        if let Some((socket, target)) = &*self.output.lock().expect("output") {
            // UDP feedback is best effort: a controller that is off just misses it.
            if let Err(e) = socket.send_to(&message.encode(), target) {
                eprintln!("OSC send failed: {e}");
            }
        }
    }
}

fn listen(
    socket: UdpSocket,
    stop: Arc<AtomicBool>,
    on_command: OnCommand,
    status: Arc<Mutex<String>>,
) {
    // The timeout lets the thread notice it was replaced by new settings.
    if let Err(e) = socket.set_read_timeout(Some(Duration::from_millis(250))) {
        *status.lock().expect("status") = format!("Erreur : {e}");
        return;
    }
    let mut buffer = [0u8; 65_536];
    while !stop.load(Ordering::Relaxed) {
        match socket.recv_from(&mut buffer) {
            Ok((size, _)) => {
                for message in OscMessage::decode_packet(&buffer[..size]) {
                    if let Some(command) = OscCommand::parse(&message) {
                        on_command(command);
                    }
                }
            }
            Err(e)
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) => {}
            // Windows reports a previous send's ICMP "port unreachable" on the next receive.
            Err(e) if e.kind() == std::io::ErrorKind::ConnectionReset => {}
            Err(e) => {
                *status.lock().expect("status") = format!("Erreur : {e}");
                return;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    #[test]
    fn listens_again_on_the_same_port_when_settings_change() {
        let sender = UdpSocket::bind(("127.0.0.1", 0)).unwrap();
        let free = UdpSocket::bind(("127.0.0.1", 0)).unwrap();
        let port = free.local_addr().unwrap().port();
        drop(free);
        let prefs = OscPrefs {
            input_enabled: true,
            input_port: port,
            ..OscPrefs::default()
        };
        assert!(prefs.input_local_only);
        let service = OscService::default();
        for _ in 0..3 {
            let (commands, received) = mpsc::channel();
            service.apply(
                || prefs.clone(),
                Arc::new(move |command| commands.send(command).unwrap()),
            );
            let status = service.status();
            assert!(status.contains("cette machine seulement"), "{status}");
            let message = OscMessage::new("/transport/stopAll", vec![]);
            sender
                .send_to(&message.encode(), ("127.0.0.1", port))
                .unwrap();
            let command = received.recv_timeout(Duration::from_secs(5)).unwrap();
            assert_eq!(command, OscCommand::StopAll);
        }
    }
}
