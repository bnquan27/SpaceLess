import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { BrowserSession } from './browser-session.mjs';

const image = { action:'research', imageQuery:'panda', count:1 };
const text = { action:'search', value:'giá vàng' };
const jpeg = (n, size=12) => {
  const bytes = Buffer.alloc(size, n);
  bytes.set([255,216,255]);
  bytes.set([255,217], size-2);
  return bytes.toString('base64');
};
const state = response => response.headers.get('X-Mochi-Cache');

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = (query, ...args) => db.prepare(query).all(...args.map(v => v instanceof ArrayBuffer ? new Uint8Array(v) : v));
  let now = 0, calls = 0, browsers = 0, alarm, session;
  const storage = {
    sql:{exec:sql},
    transactionSync(fn) {
      db.exec('BEGIN');
      try { const value = fn(); db.exec('COMMIT'); return value; }
      catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    get: () => session,
    put: (_, value) => { session = value; },
    delete: () => { session = undefined; },
    setAlarm: at => { alarm = at; },
    deleteAlarm: () => { alarm = undefined; },
  };
  const binding = {
    limits: () => ({allowedBrowserAcquisitions:1, activeSessions:[], maxConcurrentSessions:1}),
    acquire: () => ({sessionId:String(++browsers)}),
    getSession: () => true,
    closeSession: () => ({status:'closed'}),
  };
  const options = {seed:1, size:12, prefix:'https://duckduckgo.com/i/'};
  const create = () => new BrowserSession(storage, binding, async (id,cmd) => {
    calls++;
    const previews = Array.from({length:cmd.count ?? 0}, (_,i) => ({src:options.prefix+i,title:'photo '+i}));
    const photos = cmd.cachedPhotos ?? previews.map(({title},i) => ({title,data:jpeg(options.seed+i,options.size)}));
    if (cmd.capture) photos.unshift({title:'capture',data:jpeg(99)});
    return {
      ...(cmd.cachedPage ?? (cmd.readPage === false ? {} : {
        message:JSON.stringify({title:String(calls),text:'x'.repeat(options.textSize ?? 5)}),location:{url:cmd.url.href},
      })),
      photos, previews:cmd.cachedPhotos ? undefined : previews,
    };
  }, () => now);
  return {create,sql,storage,binding,options,calls:()=>calls,alarm:()=>alarm,advance:ms=>now+=ms};
}

test('SQLite restores a cold L1 without extending the original lifetime', async t => {
  const f = fixture(t);
  const first = await f.create().run(text);
  f.advance(59_999);
  const afterRestart = f.create();
  const hit = await afterRestart.run(text);
  assert.equal(state(hit),'hit');
  assert.deepEqual(await hit.json(),await first.json());
  assert.equal(f.alarm(),60_000);
  f.advance(1);
  await afterRestart.alarm();
  assert.equal(f.alarm(),120_000);
  assert.equal(f.storage.get().id,'1');
  assert.equal(state(await afterRestart.run(text)),'miss');
  assert.equal(f.storage.get().id,'1');
  assert.equal(f.calls(),2);
  assert.equal(state(await fixture(t).create().run(text)),'miss');
});

test('public images survive restart, deduplicate, support subsets and expire without a browser', async t => {
  const f = fixture(t);
  const first = await f.create().run({...image,count:2});
  const other = await f.create().run({...image,imageQuery:'other'});
  assert.equal(f.sql('SELECT count(*) AS n FROM mochi_jpegs WHERE typeof(bytes) = \'blob\'')[0].n,2);
  const hit = await f.create().run(image);
  assert.equal(state(hit),'hit');
  assert.deepEqual((await hit.json()).photos, (await first.json()).photos.slice(0,1));
  f.options.seed = 3;
  assert.equal(state(await f.create().run({...image,refresh:true})),'refresh');
  assert.equal(f.sql('SELECT count(*) AS n FROM mochi_jpegs')[0].n,2);
  assert.deepEqual(await (await f.create().run({...image,imageQuery:'other'})).json(),await other.json());
  f.advance(1_800_000);
  await f.create().alarm();
  assert.equal(f.sql('SELECT count(*) AS n FROM mochi_jpegs')[0].n,0);
  assert.equal(f.alarm(),undefined);
  assert.equal(f.calls(),3);
});

test('screenshots, private actions and unsuitable JPEGs never persist',async t=>{
  const f = fixture(t);
  await f.create().run({...image,action:'open',research:true,capture:true,value:'https://example.com/'});
  assert.deepEqual(f.sql('SELECT bytes FROM mochi_jpegs').map(r=>Buffer.from(r.bytes).toString('base64')),[jpeg(1)]);
  await f.create().run({...image,imageQuery:'token=secret'});
  await f.create().run({...image,action:'open',research:true,value:'https://example.com/?token=x',imageQuery:'other'});
  f.options.size = 800_001;
  await f.create().run({...image,imageQuery:'big'});
  f.options.size = 12;
  f.options.seed = 2;
  f.options.prefix = 'https://example.org/';
  await f.create().run({...image,imageQuery:'unknown'});
  assert.equal(f.sql('SELECT count(*) AS n FROM mochi_jpegs')[0].n,1);
  assert.equal(f.sql("SELECT count(*) AS n FROM mochi_sources WHERE key LIKE '%secret%' OR key LIKE '%other%'")[0].n,0);
});

test('LRU respects entry count, text budget and JPEG budget separately',async t=>{
  const f = fixture(t), agent = f.create();
  const query = i=>({...text,value:'page '+i});
  for(let i=0;i<200;i++) await agent.run(query(i));
  await agent.run(query(0));
  await agent.run(query(200));
  assert.equal(state(await f.create().run(query(0))),'hit');
  assert.equal(state(await f.create().run(query(1))),'miss');
  assert.equal(f.sql('SELECT count(*) AS n FROM mochi_sources')[0].n,200);
  f.options.textSize = 750_000;
  for(let i=201;i<204;i++) await agent.run(query(i));
  assert.equal(state(await f.create().run(query(201))),'miss');
  assert.equal(f.sql('SELECT count(*) AS n FROM mochi_sources')[0].n,2);
  f.options.size = 800_000;
  for(let i=0;i<11;i++) {
    f.options.seed = i;
    await agent.run({...image,imageQuery:'picture '+i});
  }
  assert.equal(f.sql('SELECT count(*) AS n FROM mochi_jpegs')[0].n,10);
  assert.equal(state(await f.create().run(query(201))),'hit');
  assert.equal(state(await f.create().run({...image,imageQuery:'picture 0'})),'miss');
});

test('an expired page refresh reuses only the unexpired images and keeps their deadline', async t => {
  const f = fixture(t);
  const request = {...image,value:text.value};
  const first = await (await f.create().run(request)).json();
  f.advance(60_000);
  f.options.seed = 2;
  const partial = await f.create().run(request);
  assert.equal(state(partial),'partial');
  const next = await partial.json();
  assert.notDeepEqual(next.sources,first.sources);
  assert.deepEqual(next.photos,first.photos);
  f.advance(1_740_000);
  assert.equal(state(await f.create().run(image)),'miss');
});

test('a pending browser close takes priority over expiration',async t=>{
  const f = fixture(t);
  f.binding.closeSession = () => ({status:'pending'});
  await f.create().run(text);
  assert.equal((await f.create().run({action:'close'})).status,429);
  assert.equal(f.alarm(),2_000);
  f.binding.closeSession = () => ({status:'closed'});
  f.advance(2_000);
  await f.create().alarm();
  assert.equal(f.alarm(),60_000);
});
