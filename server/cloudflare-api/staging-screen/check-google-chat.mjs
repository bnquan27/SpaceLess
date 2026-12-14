import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateKeyPair, SignJWT } from 'jose';
import { endpoint, googleChat } from './google-chat.mjs';

const {publicKey, privateKey} = await generateKeyPair('RS256');
const account = 'service-915584158406@gcp-sa-gsuiteaddons.iam.gserviceaccount.com';
const sign = (overrides = {}, key = privateKey) => new SignJWT({
  iss: 'https://accounts.google.com', aud: endpoint, email: account, email_verified: true,
  sub: 'test', exp: Math.floor(Date.now()/1000) + 300, ...overrides,
}).setProtectedHeader({alg:'RS256'}).setIssuedAt().sign(key);
const bearer = await sign();
const event = url => ({chat:{messagePayload:{message:{matchedUrl:{url}}}}});
function invoke(body, token = bearer, fetchPublic = assert.fail) {
  return googleChat(new Request(endpoint, {
    method: 'POST', headers: {Authorization: 'Bearer ' + token}, body: JSON.stringify(body),
  }), publicKey, fetchPublic);
}
async function card(url, fetchPublic) {
  const response = await invoke(event(url), bearer, fetchPublic);
  assert.equal(response.status, 200);
  const data = await response.json();
  const [item] = data.hostAppDataAction.chatDataAction.updateInlinePreviewAction.cardsV2;
  const action = item.card.sections[0].widgets[0].buttonList.buttons[0].onClick.openLink;
  assert.equal(action.url, url);
  return item.card.header;
}

test('rejects missing credentials, invalid signatures, wrong identity and expired tokens', async () => {
  const other = await generateKeyPair('RS256');
  for (const token of ['', await sign({}, other.privateKey), await sign({iss:'https://invalid.test'}),
    await sign({aud:endpoint + '/'}), await sign({email:'other@example.com'}),
    await sign({email_verified:false}), await sign({exp:1})]) {
    assert.equal((await invoke(event('https://github.com/org/repo'),token)).status, 401);
  }
});

test('ignores other triggers and unsupported URLs without fetching', async () => {
  for (const body of [{chat:{addedToSpacePayload:{}}}, {chat:{messagePayload:{message:{text:'https://github.com/'}}}},
    ...['http://github.com/a/b','https://notgithub.com/','https://youtube.com.example.org/',
    'https://name@facebook.com/','https://github.com:8080/org/repo','https://127.0.0.1/'].map(event)]) {
    assert.deepEqual(await (await invoke(body)).json(), {});
  }
});

test('YouTube only sends the video identifier to oEmbed', async () => {
  const value = await card('https://www.youtube.com/watch?v=M7lc1UVf-VE&t=42', async (url,options) => {
    assert.equal(options.redirect, 'error');
    assert.equal(new URL(url).origin, 'https://www.youtube.com');
    assert.equal(new URL(url).searchParams.get('url'), 'https://www.youtube.com/watch?v=M7lc1UVf-VE');
    return Response.json({title:'Example',author_name:'Channel'});
  });
  assert.equal(value.title,'Example');
});

test('GitHub repository metadata uses the public API without query parameters', async () => {
  const value = await card('https://github.com/owner/repo/issues/123?tab=test', async url => {
    assert.equal(url,'https://api.github.com/repos/owner/repo');
    return Response.json({description:'Example repository'});
  });
  assert.equal(value.subtitle,'Example repository');
});

test('Facebook uses local URL data and no external lookup', async () => {
  assert.equal((await card('https://www.facebook.com/SpaceLess/posts/42')).title,'Bài viết Facebook');
});

test('metadata failure keeps an actionable link', async () => {
  for (const lookup of [async()=>new Response(null,{status:403}),async()=>{throw Error()}, async()=>Response.json({description:'a'.repeat(150000)})]) {
    assert.equal((await card('https://github.com/owner/repo',lookup)).title,'owner/repo');
  }
});

test('malformed or oversized events fail before metadata lookup', async () => {
  for(const body of ['{', 'x'.repeat(1024*1024+1)]) {
    const response = await googleChat(new Request(endpoint,{method:'POST',headers:{Authorization:'Bearer '+bearer},body}),publicKey);
    assert.equal(response.status,400);
  }
});
