//! One-shot HTTP session: serve the page, receive one file key, then exit.

use std::fs::File;
use std::io::{BufRead, BufReader, Read};
use std::net::{IpAddr, Ipv4Addr, UdpSocket};
use std::process::Command;
use std::time::{Duration, Instant};

use qrcode::{QrCode, render::unicode::Dense1x2};
use tiny_http::{Header, Method, Request, Response, Server};

use crate::crypto::{FileKey, Session, fingerprint};

/// The React page (app/), built as one HTML file and gzipped by `mise run build:web`.
const PAGE_GZ: &[u8] = include_bytes!("../assets/page.html.gz");
const TIMEOUT: Duration = Duration::from_secs(300);
const MAX_BODY: u64 = 16 * 1024;

#[derive(Clone, Copy)]
pub enum Bind {
    Tailnet,
    Lan,
    Local,
}

pub enum Op<'a> {
    Encrypt,
    /// Decrypt; `opens` reports whether a submitted key decrypts the file.
    Decrypt { opens: &'a dyn Fn(&FileKey) -> bool },
}

fn address(bind: Bind) -> Result<IpAddr, String> {
    match bind {
        Bind::Local => Ok(IpAddr::V4(Ipv4Addr::LOCALHOST)),
        // Tailscale assigns addresses from the CGNAT range 100.64.0.0/10.
        Bind::Tailnet => if_addrs::get_if_addrs()
            .map_err(|error| format!("listing interfaces: {error}"))?
            .into_iter()
            .map(|interface| interface.ip())
            .find(|ip| matches!(ip, IpAddr::V4(v4) if v4.octets()[0] == 100 && (v4.octets()[1] & 0xC0) == 64))
            .ok_or_else(|| "no Tailscale address found; use --lan or --local".into()),
        // Connecting a UDP socket sends nothing; it only selects the outbound interface.
        Bind::Lan => UdpSocket::bind("0.0.0.0:0")
            .and_then(|socket| socket.connect("192.0.2.1:9").map(|()| socket))
            .and_then(|socket| socket.local_addr())
            .map(|addr| addr.ip())
            .map_err(|_| "no LAN address found; use --local".into()),
    }
}

/// Print the QR code black-on-white with explicit ANSI colors so it scans on light and dark themes.
fn print_entry(url: &str) {
    let qr = QrCode::new(url).expect("URL fits in a QR code");
    let art = qr.render::<Dense1x2>().dark_color(Dense1x2::Dark).light_color(Dense1x2::Light).quiet_zone(true).build();
    let colored: Vec<String> = art.lines().map(|line| format!("\x1b[30;107m{line}\x1b[0m")).collect();
    eprintln!("\n{}\n{url}\n", colored.join("\n"));
}

/// What the page needs to encrypt the file key to this session; served at `/session`.
fn session_json(op: &Op, id: &str, session: &Session) -> serde_json::Value {
    let (x25519, mlkem768) = session.public_keys();
    let op = match op {
        Op::Encrypt => "encrypt",
        Op::Decrypt { .. } => "decrypt",
    };
    serde_json::json!({ "op": op, "id": id, "x25519": x25519, "mlkem768": mlkem768 })
}

fn header(name: &str, value: &str) -> Header {
    Header::from_bytes(name, value).expect("static header")
}

fn respond(request: Request, status: u16, content_type: &str, body: impl Into<Vec<u8>>, gzipped: bool) {
    let mut response = Response::from_data(body.into())
        .with_status_code(status)
        .with_header(header("Content-Type", content_type))
        .with_header(header("Cache-Control", "no-store"))
        .with_header(header("Referrer-Policy", "no-referrer"))
        .with_header(header("X-Content-Type-Options", "nosniff"))
        .with_header(header(
            "Content-Security-Policy",
            "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; \
             img-src data:; font-src data:; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
        ));
    if gzipped {
        response.add_header(header("Content-Encoding", "gzip"));
    }
    // The phone may have gone away; nothing to do about a failed write.
    let _ = request.respond(response);
}

fn json(request: Request, status: u16, body: serde_json::Value) {
    respond(request, status, "application/json", body.to_string(), false);
}

/// Wait for Enter on the controlling terminal; stdout may be redirected to a file.
fn confirm(code: &str) -> Result<(), String> {
    eprint!("Verification code {code}. Press Enter if it matches the page, Ctrl-C to cancel. ");
    let tty = File::open("/dev/tty").map_err(|error| format!("opening terminal: {error}"))?;
    let mut line = String::new();
    BufReader::new(tty).read_line(&mut line).map_err(|error| format!("reading terminal: {error}"))?;
    Ok(())
}

/// Serve the page until it delivers a file key for `op`.
pub fn receive_key(op: Op, id: &str, bind: Bind) -> Result<FileKey, String> {
    let ip = address(bind)?;
    let server = Server::http((ip, 0)).map_err(|error| format!("starting server on {ip}: {error}"))?;
    let port = server.server_addr().to_ip().expect("TCP listener").port();
    let url = match ip {
        IpAddr::V6(v6) => format!("http://[{v6}]:{port}/"),
        IpAddr::V4(v4) => format!("http://{v4}:{port}/"),
    };
    let session = Session::new();
    print_entry(&url);
    if let Bind::Local = bind {
        let opener = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
        if Command::new(opener).arg(&url).spawn().is_err() {
            eprintln!("Could not run {opener}; open the URL above.");
        }
    }

    let deadline = Instant::now() + TIMEOUT;
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        let Some(mut request) = server.recv_timeout(remaining).map_err(|error| error.to_string())? else {
            return Err("session timed out".into());
        };
        match (request.method(), request.url()) {
            (Method::Get, "/") => respond(request, 200, "text/html; charset=utf-8", PAGE_GZ, true),
            (Method::Get, "/session") => json(request, 200, session_json(&op, id, &session)),
            (Method::Post, "/submit") => {
                let mut body = Vec::new();
                if request.as_reader().take(MAX_BODY).read_to_end(&mut body).is_err() {
                    json(request, 400, serde_json::json!({ "error": "unreadable body" }));
                    continue;
                }
                let key = match session.open(&body) {
                    Ok(key) => key,
                    Err(error) => {
                        json(request, 400, serde_json::json!({ "error": error }));
                        continue;
                    }
                };
                let code = fingerprint(&key);
                match op {
                    Op::Decrypt { opens } if !opens(&key) => {
                        eprintln!("Received a recovery phrase that does not open this file ({code}); waiting.");
                        json(request, 422, serde_json::json!({ "error": "wrong recovery phrase" }));
                    }
                    Op::Decrypt { .. } => {
                        json(request, 200, serde_json::json!({ "ok": true }));
                        return Ok(key);
                    }
                    Op::Encrypt => {
                        json(request, 200, serde_json::json!({ "ok": true }));
                        confirm(&code)?;
                        return Ok(key);
                    }
                }
            }
            _ => respond(request, 404, "text/plain", "not found", false),
        }
    }
}
