// Versionsnummer aus package.json (einzige Quelle, wie bei der Electron-Version)
fn main() {
    let pkg = std::fs::read_to_string("../../package.json").expect("package.json");
    let v = pkg.split("\"version\"").nth(1).and_then(|r| r.split('"').nth(1)).expect("version");
    println!("cargo:rustc-env=SWAPLINE_VERSION={v}");
    println!("cargo:rerun-if-changed=../../package.json");
    tauri_build::build()
}
