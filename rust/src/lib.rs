//! Core shared by the browser and the server. No filesystem, keys, network,
//! wall clock or random source lives inside this module.
pub mod arcade;
pub mod audio;
pub mod bats;
pub mod board_ui;
pub mod field;
pub mod game;
pub mod league;
pub mod pixels;
pub mod receipt;
pub mod rooms;
pub mod rules;
use serde_json::{json, Value};

fn dispatch(action: &str, input: Value) -> Result<Value, String> {
    match action.split('.').next() {
        Some("board") => board_ui::dispatch(action, input),
        Some("field") => field::dispatch(action, input),
        Some("rooms") => rooms::dispatch(action, input),
        Some("receipt") if action == "receipt.verify" => receipt::verify(&input),
        Some("rules") => rules::dispatch(action, input),
        Some("audio") => audio::dispatch(action, input),
        Some("bats") => bats::dispatch(action, input),
        Some("league") => league::dispatch(action, input),
        Some("arcade") => arcade::dispatch(action, input),
        Some("game") => game::dispatch(action, input),
        _ => Err("Unknown operation.".into()),
    }
}

pub fn execute(input: &[u8]) -> Vec<u8> {
    let result = serde_json::from_slice::<(String, Value)>(input)
        .map_err(|_| "Malformed request.".to_string())
        .and_then(|(op, data)| dispatch(&op, data));
    let reply = match result {
        Ok(value) => json!([true, value]),
        Err(message) => json!([false, message]),
    };
    serde_json::to_vec(&reply).expect("JSON value")
}

// A synchronous two-buffer ABI. Rust owns the buffers. JS copies the input
// immediately after reserve and reads the reply before the next invocation.
// No caller-provided pointer is ever dereferenced by Rust.
#[cfg(target_arch = "wasm32")]
mod bridge {
    use std::cell::RefCell;
    thread_local! {
        static REQUEST: RefCell<Vec<u8>> = const {RefCell::new(Vec::new())};
        static REPLY: RefCell<Vec<u8>> = const {RefCell::new(Vec::new())};
    }
    #[no_mangle]
    pub extern "C" fn reserve(size: usize) -> *mut u8 {
        if size == 0 || size > 32 * 1024 * 1024 {
            return std::ptr::null_mut();
        }
        REQUEST.with_borrow_mut(|bytes| {
            bytes.resize(size, 0);
            bytes.as_mut_ptr()
        })
    }
    #[no_mangle]
    pub extern "C" fn run() -> usize {
        let response = REQUEST.with_borrow(|bytes| super::execute(bytes));
        let size = response.len();
        REPLY.set(response);
        size
    }
    #[no_mangle]
    pub extern "C" fn reply() -> *const u8 {
        REPLY.with_borrow(|bytes| bytes.as_ptr())
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn invalid_command_returns_an_error_instead_of_trapping() {
        for input in ["{}", "not json", r#"["missing",null]"#] {
            let v: serde_json::Value =
                serde_json::from_slice(&super::execute(input.as_bytes())).unwrap();
            assert_eq!(v[0], false);
        }
    }
}
