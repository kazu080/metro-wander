import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createNetwork, findRoute, LINES } from '../js/network.mjs';
import { initialState, applyAction, getHistory, eligibleStations, validateState, uniformIndex, randomHex } from '../js/game.mjs';
import { parseConfig, invitation, readInvitation } from '../js/sync.mjs';
const stations = JSON.parse(readFileSync(new URL('../data/stations.json',import.meta.url))).stations;
const network = createNetwork(stations);
const action = (state,type,fields={})=>({type,expectedRevision:state.revision,eventId:randomHex(),...fields});
const apply = (s,t,f)=>applyAction(s,action(s,t,f),stations);
test('144 distinct official stations; nine lines and exact numbering ranges',()=>{
  assert.equal(stations.length,144);assert.equal(new Set(stations.map(s=>s.name)).size,144);assert.equal(new Set(stations.map(s=>s.id)).size,144);
  const expected={G:19,M:25,Mb:3,H:22,T:23,C:20,Y:24,Z:14,N:19,F:16};
  for(const [prefix,count] of Object.entries(expected))assert.equal(stations.flatMap(s=>s.numbers).filter(n=>n.match(/^[A-Za-z]+/)[0]===prefix).length,count);
  for(const s of stations){assert.ok(s.kana);assert.ok(s.source.startsWith('https://www.tokyometro.jp/station/'));assert.ok(s.addresses.length);assert.ok(s.addresses.every(a=>/^(東京都|千葉県|埼玉県)/.test(a)&&!a.includes('駅事務室')));}
  assert.equal(stations.find(s=>s.id==='meguro').addresses[0],'東京都品川区上大崎4-2-1');
});
test('all graph vertices and edges belong to Tokyo Metro; all stations are reachable',()=>{
  for(const n of network.nodes.values())assert.ok(LINES[n.line]);
  const visited=new Set(),queue=[network.atStation.get('roppongi-itchome')[0]];
  while(queue.length){const key=queue.shift();if(visited.has(key))continue;visited.add(key);for(const e of network.graph.get(key)){assert.ok(e.minutes>0);if(e.type==='ride')assert.equal(network.nodes.get(key).line,network.nodes.get(e.to).line);queue.push(e.to);}}
  assert.equal(visited.size,network.nodes.size);
  for(const s of stations)assert.ok(network.atStation.get(s.id).some(k=>visited.has(k)));
  assert.ok(![...network.nodes].some(([key])=>/kawaguchi|ogawamachi|nippori\|/.test(key)&&!key.startsWith('nishi-nippori')));
});
test('representative boundary trips stay within Metro and have consistent totals',()=>{
  for(const from of ['wakoshi','kita-ayase','nishi-funabashi','honancho','meguro','akabane-iwabuchi','oshiage','nakano','yoyogi-uehara','naka-meguro']){
    for(const to of ['roppongi-itchome','shibuya','asakusa','shin-kiba','ogikubo','honancho','kita-ayase']){
      const r=findRoute(network,from,to);assert.equal(r.minutes,r.rideMinutes+r.walkMinutes+r.waitMinutes);
      assert.equal(r.transfers,Math.max(0,r.steps.filter(s=>s.type==='ride').length-1));
      assert.ok(r.steps.every(s=>s.type==='transfer'||s.line in LINES));
      for(const step of r.steps.filter(s=>s.type==='ride')){const seq=network.services.get(step.service).sequence.map(k=>network.nodes.get(k).stationId);const indexes=step.stops.map(s=>seq.indexOf(s));assert.ok(indexes.every((x,i)=>!i||Math.abs(x-indexes[i-1])===1));assert.ok(indexes.every((x,i)=>i<2||(x-indexes[i-1])===(indexes[i-1]-indexes[i-2])));}
    }
  }
});
test('Marunouchi branch follows Nakano-sakaue; Honancho to Ikebukuro can run through',()=>{
  const r=findRoute(network,'ogikubo','honancho');assert.ok(r.steps.some(s=>s.type==='transfer'&&s.from==='nakano-sakaue'));assert.equal(r.transfers,1);
  const direct=findRoute(network,'honancho','shinjuku');assert.equal(direct.transfers,0);assert.equal(direct.steps[0].direction,'ikebukuro');
  assert.equal(network.nodes.get(network.services.get('Mb').sequence.at(-1)).stationId,'ikebukuro');
  const west=findRoute(network,'nakano-sakaue','honancho');assert.equal(west.steps[0].direction,'honancho');assert.equal(west.steps[0].stops.length,4);
});
test('official differently named connections are present; no fictional direct walkway',()=>{
  const pairs=[['akasaka-mitsuke','nagatacho',false],['tameike-sanno','kokkai-gijidomae',false],['ueno-hirokoji','naka-okachimachi',true],['awajicho','shin-ochanomizu',true],['hibiya','yurakucho',true],['ningyocho','suitengumae',true],['tsukiji','shintomicho',true],['ginza','ginza-itchome',true],['toranomon','toranomon-hills',true]];
  for(const [from,to,outside] of pairs){const r=findRoute(network,from,to);assert.ok(r.steps.some(s=>s.type==='transfer'&&s.outside===outside));}
  const directWalk=findRoute(network,'toranomon','toranomon-hills');assert.equal(directWalk.transfers,0);assert.equal(directWalk.waitMinutes,0);
  assert.ok(!network.graph.get('ueno-hirokoji|G').some(e=>e.to.startsWith('yushima|')));
});
test('mandatory out-of-gate transfers and internal-route notes are retained',()=>{
  const edge=(station,a,b)=>network.graph.get(`${station}|${a}`).find(e=>e.to===`${station}|${b}`);
  assert.equal(edge('ueno','G','H').outside,true);assert.equal(edge('mitsukoshimae','G','Z').outside,true);assert.equal(edge('shibuya','G','F').outside,true);
  assert.match(edge('otemachi','M','T').note,/改札内/);assert.equal(edge('omote-sando','G','Z').outside,false);
});
test('unbiased sampler rejects overflow and covers each index equally',()=>{
  let values=[0xffffffff,4];let calls=0;
  assert.equal(uniformIndex(3,{getRandomValues:b=>{calls++;b[0]=values.shift();return b;}}),1);assert.equal(calls,2);
  const counts=[0,0,0];for(let x=0;x<300;x++)counts[uniformIndex(3,{getRandomValues:b=>{b[0]=x;return b;}})]++;
  assert.deepEqual(counts,[100,100,100]);assert.throws(()=>uniformIndex(0));
});
test('draw excludes start/current/history while incidental stops stay eligible',()=>{
  let s=apply(initialState(),'start',{stationId:'roppongi-itchome'});
  s=apply(s,'draw',{stationId:'asakusa'});s=apply(s,'move',{stationId:'ueno'});
  const eligible=eligibleStations(s,stations).map(s=>s.id);
  assert.ok(!eligible.includes('roppongi-itchome'));assert.ok(!eligible.includes('asakusa'));assert.ok(!eligible.includes('ueno'));assert.ok(eligible.includes('mitsukoshimae'));
  assert.equal(s.destination,'asakusa');assert.equal(getHistory(s).length,1);
  s=apply(s,'arrive');assert.equal(s.current,'asakusa');assert.equal(s.destination,'');assert.equal(getHistory(s)[0].status,'arrived');
  assert.ok(eligibleStations(s,stations).some(s=>s.id==='ueno'));
});
test('concurrent stale actions abort; repeated operation does not reroll or duplicate',()=>{
  let s=apply(initialState(),'start',{stationId:'shibuya'});
  const a=action(s,'draw',{stationId:'asakusa'}),b=action(s,'draw',{stationId:'ogikubo'});
  const next=applyAction(s,a,stations);assert.throws(()=>applyAction(next,b,stations),e=>e.code==='conflict');
  assert.deepEqual(applyAction(next,a,stations),next);assert.equal(getHistory(next).length,1);
});
test('manual arrival, skip, reset and complete exhaustion preserve game invariants',()=>{
  let s=apply(initialState(),'start',{stationId:'shibuya'});
  s=apply(s,'draw',{stationId:'asakusa'});s=apply(s,'move',{stationId:'asakusa'});assert.equal(getHistory(s)[0].status,'arrived');
  s=apply(s,'draw',{stationId:'ueno'});s=apply(s,'skip');assert.equal(getHistory(s)[1].status,'skipped');
  while(eligibleStations(s,stations).length){s=apply(s,'draw',{stationId:eligibleStations(s,stations)[0].id});s=apply(s,'arrive');}
  assert.equal(s.historyCount,143);assert.equal(eligibleStations(s,stations).length,0);validateState(s,stations);
  const rev=s.revision;s=apply(s,'reset',{newGameId:randomHex()});assert.equal(s.revision,rev+1);assert.equal(s.historyCount,0);assert.equal(s.start,'');assert.equal(s.history,undefined);
});
test('broken data is rejected and route failure never alters the draw',()=>{
  let s=apply(initialState(),'start',{stationId:'shibuya'});s=apply(s,'draw',{stationId:'asakusa'});const before=structuredClone(s);
  assert.throws(()=>findRoute(network,'invalid','asakusa'));assert.deepEqual(s,before);
  assert.throws(()=>validateState({...s,destination:'ueno'},stations));assert.throws(()=>validateState({...s,historyCount:4},stations));
});
test('shared invitation includes public config and capability only in URL fragment',()=>{
  const config={apiKey:'test-public-key',authDomain:'test.firebaseapp.com',databaseURL:'https://test-default-rtdb.asia-southeast1.firebasedatabase.app',projectId:'test',appId:'test-app'};
  const parsed=parseConfig('const firebaseConfig = '+JSON.stringify(config).replace('"apiKey":','apiKey:')+';');assert.deepEqual(parsed,config);
  const room=randomHex(16),key=randomHex(24),url=new URL(invitation(config,room,key,'https://someone.github.io/game/?previous=1#x'));
  assert.equal(url.search,'');assert.ok(!url.pathname.includes(key));assert.deepEqual(readInvitation(url.hash),{roomId:room,inviteKey:key,config});
  assert.throws(()=>parseConfig('{apiKey: (()=>alert(1))()}'));assert.throws(()=>readInvitation('#room=wrong&key=wrong'));
});
test('all 20,592 directed station pairs match an independent Floyd–Warshall shortest-time calculation',()=>{
  const keys=[...network.nodes.keys()], index=new Map(keys.map((k,i)=>[k,i])), size=keys.length*2;
  const distance=Array.from({length:size},()=>{const row=new Float64Array(size);row.fill(Infinity);return row;});
  for(let i=0;i<size;i++)distance[i][i]=0;
  for(let i=0;i<keys.length;i++)for(const edge of network.graph.get(keys[i])){
    for(let onboard=0;onboard<=1;onboard++){
      const j=index.get(edge.to)*2+(edge.type==='ride'?1:0);
      const weight=edge.type==='ride'?edge.minutes+(onboard?0:3):edge.walk;
      distance[i*2+onboard][j]=Math.min(distance[i*2+onboard][j],weight);
    }
  }
  for(let k=0;k<size;k++)for(let i=0;i<size;i++){
    const via=distance[i][k];if(!Number.isFinite(via))continue;
    for(let j=0;j<size;j++)if(via+distance[k][j]<distance[i][j])distance[i][j]=via+distance[k][j];
  }
  let checked=0;
  for(const from of stations)for(const to of stations){
    if(from.id===to.id)continue;
    let expected=Infinity;
    for(const a of network.atStation.get(from.id))for(const b of network.atStation.get(to.id)){
      const x=index.get(a)*2,y=index.get(b)*2;
      expected=Math.min(expected,distance[x][y],distance[x][y+1]);
    }
    assert.equal(findRoute(network,from.id,to.id).minutes,expected,`${from.name} → ${to.name}`);checked++;
  }
  assert.equal(checked,20592);
});
