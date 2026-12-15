//! tear models of Sidenote's API, one test per area, each driving the real router on an
//! in-memory database. Run from this crate: `tear test Cargo.toml --runs 500`, or one
//! area with `--test <id>`. After changing Sidenote's own code, touch this file: tear
//! rebuilds only when this crate's sources change.

mod access;
mod catalog;
mod context;
mod entries;
mod harness;

fn main() {
    let tests: Vec<Box<dyn tear_host::ErasedTest>> = vec![Box::new(entries::EntriesTest), Box::new(context::ContextTest), Box::new(access::AccessTest), Box::new(catalog::CatalogTest)];
    if let Err(err) = tear_host::serve_tests(tests) {
        eprintln!("sidenote host error: {err}");
        std::process::exit(1);
    }
}
