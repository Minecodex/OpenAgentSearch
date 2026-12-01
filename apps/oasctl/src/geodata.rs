use super::*;
#[derive(Subcommand)]
pub enum Action {
    /// Download and atomically publish public country, place and administrative data.
    Update {
        #[arg(long)]
        version: Option<String>,
    },
    /// Import a verified UTF-8 JSONL or GeoNames TSV dataset through the running API Pod.
    Import {
        #[arg(long)]
        file: PathBuf,
        #[arg(long)]
        version: String,
        #[arg(long)]
        source: String,
        #[arg(long)]
        sha256: String,
    },
}
pub fn execute(cli: &Cli, action: &Action) -> Result<()> {
    match action {
        Action::Update { version } => {
            let mut command = cli.kubectl();
            command.args([
                "exec",
                &format!("deployment/{}-api", cli.release),
                "--",
                "/app/oas-server",
                "geo-update",
            ]);
            if let Some(version) = version {
                command.arg(version);
            }
            run(&mut command)
        }
        Action::Import {
            file,
            version,
            source,
            sha256,
        } => {
            if sha256.len() != 64 || !sha256.chars().all(|c| c.is_ascii_hexdigit()) {
                bail!("sha256 must be a 64-digit SHA-256 digest");
            }
            let input = std::fs::File::open(file).context("could not open geodata input")?;
            run(cli
                .kubectl()
                .args([
                    "exec",
                    "-i",
                    &format!("deployment/{}-api", cli.release),
                    "--",
                    "/app/oas-server",
                    "geo-import",
                    version,
                    source,
                    sha256,
                ])
                .stdin(std::process::Stdio::from(input)))
        }
    }
}
