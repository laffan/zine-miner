//! The native shell is deliberately thin: everything the app does lives in the
//! web frontend so the same code runs as a website. Rust contributes the three
//! things a browser can't do — fetch any page regardless of CORS (`http`),
//! show the system save panel (`dialog`), and write the PDF it picks (`fs`).

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .run(tauri::generate_context!())
        .expect("error while running Zine Miner");
}
