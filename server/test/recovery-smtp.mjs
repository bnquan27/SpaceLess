import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const base = process.env.RECOVERY_API || 'http://127.0.0.1:18080/api/v1';
const inbox = process.env.RECOVERY_INBOX || 'http://127.0.0.1:18025';
for (const origin of [base,inbox]) assert.equal(new URL(origin).hostname,'127.0.0.1','Use local test services only');
async function request(path,body,token) {
  const response = await fetch(base+path,{method:body ? 'POST' : 'GET',headers:{'Content-Type':'application/json',...(token ? {Authorization:`Bearer ${token}`} : {})},body:body ? JSON.stringify(body) : undefined});
  return {status:response.status,data:response.status === 204 ? null : await response.json()};
}
const suffix = randomUUID().replaceAll('-','').slice(0,10);
const username = `recovery_${suffix}`, email = `${username}@example.test`;
const password = `Original-${randomUUID()}`, replacement = `Updated-${randomUUID()}`;
assert.equal((await request('/auth/register',{username,email,password,full_name:'Kiểm thử khôi phục',date_of_birth:'1990-01-01',phone:'+84900000009'})).status,201);
const session = await request('/auth/login',{username,password});assert.equal(session.status,200);
const known = await request('/auth/forgot-password',{email});assert.equal(known.status,200);
const unknown = await request('/auth/forgot-password',{email:`unknown_${suffix}@example.test`});assert.equal(unknown.status,200);assert.deepEqual(known.data,unknown.data);
let mail;
for(let attempt=0;attempt<50;attempt++) {
  const response = await fetch(`${inbox}/api/messages`);
  assert.equal(response.status,200);
  mail = (await response.json()).find(item=>item.to.includes(email));
  if(mail) break;
  await delay(200);
}
assert(mail?.link,'SMTP email must actually reach the local inbox');
const url = new URL(mail.link);assert.equal(url.pathname,'/reset-password');assert.equal(url.search,'');
const token = new URLSearchParams(url.hash.slice(1)).get('token');assert.match(token,/^[a-f0-9]{64}$/);
assert.equal((await request('/auth/reset-password',{token,new_password:'short'})).status,400);
assert.equal((await request('/auth/reset-password',{token,new_password:replacement})).status,204);
assert.equal((await request('/auth/login',{username,password})).status,401);
assert.equal((await request('/users/me',undefined,session.data.access_token)).status,401);
assert.equal((await request('/auth/reset-password',{token,new_password:password})).status,400);
const next = await request('/auth/login',{username,password:replacement});assert.equal(next.status,200);
await request('/auth/logout',{},next.data.access_token);
console.log(JSON.stringify({smtpDelivery:true,neutralResponse:true,fragmentLink:true,passwordValidation:true,reset:true,oldPasswordRejected:true,oldSessionRevoked:true,singleUse:true,newLogin:true}));
