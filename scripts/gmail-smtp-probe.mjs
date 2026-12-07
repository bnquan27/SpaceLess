import tls from 'node:tls';
let input = '';
for await (const chunk of process.stdin) input += chunk;
const credential = JSON.parse(input);
input = '';
const socket = tls.connect({host:'smtp.gmail.com',port:465,servername:'smtp.gmail.com',rejectUnauthorized:true});
socket.setTimeout(15000,()=>socket.destroy(new Error('SMTP_TIMEOUT')));
let buffer='', stage=0, done=false;
function fail(reason = "connection closed") {if(done)return;done=true;console.error(`SMTP stage=${stage}; reason=${reason}`);console.error('Gmail SMTP check failed. Check network, 2-Step Verification and App Password. No email was sent.');socket.destroy();process.exitCode=1;}
socket.on('error',error=>fail(error.code || 'network error'));
socket.on('data',chunk=>{
  buffer += chunk.toString('utf8');
  let end;
  while ((end=buffer.indexOf('\r\n'))>=0) {
    const line=buffer.slice(0,end);buffer=buffer.slice(end+2);
    if(!/^\d{3} /.test(line))continue;
    const code=Number(line.slice(0,3));
    if(stage===0 && code===220){stage=1;socket.write('EHLO localhost\r\n');}
    else if(stage===1 && code===250){stage=2;socket.write('AUTH LOGIN\r\n');}
    else if(stage===2 && code===334){stage=3;socket.write(Buffer.from(credential.username).toString('base64')+'\r\n');}
    else if(stage===3 && code===334){stage=4;socket.write(Buffer.from(credential.password).toString('base64')+'\r\n');credential.password='';}
    else if(stage===4 && code===235){stage=5;done=true;console.log('Gmail TLS certificate and SMTP authentication OK. No email was sent.');socket.end('QUIT\r\n');}
    else if(code>=400){const enhanced=line.match(/^\d{3} (\d\.\d\.\d+)/)?.[1] || '';const reason=['BadCredentials','ApplicationSpecificPasswordRequired','InvalidSecondFactor','AccountDisabled','WebLoginRequired'].find(value=>line.includes(value)) || '';fail(`SMTP ${code} ${enhanced} ${reason}`.trim());return;}
  }
});
socket.on('close',()=>{if(!done)fail();});
