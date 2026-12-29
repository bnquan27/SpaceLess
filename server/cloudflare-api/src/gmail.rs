use base64::{Engine, engine::general_purpose::STANDARD};
use futures_util::future::{Either, select};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use worker::{Delay, Env, SecureTransport, Socket};

// Gmail credentials stay in Worker secrets, never in the desktop binary.
pub(crate) struct Gmail { username: String, password: String, reset_url: String }

impl Gmail {
    pub(crate) fn configured(env: &Env) -> Result<Self, ()> {
        let username = env.secret("GMAIL_USERNAME").map_err(|_| ())?.to_string();
        let password = env.secret("GMAIL_APP_PASSWORD").map_err(|_| ())?.to_string();
        if !email_address::EmailAddress::is_valid(&username) || !username.ends_with("@gmail.com")
            || username.chars().any(char::is_control) || password.len() != 16
            || !password.bytes().all(|c| c.is_ascii_alphabetic()) { return Err(()); }
        let reset_url=env.var("PASSWORD_RESET_URL").map(|value|value.to_string()).unwrap_or_else(|_|"https://spaceless.whgaming200.workers.dev/reset-password".into());
        let url=worker::Url::parse(&reset_url).map_err(|_|())?;
        if !(url.scheme()=="https" || url.scheme()=="http"&&url.host_str()==Some("127.0.0.1")) || url.host_str().is_none() || !url.username().is_empty() || url.password().is_some() || url.query().is_some() || url.fragment().is_some() {return Err(());}
        Ok(Self { username, password, reset_url })
    }

    pub(crate) async fn send_reset(self, email: String, username: String, token: String, desktop_return: Option<String>) {
        let link = format!("{}#token={token}{}", self.reset_url, desktop_return.unwrap_or_default());
        let body = format!("Xin chào {username},\n\nBạn đã yêu cầu đặt lại mật khẩu SpaceLess. Mở liên kết sau và chọn Mở SpaceLess để đặt mật khẩu mới:\n\n{link}\n\nLiên kết có hiệu lực 15 phút và chỉ dùng một lần. Nếu không yêu cầu, bạn có thể bỏ qua email này.\n");
        let result = self.send(&email, "Đặt lại mật khẩu SpaceLess", &body).await;
        if result.is_err() { worker::console_warn!("Password reset email delivery failed; no credentials or recipient logged."); }
    }

    pub(crate) async fn send_otp(&self, email: &str, code: &str) -> Result<(), ()> {
        let body = format!("Mã xác thực đăng ký SpaceLess của bạn là {code}.\n\nMã có hiệu lực 5 phút và chỉ dùng một lần. Không chia sẻ mã này với bất kỳ ai. Nếu bạn không đăng ký SpaceLess, hãy bỏ qua thư này.");
        self.send(email, "Xác thực email đăng ký SpaceLess", &body).await
    }

    async fn send(&self, email: &str, subject: &str, body: &str) -> Result<(), ()> {
        let socket = Socket::builder().secure_transport(SecureTransport::On).connect("smtp.gmail.com", 465).map_err(|_| ())?;
        let mut io = BufReader::new(socket);
        let result = {
            let exchange = Box::pin(self.exchange(&mut io, email, subject, body));
            match select(exchange, Box::pin(Delay::from(Duration::from_secs(15)))).await {
                Either::Left((result, _)) => result,
                Either::Right(_) => Err(()),
            }
        };
        let _ = io.get_mut().close().await;
        result
    }

    async fn exchange(&self, io: &mut BufReader<Socket>, email: &str, subject: &str, body: &str) -> Result<(), ()> {
        response(io, 220).await?;
        command(io, "EHLO spaceless.app", 250).await?;
        let auth = STANDARD.encode(format!("\0{}\0{}", self.username, self.password));
        command(io, &format!("AUTH PLAIN {auth}"), 235).await?;
        command(io, &format!("MAIL FROM:<{}>", self.username), 250).await?;
        command(io, &format!("RCPT TO:<{email}>"), 250).await?;
        command(io, "DATA", 354).await?;
        let encoded = STANDARD.encode(body);
        let wrapped = encoded.as_bytes().chunks(76).map(|c| std::str::from_utf8(c).unwrap()).collect::<Vec<_>>().join("\r\n");
        let message = format!("From: SpaceLess <{}>\r\nTo: <{email}>\r\nSubject: =?UTF-8?B?{}?=\r\nDate: {}\r\nMessage-ID: <{}@spaceless.app>\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n{wrapped}\r\n.\r\n", self.username, STANDARD.encode(subject), chrono::Utc::now().to_rfc2822(), uuid::Uuid::new_v4());
        io.get_mut().write_all(message.as_bytes()).await.map_err(|_| ())?;
        response(io, 250).await?;
        // Acceptance after DATA is authoritative; a QUIT disconnect cannot undo delivery.
        let _ = command(io, "QUIT", 221).await;
        Ok(())
    }
}

async fn command(io: &mut BufReader<Socket>, text: &str, expected: u16) -> Result<(), ()> {
    io.get_mut().write_all(format!("{text}\r\n").as_bytes()).await.map_err(|_| ())?;
    response(io, expected).await
}

async fn response(io: &mut BufReader<Socket>, expected: u16) -> Result<(), ()> {
    for _ in 0..64 {
        let mut line = String::new();
        if io.read_line(&mut line).await.map_err(|_| ())? == 0 || line.len() > 4096 { return Err(()); }
        let (code, more) = response_line(&line)?;
        if code != expected { return Err(()); }
        if !more { return Ok(()); }
    }
    Err(())
}

fn response_line(line: &str) -> Result<(u16, bool), ()> {
    let bytes = line.as_bytes();
    if bytes.len() < 5 || !line.ends_with("\r\n") || !bytes[..3].iter().all(u8::is_ascii_digit) { return Err(()); }
    let more = match bytes[3] { b'-' => true, b' ' => false, _ => return Err(()) };
    Ok((line[..3].parse().map_err(|_| ())?, more))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parses_multiline_and_rejects_invalid_smtp_responses() {
        assert_eq!(response_line("250-smtp.gmail.com\r\n"), Ok((250, true)));
        assert_eq!(response_line("250 OK\r\n"), Ok((250, false)));
        assert_eq!(response_line("535 Authentication failed\r\n"), Ok((535, false)));
        for line in ["250 OK\n", "250", "abc OK\r\n", "250!bad\r\n"] { assert!(response_line(line).is_err()); }
    }
}
