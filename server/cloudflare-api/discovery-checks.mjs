import assert from 'node:assert/strict';
import fixture from './discovery-ranking.json' with {type:'json'};

export async function verifyDiscovery({run, request, account, query}) {
  await run('Channel discovery eligibility, privacy and retained joins', async () => {
    const owner = await account(), peer = await account(), third = await account(), viewer = await account();
    const api = async (user, path, method = 'GET', body, status = 200) =>
      (await request(method, path, {token:user.token, body, status})).body;
    const {channel} = await api(owner, '/channels', 'POST', {channel_name:'SpaceLess Rust'}, 201);
    const id = channel.channel_id, path = '/channels/' + id, settings = path + '/discovery';
    const pref = '/discovery/preferences', people = '/discovery/people', feed = '/discovery/feed';
    const detail = '/discovery/channels/' + id;
    const config = {enabled:true,topics:['Công nghệ'],tags:['Rust','rust']};
    const draft = {...config,enabled:false,topics:['Âm nhạc','Công nghệ','Trò chơi']};
    await api(owner,settings,'PUT',draft);
    const saved = await api(owner,settings);
    assert.equal(saved.channel_id,id);
    assert.equal(saved.enabled,false);
    assert.ok(saved.reasons.includes('Thêm mô tả'));
    assert.deepEqual(new Set(saved.topics),new Set(draft.topics));
    assert.deepEqual(saved.tags,['rust']);
    await api(owner, path, 'PATCH', {join_mode:'PUBLIC_LINK',description:'Rust GPUI'});
    const join = user => api(user, '/channel-links/' + channel.invite_code + '/join', 'POST');
    await join(peer);
    const [suggestion] = (await api(owner,people)).items;
    assert.equal(suggestion.id,peer.id);
    assert.equal(suggestion.username,peer.username);
    assert.equal(suggestion.avatar_url,null);
    await api(peer,pref,'PUT',{topics:['Công nghệ']});
    const privateUser = await api(peer,pref,'PUT',{suggest_me:false});
    assert.deepEqual(privateUser.topics,config.topics);
    assert.deepEqual((await api(owner,people)).items,[]);
    await api(owner,'/friends/requests','POST',{target_user_id:peer.id,from_discovery:true},409);
    assert.equal((await api(peer,people)).items.length,1);
    const hidePeer = '/discovery/hidden/people/'+owner.id;
    await api(peer,hidePeer,'PUT');
    assert.deepEqual((await api(peer,people)).items,[]);
    await api(peer,hidePeer,'DELETE');
    await api(peer,'/friends/requests','POST',{target_user_id:owner.id,from_discovery:true},201);
    assert.deepEqual((await api(peer,people)).items,[]);
    assert.equal((await query('SELECT count(*) FROM discovery_daily WHERE channel_id=$1',[id])).rows[0].count,'0');
    await api(owner,settings,'PUT',config,409);
    await join(third);
    await api(owner,settings,'PUT',config,409);
    assert.deepEqual((await api(owner,settings)).topics,saved.topics);
    await query("UPDATE channels SET created_at=now()-interval '25 hours' WHERE id=$1",[id]);
    await api(peer,settings,'PUT',config,403);
    const published = await api(owner,settings,'PUT',config);
    assert.equal(published.enabled,true);
    assert.deepEqual(published.tags,['rust']);
    assert.deepEqual(published.topics,config.topics);
    assert.deepEqual(await api(owner,settings),published);
    for (const restricted of [true,false]) {
      const room = await api(owner,path+'/rooms','POST',{
        room_name:restricted?'Nhóm riêng':'Công khai',type:'TEXT',
        is_private:restricted,member_ids:restricted?[peer.id]:[],
      },201);
      const route='/rooms/'+room.room_id;
      const message={client_id:'discovery_message_001',content:'Test'};
      await api(owner,route+'/messages','POST',message,[200,201]);
      await api(peer,route+'/read-state','PUT',{last_read_sequence:'1'},[200,204]);
      if (!restricted) {
        await query(`INSERT INTO messages(id,room_id,sender_id,client_id,sequence,content)
          SELECT 8200000000000000000+n,$1,$2,'repeat-'||n,n,'Test'
          FROM generate_series(2,100) n`,[room.room_id,owner.id]);
        const total=await query('SELECT count(*) FROM messages WHERE room_id=$1 AND sender_id=$2',[room.room_id,owner.id]);
        assert.equal(total.rows[0].count,'100');
      }
      const events=await query('SELECT user_id FROM discovery_daily WHERE channel_id=$1 AND active',[id]);
      assert.equal(events.rowCount,restricted?0:2);
    }
    const {items:[card]} = await api(viewer,feed);
    assert.equal(card.active,2);
    assert.equal(card.id,id);
    const {generation} = card;
    for (const pair of [[viewer.id,owner.id],[owner.id,viewer.id]]) {
      await query('INSERT INTO user_blocks(blocker_id,blocked_id) VALUES($1,$2)',pair);
      assert.deepEqual((await api(viewer,feed)).items,[]);
      await api(viewer,detail+'/join','POST',{generation},404);
      await query('DELETE FROM user_blocks WHERE blocker_id=$1 AND blocked_id=$2',pair);
    }
    await api(viewer,'/discovery/events','POST',{shown:[{channel_id:id,generation}]});
    const hidden='/discovery/hidden/channels/'+id;
    await api(viewer,hidden,'PUT');
    assert.deepEqual((await api(viewer,feed)).items,[]);
    await api(viewer,hidden,'DELETE');
    const preview = await api(viewer,detail);
    assert.equal(preview.members,3);
    assert(!('invite_code' in preview));
    await api(viewer,detail+'/join','POST',{generation:generation+1},409);
    await api(viewer,detail+'/join','POST',{generation});
    assert.equal((await query('SELECT via_feed FROM discovery_daily WHERE user_id=$1',[viewer.id])).rows[0].via_feed,true);
    await query("UPDATE discovery_daily SET day=day-10,joined=joined-interval '10 days',shown=shown-interval '10 days' WHERE user_id=$1",[viewer.id]);
    for (const day of [0,1,7,8]) {
      await query("UPDATE discovery_daily SET active=false WHERE user_id=$1",[viewer.id]);
      await query(`INSERT INTO discovery_daily(user_id,channel_id,day,active)
        SELECT user_id,channel_id,day+$2::int,true FROM discovery_daily WHERE user_id=$1 AND via_feed
        ON CONFLICT(user_id,channel_id,day) DO UPDATE SET active=true`,[viewer.id,day]);
      const {rows:[metric]} = await query('SELECT * FROM discovery_retention');
      assert.equal(Number(metric.exposed),1);
      assert.equal(Number(metric.returned),Number(day===1 || day===7));
    }
    await api(owner,path+'/members/'+viewer.id,'DELETE',undefined,[200,204]);
    await api(viewer,detail+'/join','POST',{generation},404);
    assert.deepEqual((await api(viewer,feed)).items,[]);
    assert.equal((await api(peer,people)).items[0].id,third.id);
    await api(owner,path,'PATCH',{join_mode:'PRIVATE'});
    assert.deepEqual((await api(peer,people)).items,[]);
    assert.equal((await api(owner,settings)).enabled,false);
    const familiar = new Set();
    for (let i = 0; i < 12; i++) {
      const {channel:c} = await api(owner,'/channels','POST',{channel_name:'Discovery '+i},201);
      const url = '/channels/'+c.channel_id;
      await api(owner,url,'PATCH',{join_mode:'PUBLIC_LINK',description:'Discovery test'});
      await query("UPDATE channels SET created_at=now()-interval '25 hours' WHERE id=$1",[c.channel_id]);
      for (const member of [peer,third]) await api(member,'/channel-links/'+c.invite_code+'/join','POST');
      const topics = i < 9 ? config.topics : ['Âm nhạc'];
      if (i < 9) familiar.add(c.channel_id);
      await api(owner,url+'/discovery','PUT',{enabled:true,topics});
    }
    const oldest = [...familiar][0];
    const publish = '/channels/'+oldest+'/discovery';
    await query("UPDATE channel_discovery SET first_listed=now()-interval '40 days' WHERE channel_id=$1",[oldest]);
    await api(owner,publish,'PUT',{enabled:false});
    await api(owner,publish,'PUT',config);
    const firstListing=await query("SELECT first_listed < now()-interval '39 days' AS preserved FROM channel_discovery WHERE channel_id=$1",[oldest]);
    assert.equal(firstListing.rows[0].preserved,true,'Re-publishing must preserve the first listing');
    const cold = await api(viewer,feed);
    assert.equal(cold.items.filter(item=>item.reason==='Đa dạng chủ đề').length,3);
    await api(viewer,pref,'PUT',{topics:config.topics});
    const first = await api(viewer,feed), next = await api(viewer,feed+'?offset=10&cursor='+first.cursor);
    assert.equal(first.items.filter(item=>familiar.has(item.id)).length,8);
    assert.equal(first.more,true);
    assert.equal(next.more,false);
    assert.equal(new Set([...first.items,...next.items].map(item=>item.id)).size,12);
    const ids = [...first.items, ...next.items].map(item=>item.id)
      .sort((a,b)=>BigInt(a)>BigInt(b)?-1:1);
    for (const [i,card] of fixture.cards.entries()) {
      await query(`UPDATE channel_discovery SET topics=$2,tags=$3,
        history_start=now()-$4::int*interval '1 day',
        first_listed=now()-interval '40 days'+$5::int*interval '1 hour' WHERE channel_id=$1`,
        [ids[i],card.topics,card.tags,card.history_days,card.listed]);
      for(const [days,n] of [[0,card.active],[7,card.prev]]) {
        await query(`INSERT INTO discovery_daily(user_id,channel_id,day,active)
          SELECT member,$1,(now() AT TIME ZONE 'UTC')::date-$2::int,true FROM unnest($3::bigint[]) AS member`,
          [ids[i],days,[peer.id,third.id].slice(0,n)]);
      }
    }
    await api(viewer,pref,'PUT',{topics:fixture.topics});
    const popular = '/discovery/popular';
    const extra = await account();
    assert.equal((await api(extra,pref)).topics,null);
    await api(extra,pref,'PUT',{topics:[],suggest_me:false});
    assert.deepEqual((await api(extra,pref)).topics,[]);
    assert.deepEqual((await api(extra,popular)).items,[]);
    const code=(await query('SELECT invite_code FROM channels WHERE id=$1',[ids[5]])).rows[0].invite_code;
    await api(extra,'/channel-links/'+code+'/join','POST');
    const matched=await api(viewer,popular);
    assert.deepEqual(matched.items.map(item=>item.id),[ids[5],...ids.slice(0,5)]);
    assert.deepEqual(matched.items.map(item=>item.members),[4,3,3,3,3,3]);
    assert.equal((await api(extra,pref)).suggest_me,false);
    await api(extra,'/channels/'+ids[5]+'/members/me','DELETE',undefined,[200,204]);
    console.log('Interest matches sorted by member count, skip and privacy persisted');
    const page = await api(viewer,feed);
    const at = (offset,who=viewer,status=200) => api(who,feed+'?cursor='+page.cursor+'&offset='+offset,'GET',undefined,status);
    const order = items=>items.map(item=>ids.indexOf(item.id));
    assert.deepEqual(order(page.items),fixture.order.slice(0,10));
    assert.equal(page.items.filter(i=>i.reason==='Hợp sở thích').length,6);
    assert.deepEqual(order((await at(10)).items),fixture.order.slice(10));
    console.log('Wasm matches native ranking fixture',fixture.order.join(','));
    await at(10,peer,409);
    await query("INSERT INTO discovery_daily(user_id,channel_id,active) VALUES($1,$2,true)",[owner.id,ids[9]]);
    assert.deepEqual(order((await at(10)).items),fixture.order.slice(10));
    assert.deepEqual(order((await at(0)).items),fixture.order.slice(0,10));
    await api(viewer,'/discovery/hidden/channels/'+ids[9],'PUT');
    assert.deepEqual(order((await at(10)).items),[10]);
    await api(viewer,'/discovery/hidden/channels/'+ids[9],'DELETE');
    await api(owner,'/channels/'+ids[10]+'/discovery','PUT',{enabled:false});
    assert.deepEqual(order((await at(10)).items),[9]);
    await api(viewer,pref,'PUT',{topics:['Nghệ thuật']});
    await at(10,viewer,409);
    await api(viewer,pref,'PUT',{topics:fixture.topics});
    const activity = async ()=>(await query('SELECT * FROM discovery_activity_counts($1)',[ids[8]])).rows[0];
    assert.deepEqual(await activity(),{recent:'2',previous:'2'});
    const link=(await query('SELECT invite_code FROM channels WHERE id=$1',[ids[8]])).rows[0].invite_code;
    const joinPath='/channel-links/'+link+'/join';
    await api(viewer,joinPath,'POST');
    await api(peer,'/channels/'+ids[8]+'/members/me','DELETE',undefined,[200,204]);
    assert.deepEqual(await activity(),{recent:'1',previous:'1'});
    assert.equal((await api(peer,'/discovery/channels/'+ids[8])).active,1);
    await query("UPDATE discovery_daily SET day=day-2,joined=joined-interval '2 days' WHERE channel_id=$1 AND user_id=$2",[ids[8],viewer.id]);
    await api(viewer,'/channels/'+ids[8]+'/members/me','DELETE',undefined,[200,204]);
    await api(viewer,joinPath,'POST');
    const signals=async()=>(await query('SELECT age,points FROM discovery_signals($1) WHERE channel_id=$2 ORDER BY age DESC',[viewer.id,ids[8]])).rows;
    assert.deepEqual(await signals(),[{age:2,points:4}]);
    await query("UPDATE discovery_daily SET day=day-28 WHERE channel_id=$1 AND user_id=$2 AND day<(now() AT TIME ZONE 'UTC')::date",[ids[8],viewer.id]);
    assert.deepEqual(await signals(),[{age:0,points:4}]);
    console.log('Cursor rights, membership counts and 30-day join deduplication passed');
    await query(`WITH created AS (
      INSERT INTO channels(id,creator_id,name,description,join_mode,invite_code,created_at)
      SELECT n,$1,'Load '||n,'Test','PUBLIC_LINK','fixture-'||n,now()-interval '2 days'
      FROM generate_series(8100000000000000000,8100000000000000500) n RETURNING id)
      INSERT INTO channel_members(channel_id,user_id,role_id)
      SELECT id,member,CASE WHEN member=$1 THEN 1 ELSE 3 END FROM created CROSS JOIN unnest($2::bigint[]) member`,
      [owner.id,[owner.id,peer.id,third.id]]);
    await query(`INSERT INTO channel_discovery(channel_id,enabled,topics,tags,first_listed)
      SELECT id,true,ARRAY['Âm nhạc'],'{}',now() FROM channels WHERE id BETWEEN 8100000000000000000 AND 8100000000000000500`);
    const large=await api(viewer,feed);
    assert(ids.slice(0,6).every(id=>large.items.some(i=>i.id===id)));
    const stored=await query("UPDATE discovery_pages SET created_at=now()-interval '31 minutes' WHERE id=$1 RETURNING cardinality(ids) AS size",[large.cursor]);
    assert(stored.rows[0].size>500);
    await api(viewer,feed+'?offset=10&cursor='+large.cursor,'GET',undefined,409);
    console.log('Older matches retained among',stored.rows[0].size,'candidates, expired cursor rejected');
    console.log('100 messages from one sender and one other reader counted as',card.active,'people');

  });
}
