use std::{io, time::Duration};

use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::windows::named_pipe::{ClientOptions, NamedPipeServer, ServerOptions},
    sync::mpsc::UnboundedSender,
};
use windows::{
    Win32::{
        System::Threading::CreateMutexW,
        UI::WindowsAndMessaging::{ASFW_ANY, AllowSetForegroundWindow},
    },
    core::w,
};

const PIPE_BUSY: i32 = 231;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Link {
    Focus,
    Forgot,
    Reset(String),
    Invite(String),
}

pub fn valid_token(token: &str) -> bool {
    token.len() == 64 && token.bytes().all(|byte| byte.is_ascii_hexdigit())
}

pub fn parse(value: &str) -> Option<Link> {
    if value == "spacelessapp://auth/return" {
        return Some(Link::Focus);
    }
    if matches!(
        value,
        "spacelessapp://forgot-password" | "spacelessmembers://forgot-password"
    ) {
        return Some(Link::Forgot);
    }
    if let Some(token) = value
        .strip_prefix("spacelessapp://reset-password/")
        .or_else(|| value.strip_prefix("spacelessmembers://reset-password/"))
    {
        return Some(Link::Reset(if valid_token(token) {
            token.into()
        } else {
            String::new()
        }));
    }
    let code = value.strip_prefix("spacelessapp://invite/")?;
    ((1..=256).contains(&code.len())
        && code
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-')))
    .then(|| Link::Invite(code.into()))
}

fn pipe_name() -> String {
    format!(
        r"\\.\pipe\spaceless-{}",
        std::env::var("USERNAME").unwrap_or_default()
    )
}

async fn hand_over(name: &str, argument: &str) -> bool {
    for _ in 0..40 {
        match ClientOptions::new().open(name) {
            Ok(mut pipe) => {
                let _ = unsafe { AllowSetForegroundWindow(ASFW_ANY) };
                return pipe.write_all(argument.as_bytes()).await.is_ok();
            }
            Err(error) if error.raw_os_error() == Some(PIPE_BUSY) => {
                tokio::time::sleep(Duration::from_millis(50)).await
            }
            Err(_) => return false,
        }
    }
    false
}

async fn listen(name: String, sender: UnboundedSender<Link>) -> io::Result<()> {
    let server = ServerOptions::new()
        .first_pipe_instance(true)
        .create(&name)?;
    tokio::spawn(serve(name, server, sender));
    Ok(())
}

pub async fn claim(argument: &str, sender: UnboundedSender<Link>) -> bool {
    let name = pipe_name();
    if hand_over(&name, argument).await {
        return false;
    }
    listen(name.clone(), sender).await.is_ok() || !hand_over(&name, argument).await
}

async fn serve(
    name: String,
    mut server: NamedPipeServer,
    sender: UnboundedSender<Link>,
) -> io::Result<()> {
    loop {
        server.connect().await?;
        let mut client = std::mem::replace(&mut server, ServerOptions::new().create(&name)?);
        let mut bytes = Vec::new();
        let _ = tokio::time::timeout(
            Duration::from_secs(2),
            (&mut client).take(1024).read_to_end(&mut bytes),
        )
        .await;
        let link = std::str::from_utf8(&bytes).ok().and_then(parse);
        if sender.send(link.unwrap_or(Link::Focus)).is_err() {
            return Ok(());
        }
    }
}

pub fn hold_installer() {
    let _ = unsafe { CreateMutexW(None, false, w!("SpaceLessDesktop")) };
}

pub fn register_if_missing() {
    let missing = match windows_registry::CLASSES_ROOT.open(r"spacelessapp\shell\open\command") {
        Ok(key) => key.get_string("").is_ok_and(|command| stale(&command)),
        Err(error) => error.code().0 == 0x80070002u32 as i32,
    };
    if !missing {
        return;
    }
    let Ok(executable) = std::env::current_exe() else {
        return;
    };
    let _ = (|| -> windows_registry::Result<()> {
        let key = windows_registry::CURRENT_USER.create(r"Software\Classes\spacelessapp")?;
        key.set_string("", "URL:SpaceLess")?;
        key.set_string("URL Protocol", "")?;
        key.create(r"shell\open\command")?
            .set_string("", format!("\"{}\" \"%1\"", executable.display()))
    })();
}

fn stale(command: &str) -> bool {
    let Some((executable, arguments)) = command
        .strip_prefix('"')
        .and_then(|value| value.split_once('"'))
    else {
        return false;
    };
    let path = std::path::Path::new(executable);
    arguments.trim() == "\"%1\"" && path.is_absolute() && matches!(path.try_exists(), Ok(false))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn links_accept_only_fixed_routes() {
        let token = "ab".repeat(32);
        assert_eq!(parse("spacelessapp://auth/return"), Some(Link::Focus));
        for scheme in ["spacelessapp", "spacelessmembers"] {
            assert_eq!(
                parse(&format!("{scheme}://forgot-password")),
                Some(Link::Forgot)
            );
            assert_eq!(
                parse(&format!("{scheme}://forgot-password?token=bad")),
                None
            );
            assert_eq!(
                parse(&format!("{scheme}://reset-password/{token}")),
                Some(Link::Reset(token.clone()))
            );
        }
        for broken in ["", &format!("{token}?x=1"), &"g".repeat(64)] {
            assert_eq!(
                parse(&format!("spacelessapp://reset-password/{broken}")),
                Some(Link::Reset(String::new()))
            );
        }
        assert_eq!(
            parse("spacelessapp://invite/abc_123-XYZ"),
            Some(Link::Invite("abc_123-XYZ".into()))
        );
        for value in [
            "spacelessapp://auth/return?code=secret",
            "spacelessapp://auth/return/",
            "https://auth/return",
            &format!("https://reset-password/{token}"),
            "spacelessapp://invite/",
            "spacelessapp://invite/abc/extra",
            "spacelessapp://invite/abc?join=true",
            "spacelessapp://invite/%61bc",
            "spacelessmembers://invite/abc",
            &format!("spacelessapp://invite/{}", "a".repeat(257)),
        ] {
            assert_eq!(parse(value), None, "{value}");
        }
    }

    #[test]
    fn a_second_launch_hands_its_link_to_the_first() {
        crate::net::block_on(async {
            let name = format!(r"\\.\pipe\spaceless-test-{}", std::process::id());
            assert!(!hand_over(&name, "").await);
            let (sender, mut links) = tokio::sync::mpsc::unbounded_channel();
            listen(name.clone(), sender.clone()).await.unwrap();
            assert!(listen(name.clone(), sender).await.is_err());
            for (argument, link) in [
                ("spacelessapp://invite/abc", Link::Invite("abc".into())),
                ("spacelessmembers://forgot-password", Link::Forgot),
                ("", Link::Focus),
                ("--unknown", Link::Focus),
            ] {
                assert!(hand_over(&name, argument).await);
                assert_eq!(links.recv().await, Some(link));
            }
        });
    }

    #[test]
    fn registration_preserves_live_and_unrecognized_handlers() {
        let executable = std::env::current_exe().unwrap();
        let missing = executable.with_file_name("spaceless-missing.exe");
        assert!(!stale(&format!("\"{}\" \"%1\"", executable.display())));
        assert!(stale(&format!("\"{}\" \"%1\"", missing.display())));
        assert!(!stale("\"relative.exe\" \"%1\""));
        assert!(!stale(&format!(
            "\"{}\" --unknown \"%1\"",
            missing.display()
        )));
    }
}
