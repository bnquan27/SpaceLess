// Local SMTP sink: receives real SMTP delivery, never sends email to the Internet.
import { createServer as smtpServer } from 'node:net';
import { createServer as httpServer } from 'node:http';
const messages = [];
function accept(raw) {
  const split = raw.indexOf('\r\n\r\n');
  const headers = raw.slice(0, split).replace(/\r\n[ \t]+/g, ' ');
  let body = raw.slice(split + 4);
  if (/content-transfer-encoding: base64/i.test(headers)) body = Buffer.from(body.replace(/\s/g,''),'base64').toString('utf8');
  else if (/content-transfer-encoding: quoted-printable/i.test(headers)) body = Buffer.from(body.replace(/=\r\n/g,'').replace(/=([0-9a-f]{2})/gi,(_,hex)=>String.fromCharCode(parseInt(hex,16))),'latin1').toString('utf8');
  else body = Buffer.from(body,'latin1').toString('utf8');
  const link = body.match(/https?:\/\/[^\s]+/)?.[0];
  messages.unshift({to:headers.match(/^To: (.+)$/mi)?.[1] || '',body,link,time:new Date().toISOString()});
  messages.splice(50);
}
const smtp = smtpServer(socket => {
  let buffer = '', data = false, mail = '';
  socket.setTimeout(60000,()=>socket.destroy());
  socket.on('error',()=>{});
  socket.write('220 localhost SpaceLess local test mailbox\r\n');
  socket.on('data',chunk => {
    buffer += chunk.toString('latin1');
    if (buffer.length + mail.length > 1024*1024) { socket.destroy(); return; }
    let newline;
    while ((newline = buffer.indexOf('\r\n')) >= 0) {
      const line = buffer.slice(0,newline); buffer = buffer.slice(newline+2);
      if (data) {
        if (line === '.') { accept(mail);mail='';data=false;socket.write('250 Stored locally\r\n'); }
        else mail += line.replace(/^\.\./,'.')+'\r\n';
      } else if (/^EHLO/i.test(line)) socket.write('250-localhost\r\n250 8BITMIME\r\n');
      else if (/^DATA$/i.test(line)) {data=true;socket.write('354 End with dot\r\n');}
      else if (/^QUIT$/i.test(line)) socket.end('221 Bye\r\n');
      else if (/^(MAIL FROM:|RCPT TO:|HELO|RSET|NOOP)/i.test(line)) socket.write('250 OK\r\n');
      else socket.write('502 Unsupported\r\n');
    }
  });
});
const http = httpServer((request,response) => {
  if (request.headers.host !== '127.0.0.1:18025' || (request.headers.origin && request.headers.origin !== 'http://127.0.0.1:18025')) {response.writeHead(403);response.end();return;}
  response.setHeader('Cache-Control','no-store');response.setHeader('X-Frame-Options','DENY');response.setHeader('Referrer-Policy','no-referrer');
  if(request.url === '/api/messages') {response.setHeader('Content-Type','application/json');response.end(JSON.stringify(messages));return;}
  const escape = value => String(value).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  response.setHeader('Content-Type','text/html; charset=utf-8');
  response.end(`<!doctype html><html lang="vi"><meta name="viewport" content="width=device-width"><title>Hộp thư local SpaceLess</title><body style="background:#15121d;color:#f4effa;font:16px system-ui;max-width:800px;margin:40px auto;padding:16px"><h1>Hộp thư local SpaceLess</h1><p>Chỉ nhận email kiểm thử trên máy này. Không gửi ra Gmail/Internet. Email lưu trong bộ nhớ và mất khi tắt hộp thư.</p><a style="color:#c8b2f1" href="/">Tải lại hộp thư</a>${messages.length ? messages.map(mail=>`<article style="border-top:1px solid #655775;margin-top:24px;padding-top:16px"><p>${escape(mail.to)} · ${escape(mail.time)}</p><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${escape(mail.body)}</pre>${mail.link && /^http:\/\/127\.0\.0\.1:1421\/reset-password#token=[a-f0-9]{64}$/.test(mail.link) ? `<a style="color:#c8b2f1" href="${escape(mail.link)}" rel="noreferrer">Đặt lại mật khẩu</a>` : ''}</article>`).join('') : '<p>Chưa có email. Gửi yêu cầu từ trang Quên mật khẩu rồi tải lại hộp thư.</p>'}</body></html>`);
});
smtp.listen(11025,'127.0.0.1');http.listen(18025,'127.0.0.1');
console.log('Local SMTP: 127.0.0.1:11025 | Inbox: http://127.0.0.1:18025');
for (const server of [smtp,http]) server.on('error',error=>{console.error(error.code);process.exitCode=1;smtp.close();http.close();});
