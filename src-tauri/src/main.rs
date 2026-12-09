// Sin consola en Windows en el build de release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    pdefinitive_lib::run()
}
