import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BrowserSession, parseAction } from './browser-session.mjs';

function fixture() {
  let now = 1_000, alarm = null, next = 0;
  const db = new Map(), active = new Set(), closed = [];
  const storage = {
    get: key => structuredClone(db.get(key)),
    put: (key, value) => db.set(key, structuredClone(value)),
    delete: key => db.delete(key),
    setAlarm: at => { alarm = at; },
    deleteAlarm: () => { alarm = null; },
  };
  const binding = {
    limits: () => ({ allowedBrowserAcquisitions: 1, activeSessions: [], maxConcurrentSessions: 3 }),
    acquire({ guardrails, keepAlive }) {
      assert.ok(['example.com','html.duckduckgo.com'].includes(guardrails.allowedDomains[0]));
      assert.equal(keepAlive, 120_000);
      assert.equal(active.size, 0);
      const sessionId = String(++next);
      active.add(sessionId);
      return { sessionId };
    },
    getSession: id => active.has(id) ? { sessionId: id } : null,
    closeSession(id) {
      active.delete(id);
      closed.push(id);
      return { status: 'closed' };
    },
  };
  const create = () => new BrowserSession(storage, binding, async (id,cmd) => ({
    message:JSON.stringify({title:id,text:'article',items:[],sources:[{url:'https://example.com/',text:id,title:id}]}),
    location:{url:cmd.url.href,y:0},
  }), () => now);
  return { create, binding, active, closed, advance: ms => now += ms, alarm: () => alarm };
}

const open = { action: 'open', value: 'https://example.com/' };
const close = { action: 'close' };

test('reuse survives restart, resets two idle minutes and expires even without a new request', async () => {
  const f = fixture(), agent = f.create();
  assert.equal((await agent.run(open)).status, 200);
  assert.equal(f.alarm(), 121_000);
  f.advance(119_999);
  f.binding.limits = () => ({allowedBrowserAcquisitions:0});
  const next = f.create();
  assert.equal((await next.run({...open,step:{action:'read',y:0}})).status, 200);
  assert.equal(f.alarm(), 240_999);
  f.advance(119_999);
  await next.alarm();
  assert.deepEqual([...f.active], ['1']);
  assert.equal((await agent.run(open)).headers.get('X-Mochi-Cache'), 'hit');
  f.advance(1);
  await f.create().alarm();
  assert.deepEqual(f.closed, ['1']);
  assert.equal(f.alarm(), null);
});

test('late alarms, lost sessions and domain changes cannot reuse the wrong browser', async () => {
  const f = fixture(), agent = f.create();
  await agent.run(open);
  f.advance(120_000);
  await agent.run({...open,refresh:true});
  assert.deepEqual([...f.active], ['2']);
  f.active.clear();
  await agent.run({...open,refresh:true});
  assert.deepEqual([...f.active], ['3']);
  await agent.run({action:'search',value:'Mars'});
  assert.deepEqual([...f.active], ['4']);
  assert.equal((await agent.run(close)).status, 200);
  assert.deepEqual(f.closed, ['1','3','4']);
  assert.equal(f.alarm(), null);
  assert.equal((await agent.run({action:'read'})).status, 409);
  assert.equal((await agent.run({action:'view'})).status, 400);
});

test('overlapping requests and an alarm cannot interrupt an in-flight operation or start a second one', async () => {
  const f = fixture(), agent = f.create();
  const gate = Promise.withResolvers(), started = Promise.withResolvers();
  agent.execute = async id => {
    started.resolve();
    await gate.promise;
    return { message: id };
  };
  const first = agent.run(open);
  await started.promise;
  assert.equal((await agent.run({...open,value:'https://example.com/other'})).status, 429);
  f.advance(125_000);
  await agent.alarm();
  assert.deepEqual([...f.active], ['1']);
  gate.resolve();
  assert.equal((await first).status, 200);
  assert.deepEqual([...f.active], ['1']);
  assert.equal(f.alarm(), 246_000);
});

test('failures trigger immediate cleanup', async () => {
  const f = fixture(), agent = f.create();
  agent.execute = () => { throw Error('timeout'); };
  assert.equal((await agent.run(open)).status, 503);
  assert.deepEqual(f.closed, ['1']);
  assert.equal(f.alarm(), null);
});

test('failed or pending close blocks reuse until cleanup succeeds, including after restart', async () => {
  const f = fixture(), agent = f.create();
  const end = f.binding.closeSession;
  f.binding.closeSession = () => { throw Error('offline'); };
  await agent.run(open);
  f.advance(120_000);
  assert.ok(f.alarm());
  assert.equal((await f.create().run(open)).status, 503);
  f.binding.closeSession = () => ({status:'closing'});
  assert.equal((await f.create().run(open)).status, 429);
  assert.deepEqual([...f.active], ['1']);
  f.binding.closeSession = end;
  await f.create().alarm();
  await agent.run({...open,refresh:true});
  await agent.run(close);
  assert.deepEqual(f.closed, ['1','2']);
});

test('provider throttling does not leave a reservation', async () => {
  const f = fixture(), agent = f.create();
  const limits = f.binding.limits;
  f.binding.limits = () => ({ ...limits(), allowedBrowserAcquisitions: 0 });
  assert.equal((await agent.run(open)).status, 429);
  assert.equal(f.alarm(), null);
  f.binding.limits = limits;
  const acquire = f.binding.acquire;
  f.binding.acquire = () => { throw Object.assign(new Error('limit'), { status: 429 }); };
  assert.equal((await agent.run(open)).status, 429);
  assert.equal(f.alarm(), null);
  f.binding.acquire = acquire;
  assert.equal((await agent.run(open)).status, 200);
  assert.equal(f.active.size, 1);
});

test('invalid follow-ups cannot act on an unverified target', () => {
  const expected = {ref:'ef70ccef-0', role:'INPUT', label:'Search'};
  const step = {action:'type', value:'abc', y:600, expected};
  assert.deepEqual(parseAction({...open,step}).step,step);
  assert.equal(parseAction({...open,step:{action:'click',y:0,target:'body > a'}}),null);
  assert.equal(parseAction({...open,step:{...step,y:-1}}),null);
  assert.equal(parseAction({...open,step:{action:'type',value:'abc'}}),null);
  assert.equal(parseAction({...open,step:{action:'eval'}}),null);
});

test('only explicit, bounded actions and public HTTPS addresses reach the browser', () => {
  for (const value of ['http://example.org','file:///etc','https://localhost','https://127.1','https://[::1]','https://a.local','https://u:p@example.org','https://example.org:3000','https://*.example.org']) {
    assert.equal(parseAction({action:'open',value}), null);
  }
  assert.equal(parseAction({action:'eval'}), null);
  assert.equal(parseAction({action:'click',target:'body > a'}), null);
  assert.equal(parseAction({action:'search',value:'a'.repeat(4097)}), null);
  assert.equal(parseAction(open).url.hostname, 'example.com');
});

test('research accepts bounded DuckDuckGo lookups and one validated HTTPS page', async () => {
  const images = {action:'research', imageQuery:'red panda', count:2};
  assert.equal(parseAction(images).count,2);
  assert.equal(parseAction({action:'research',value:'news'}).url.hostname,'html.duckduckgo.com');
  assert.equal(parseAction({...open,research:true,capture:true}).url.hostname,'example.com');
  for(const invalid of [{...images,count:6},{...images,count:-1},{...images,count:1.5},
      {...images,imageQuery:' '},{...images,capture:true},{action:'research'},
      {...open,research:true,step:{action:'read',y:0}},{...open,research:true,value:'https://localhost'}]) {
    assert.equal(parseAction(invalid),null);
  }
  const f=fixture(), agent=f.create();
  const acquire=f.binding.acquire;
  f.binding.acquire=({guardrails,keepAlive})=>{
    assert.ok(guardrails.allowedDomains.includes('duckduckgo.com'));
    assert.ok(!guardrails.allowedDomains.includes('*'));
    return acquire({guardrails:{allowedDomains:['example.com']},keepAlive});
  };
  agent.execute=async()=>({error:{code:'IMAGES_UNAVAILABLE',message:'Không tìm được ảnh.'}});
  assert.equal((await agent.run(images)).status,422);
  assert.deepEqual(f.closed,['1']);
});

test('search returns answer text with its source, excluding ads and unsafe links', async () => {
  const { searchResults } = await import('./research.mjs');
  const row = (href, text) => ({querySelector: selector => selector === 'h2 a' ?
    {href,innerText:'Red pandas'} : {innerText:text}});
  const page = {locator(selector) {
    assert.equal(selector,'.result:not(.result--ad)');
    return {
      first: () => ({waitFor:async()=>{}}),
      evaluateAll: fn => fn([
        row('https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fpanda','Lives in the Eastern Himalayas.'),
        row('https://example.com/',' '),
        row('http://example.org/','Insecure'),
      ]),
    };
  }};
  assert.deepEqual(await searchResults(page),[
    {title:'Red pandas',url:'https://example.org/panda',text:'Lives in the Eastern Himalayas.'},
  ]);
});

test('normalizes Vietnamese search keys, shares results across devices and isolates users', async () => {
  const f = fixture(), agent = f.create(), other = fixture().create();
  const request = {action:'search', value:'  GẤU   đỏ '};
  const one = await agent.run(request);
  const two = await agent.run({action:'research',value:'gấu đỏ'.normalize('NFD')});
  assert.equal(one.headers.get('X-Mochi-Cache'),'miss');
  assert.equal(two.headers.get('X-Mochi-Cache'),'hit');
  assert.deepEqual((await two.json()).sources,JSON.parse((await one.json()).message).sources);
  assert.equal((await agent.run({...request,value:'gau do'})).headers.get('X-Mochi-Cache'),'miss');
  assert.deepEqual([...f.active],['1']);
  assert.equal((await other.run(request)).headers.get('X-Mochi-Cache'),'miss');
});

test('singleflight joins equivalent requests and shares errors without caching failures', async () => {
  const f=fixture(), agent=f.create(), gate=Promise.withResolvers();
  const request={action:'search',value:'Earth'};
  const execute=agent.execute;
  agent.execute=async()=>{await gate.promise;throw Error('failed')};
  const first=agent.run(request);
  const second=agent.run({...request,value:'EARTH'});
  assert.equal((await agent.run({...request,value:'Mars'})).status,429);
  gate.resolve();
  for(const r of await Promise.all([first,second]))assert.equal(r.status,503);
  agent.execute=execute;
  const [direct,share]=await Promise.all([agent.run(request),agent.run({action:'research',value:'earth'})]);
  assert.equal(share.headers.get('X-Mochi-Cache'),'joined');
  assert.deepEqual((await share.json()).sources,JSON.parse((await direct.json()).message).sources);
  assert.deepEqual(f.closed,['1']);
  assert.deepEqual([...f.active],['2']);
});

test('TTL is absolute, refresh replaces cached data, actions never use cached snapshots',async()=>{
  const f=fixture(), agent=f.create();
  for(const [value,minutes] of [['giá vàng',1],['USD/VND',1],['thời tiết Huế',5],['tin tức',5],['red panda',30],['lịch sử Việt Nam',1440]]){
    const cmd={action:'search',value};
    assert.equal((await agent.run(cmd)).headers.get('X-Mochi-Cache'),'miss');
    f.advance(minutes*60000-1);
    assert.equal((await agent.run(cmd)).headers.get('X-Mochi-Cache'),'hit');
    f.advance(1);
    assert.equal((await agent.run(cmd)).headers.get('X-Mochi-Cache'),'miss');
  }
  await agent.run(open);
  const fresh=await agent.run({...open,refresh:true});
  assert.equal(fresh.headers.get('X-Mochi-Cache'),'refresh');
  f.advance(3599999);
  const cached=await agent.run(open);
  assert.equal(cached.headers.get('X-Mochi-Cache'),'hit');
  assert.deepEqual(await cached.json(),await fresh.json());
  f.advance(1);
  assert.equal((await agent.run(open)).headers.get('X-Mochi-Cache'),'miss');
  for(const step of [{action:'read',y:0},{action:'type',value:'private',expected:{ref:'11223344-0',role:'INPUT',label:'Box'},y:0}]){
    assert.equal((await agent.run({...open,step})).headers.get('X-Mochi-Cache'),'bypass');
  }
  assert.equal((await agent.run({...open,value:open.value+'?token=private'})).headers.get('X-Mochi-Cache'),'bypass');
});

test('LRU honors entry and byte budgets, evicts expired items, never retains oversized entries',async()=>{
  const {SourceCache}=await import('./source-cache.mjs');
  const c=new SourceCache();
  for(let i=0;i<100;i++)c.put(String(i),{text:'x'},0,60000);
  c.get('0',1);
  c.put('100',{text:'new'},2,60000);
  assert.ok(c.get('0',3));
  assert.equal(c.get('1',3),undefined);
  assert.equal(c.get('0',60000),undefined);
  c.put('a',{text:'猫'.repeat(360000)},60001,60000);
  c.put('b',{text:'猫'.repeat(360000)},60001,60000);
  assert.equal(c.get('a',60002),undefined);
  c.put('too big',{text:'x'.repeat(2097152)},60002,60000);
  assert.equal(c.get('too big',60003),undefined);
  assert.ok(c.get('b',60003));
});

test('a refresh replaces earlier data only on success and never extends an old TTL', async () => {
  const f = fixture(), agent = f.create();
  const request = { action:'search', value:'Thời tiết Đà Nẵng' };
  const original = await (await agent.run(request)).json();
  const execute = agent.execute;
  agent.execute = async () => ({error:{code:'NO_SOURCES'}});
  assert.equal((await agent.run({...request,refresh:true})).status,422);
  assert.deepEqual(await (await agent.run(request)).json(), original);
  agent.execute = execute;
  const refreshed = await (await agent.run({...request, refresh:true})).json();
  assert.notDeepEqual(original, refreshed);
  f.advance(299999);
  assert.deepEqual(await (await agent.run(request)).json(), refreshed);
  f.advance(1);
  assert.equal((await agent.run(request)).headers.get('X-Mochi-Cache'),'miss');
  assert.equal((await agent.run({...request,refresh:'false'})).status,400);
});

test('RAM-only photo lookups retain preview metadata for 30 minutes, never screenshot or JPEG data', async () => {
  const f = fixture(), agent = f.create();
  const request = {action:'research',imageQuery:'vườn hoa',count:1};
  const previews = [{src:'https://external-content.duckduckgo.com/iu/?u=pic',title:'flowers'}];
  const acquire = f.binding.acquire;
  f.binding.acquire = args => acquire({...args,guardrails:{allowedDomains:['example.com']}});
  const seen = [];
  agent.execute = async (id,cmd) => {
    seen.push(cmd.previews);
    return {photos:[{title:'flowers',data:'only-this-request-'+id}],previews:cmd.previews ? undefined : previews};
  };
  const [a,b] = await Promise.all([agent.run(request),agent.run(request)]);
  assert.deepEqual(await a.json(),await b.json());
  f.advance(1799999);
  const next = await (await agent.run(request)).json();
  assert.equal(next.photos[0].data,'only-this-request-2');
  assert.equal(next.previews,undefined);
  f.advance(1);
  await agent.run(request);
  assert.deepEqual(seen,[undefined,previews,undefined]);
});

test('RAM-only restart, no reads for private URL parameters or bad input',async()=>{
  const f=fixture(), agent=f.create();
  await agent.run(open);
  assert.equal((await f.create().run(open)).headers.get('X-Mochi-Cache'),'miss');
  assert.equal((await agent.run({...open,value:'https://example.com/access?code=opaque'})).headers.get('X-Mochi-Cache'),'bypass');
  assert.equal((await agent.run({...open,step:{action:'click',y:0}})).status,400);
  assert.equal((await agent.run({...open,capture:true,research:true})).headers.get('X-Mochi-Cache'),'miss');
  assert.deepEqual([...f.active],['1']);
});

test('a direct answer joining a research request has the same shape as a later hit',async()=>{
  const f=fixture(),agent=f.create(),execute=agent.execute;
  agent.execute=async(id,cmd)=>({...await execute(id,cmd),photos:[]});
  const value='pandas';
  const [delivery,voice]=await Promise.all([agent.run({action:'research',value}),agent.run({action:'search',value})]);
  assert.equal(voice.headers.get('X-Mochi-Cache'),'joined');
  assert.ok((await delivery.json()).sources.length);
  const hit=await agent.run({action:'search',value});
  assert.deepEqual(await voice.json(),await hit.json());
  assert.deepEqual([...f.active],['1']);
});
