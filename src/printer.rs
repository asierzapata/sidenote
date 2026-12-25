//! The ticket printer's service: a small HTTP API that queues and prints. This is only the
//! client. What it says about itself in errors never includes the token or the address,
//! because errors reach logs and, for some of them, an entry.

use std::time::Duration;

use reqwest::{Method, StatusCode};
use serde_json::Value;

const TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Clone)]
pub struct Client {
    http: reqwest::Client,
}

/// Where a printer is and how to be let in.
#[derive(Clone)]
pub struct Connection {
    pub address: String,
    pub token: String,
}

/// Why a ticket wasn't taken.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Refusal {
    /// The computer or the service is off, or busy. Worth trying again.
    Unreachable(String),
    /// Too many tickets this hour. Worth trying again much later.
    Busy(String),
    /// The address or the token is wrong: only I can fix it.
    NeedsOwner(String),
    /// It understood the ticket and won't print it. Trying again changes nothing.
    Rejected(String),
}

impl Refusal {
    pub fn message(&self) -> &str {
        match self {
            Refusal::Unreachable(m) | Refusal::Busy(m) | Refusal::NeedsOwner(m) | Refusal::Rejected(m) => m,
        }
    }
}

const WRONG_ADDRESS: &str = "The address doesn't answer like the ticket printer. Check it in Connections.";
const WRONG_TOKEN: &str = "The printer refused the token. Enter a new one in Connections.";

impl Client {
    /// `proxy` is an HTTP proxy into the private network the printer is on. Only this client
    /// uses it. Without one it connects directly, whatever proxy the environment names.
    pub fn new(proxy: Option<&str>) -> anyhow::Result<Client> {
        Self::with_timeout(proxy, TIMEOUT)
    }

    pub fn with_timeout(proxy: Option<&str>, timeout: Duration) -> anyhow::Result<Client> {
        let builder = reqwest::Client::builder().timeout(timeout).redirect(reqwest::redirect::Policy::none());
        let builder = match proxy {
            Some(url) => builder.proxy(reqwest::Proxy::all(url)?),
            None => builder.no_proxy(),
        };
        Ok(Client { http: builder.build()? })
    }

    async fn request(
        &self,
        method: Method,
        address: &str,
        path: &str,
        token: Option<&str>,
        ticket: Option<(&str, &str)>,
    ) -> Result<(StatusCode, Value), Refusal> {
        let mut req = self.http.request(method, format!("{address}{path}"));
        if let Some(token) = token {
            req = req.bearer_auth(token);
        }
        if let Some((key, body)) = ticket {
            req = req.header("idempotency-key", key).header("content-type", "application/json").body(body.to_string());
        }
        let unreachable = |e: reqwest::Error| {
            Refusal::Unreachable(if e.is_timeout() {
                "The printer's computer didn't answer in time.".into()
            } else {
                "Couldn't reach the printer's computer. It may be off or offline.".into()
            })
        };
        let mut res = req.send().await.map_err(unreachable)?;
        let status = res.status();
        // Answers are a few hundred bytes; a wrong address could send anything.
        let mut bytes = Vec::new();
        while let Some(chunk) = res.chunk().await.map_err(unreachable)? {
            bytes.extend_from_slice(&chunk);
            if bytes.len() > 256 * 1024 {
                return Err(Refusal::NeedsOwner(WRONG_ADDRESS.into()));
            }
        }
        let body: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        let said = |fallback: &str| {
            let text = body["error"].as_str().unwrap_or(fallback).replace(token.unwrap_or("\0"), "…");
            text.chars().take(300).collect::<String>()
        };
        match status.as_u16() {
            200..=299 => Ok((status, body)),
            401 | 403 => Err(Refusal::NeedsOwner(WRONG_TOKEN.into())),
            429 => Err(Refusal::Busy("The printer has had too many tickets this hour.".into())),
            408 | 500..=599 => Err(Refusal::Unreachable(format!("The printer's computer answered with an error ({}).", status.as_u16()))),
            409 => Err(Refusal::Rejected("The printer already has a different ticket for this.".into())),
            400 | 413 | 422 => Err(Refusal::Rejected(format!("The printer refused the ticket: {}", said("no reason given")))),
            _ => Err(Refusal::NeedsOwner(WRONG_ADDRESS.into())),
        }
    }

    /// Queues a ticket and returns the service's id for it. The same `key` and `body` can be
    /// sent again safely: the service prints it once.
    pub async fn print(&self, to: &Connection, key: &str, body: &str) -> Result<String, Refusal> {
        let (_, job) = self.request(Method::POST, &to.address, "/v1/tickets", Some(&to.token), Some((key, body))).await?;
        match &job["id"] {
            Value::String(id) => Ok(id.clone()),
            Value::Number(id) => Ok(id.to_string()),
            _ => Err(Refusal::NeedsOwner(WRONG_ADDRESS.into())),
        }
    }

    /// Whether Sidenote is let in, and what the printer says about itself. Prints nothing.
    pub async fn check(&self, to: &Connection) -> Result<String, Refusal> {
        let (_, health) = self.request(Method::GET, &to.address, "/healthz", None, None).await?;
        let Some(printer) = health["printer"].as_str() else {
            return Err(Refusal::NeedsOwner(WRONG_ADDRESS.into()));
        };
        // The health check needs no token, so ask for something that does.
        let (_, tickets) = self.request(Method::GET, &to.address, "/v1/tickets", Some(&to.token), None).await?;
        if !tickets["tickets"].is_array() {
            return Err(Refusal::NeedsOwner(WRONG_ADDRESS.into()));
        }
        Ok(match printer {
            "ready" | "printing" => "Connected. The printer is ready.",
            "no_paper" => "Connected, but the printer is out of paper. Tickets wait until it has some.",
            "cover_open" => "Connected, but the printer's cover is open. Tickets wait until it's closed.",
            "disconnected" => "Connected, but the printer is off or unplugged. Tickets wait until it's back.",
            _ => "Connected, but the printer isn't responding. Tickets wait until it does.",
        }
        .to_string())
    }
}

/// An address as it's stored: `http://host:port`, nothing after it.
pub fn address(raw: &str) -> Result<String, &'static str> {
    const MESSAGE: &str = "address must be like http://printer.example:4180";
    let raw = raw.trim();
    let url = reqwest::Url::parse(raw).map_err(|_| MESSAGE)?;
    let plain = url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
        && url.path() == "/";
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none_or(str::is_empty) || !plain || raw.len() > 300 {
        return Err(MESSAGE);
    }
    Ok(url.as_str().trim_end_matches('/').to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses_are_an_origin_and_nothing_else() {
        assert_eq!(address(" http://mac.tail.ts.net:4180/ ").unwrap(), "http://mac.tail.ts.net:4180");
        for bad in ["", "mac:4180", "ftp://mac", "http://", "http://u:p@mac", "http://mac/v1", "http://mac?x=1", "http://mac/#a"] {
            assert!(address(bad).is_err(), "{bad}");
        }
    }
}
