use std::net::SocketAddr;
use std::path::PathBuf;

use anyhow::Context;
use clap::{Parser, Subcommand};
use sidenote::db::Db;
use sidenote::{AppState, admin, app};

#[derive(Parser)]
#[command(name = "sidenote", about = "A space I share with my agents")]
struct Cli {
    /// Holds sidenote.db and files/.
    #[arg(long, env = "SIDENOTE_DATA_DIR", default_value = "./data", global = true)]
    data_dir: PathBuf,
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Run the server.
    Serve {
        #[arg(long, env = "SIDENOTE_BIND", default_value = "127.0.0.1:3000")]
        bind: SocketAddr,
        /// Trust CF-Connecting-IP for rate limiting. Only set this behind the tunnel.
        #[arg(long, env = "SIDENOTE_BEHIND_TUNNEL")]
        behind_tunnel: bool,
        /// An HTTP proxy into the private network the ticket printer is on, such as
        /// http://tailscale:1055. Only the printer uses it.
        #[arg(long, env = "SIDENOTE_PRINTER_PROXY")]
        printer_proxy: Option<String>,
    },
    /// Create the owner key on a new install and print it once.
    Init,
    /// Manage the owner key.
    Owner {
        #[command(subcommand)]
        command: OwnerCommand,
    },
    /// Snapshot the database and copy the files folder into a new folder under DIR.
    Backup { dir: PathBuf },
}

#[derive(Subcommand)]
enum OwnerCommand {
    /// Replace the owner key. The old key stops working immediately.
    Rekey,
}

fn main() -> anyhow::Result<()> {
    let cli = Cli::parse();
    std::fs::create_dir_all(&cli.data_dir).with_context(|| format!("creating {}", cli.data_dir.display()))?;
    let db = Db::open(&cli.data_dir.join("sidenote.db"))?;

    match cli.command {
        Command::Serve { bind, behind_tunnel, printer_proxy } => {
            // Compose passes an unset variable as an empty one.
            let printer = sidenote::printer::Client::new(printer_proxy.as_deref().filter(|p| !p.is_empty()))
                .context("SIDENOTE_PRINTER_PROXY must be an http:// address")?;
            serve(db, cli.data_dir, bind, behind_tunnel, printer)
        }
        Command::Init => {
            let key = admin::init(&db)?;
            println!("Your owner key, shown once. Store it now; you sign in to the web app with it.\n\n  {key}\n");
            println!("Add agents from the web app, or with POST /api/v1/agents and this key.");
            Ok(())
        }
        Command::Owner { command: OwnerCommand::Rekey } => {
            let key = admin::rekey_owner(&db)?;
            println!("New owner key (the old one no longer works):\n  {key}");
            Ok(())
        }
        Command::Backup { dir } => {
            let target = admin::backup(&db, &cli.data_dir, &dir)?;
            println!("{}", target.display());
            Ok(())
        }
    }
}

#[tokio::main]
async fn serve(db: Db, data_dir: PathBuf, bind: SocketAddr, behind_tunnel: bool, printer: sidenote::printer::Client) -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info,tower_http=info".into()),
        )
        .init();
    let listener = tokio::net::TcpListener::bind(bind).await?;
    tracing::info!(%bind, behind_tunnel, "sidenote listening");
    let state = AppState::new(db, behind_tunnel).with_data_dir(data_dir).with_printer(printer);
    let _scheduler = sidenote::scheduler::spawn(state.clone());
    let live = state.live.clone();
    axum::serve(listener, app(state).into_make_service_with_connect_info::<SocketAddr>())
        .with_graceful_shutdown(async move {
            let _ = tokio::signal::ctrl_c().await;
            // Open live streams never end on their own; end them so shutdown can finish.
            live.close();
        })
        .await?;
    Ok(())
}
