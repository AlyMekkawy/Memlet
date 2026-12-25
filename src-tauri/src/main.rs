#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use memlet_lib::ai::speakers::{FLAG, serve};

fn main() {
    let asked: Vec<String> = std::env::args().skip(1).collect();
    if asked.first().is_some_and(|first| first == FLAG) {
        std::process::exit(serve(&asked[1..]));
    }
    memlet_lib::run()
}
