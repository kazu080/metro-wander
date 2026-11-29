// Dependency-free rule-expression checks. The real Firebase emulator suite is separate.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { initialState, randomHex } from '../js/game.mjs';
const rules=JSON.parse(readFileSync(new URL('../firebase/database.rules.json',import.meta.url))).rules;
class Snapshot {
  constructor(root,path=[]){this.root=root;this.path=path;}
  child(path){return new Snapshot(this.root,[...this.path,...String(path).split('/')]);}
  parent(){return new Snapshot(this.root,this.path.slice(0,-1));}
  val(){let v=this.root;for(const key of this.path)v=v?.[key];return v??null;}
  exists(){return this.val()!==null;}
  isString(){return typeof this.val()==='string';}
  isNumber(){return typeof this.val()==='number'&&Number.isFinite(this.val());}
  hasChildren(keys){return keys.every(k=>this.child(k).exists());}
}
const roomId=randomHex(16),key=randomHex(24),uid='host';
const room={creatorUid:uid,inviteKey:key,createdAt:1234,members:{[uid]:key},state:initialState()};
const database={rooms:{[roomId]:room}};
function evaluate(expression,{old=database,next=database,path=[],auth={uid},vars={}}={}){
  if(typeof expression==='boolean')return expression;
  return !!vm.runInNewContext(expression.replace(/\.matches\(/g,'.match('),{data:new Snapshot(old,path),newData:new Snapshot(next,path),root:new Snapshot(old),auth,now:1234,...vars});
}
const rr=rules.rooms.$roomId,vars={$roomId:roomId};
test('room list and anonymous access denied; room members can read',()=>{
  assert.equal(rules['.read'],false);assert.equal(rules['.write'],false);
  assert.equal(evaluate(rr['.read'],{path:['rooms',roomId],auth:null,vars}),false);
  assert.equal(evaluate(rr['.read'],{path:['rooms',roomId],auth:{uid:'outsider'},vars}),false);
  assert.equal(evaluate(rr['.read'],{path:['rooms',roomId],vars}),true);
});
test('only an authenticated creator can create a well-formed private room',()=>{
  const ctx={old:{},next:database,path:['rooms',roomId],vars};
  assert.equal(evaluate(rr['.write'],ctx),true);assert.equal(evaluate(rr['.write'],{...ctx,auth:null}),false);
  assert.equal(evaluate(rr['.write'],{...ctx,auth:{uid:'other'}}),false);
  assert.equal(evaluate(rr['.validate'],ctx),true);
  assert.equal(evaluate(rr['.write'],{path:['rooms',roomId],vars}),false);
});
test('invitation allows self-join; wrong secret and forged identity denied',()=>{
  const next=structuredClone(database);next.rooms[roomId].members.friend=key;
  const ctx={next,path:['rooms',roomId,'members','friend'],auth:{uid:'friend'},vars:{...vars,$uid:'friend'}};
  assert.equal(evaluate(rr.members.$uid['.write'],ctx),true);assert.equal(evaluate(rr.members.$uid['.validate'],ctx),true);
  const bad=structuredClone(next);bad.rooms[roomId].members.friend='wrong';assert.equal(evaluate(rr.members.$uid['.write'],{...ctx,next:bad}),false);
  assert.equal(evaluate(rr.members.$uid['.write'],{...ctx,auth:{uid:'other'}}),false);
});
test('all joined friends can write state; unjoined users cannot; version must advance',()=>{
  const joined=structuredClone(database);joined.rooms[roomId].members.friend=key;
  const next=structuredClone(joined);next.rooms[roomId].state.revision++;
  const ctx={old:joined,next,path:['rooms',roomId,'state'],auth:{uid:'friend'},vars};
  assert.equal(evaluate(rr.state['.write'],ctx),true);assert.equal(evaluate(rr.state['.validate'],ctx),true);
  assert.equal(evaluate(rr.state['.write'],{...ctx,auth:{uid:'outsider'}}),false);
  assert.equal(evaluate(rr.state['.validate'],{...ctx,next:joined}),false);
});
test('invitations, creator and timestamps cannot be replaced; unknown fields rejected',()=>{
  for(const field of ['inviteKey','creatorUid','createdAt']){
    const next=structuredClone(database);next.rooms[roomId][field]=field==='createdAt'?555:randomHex(24);
    assert.equal(evaluate(rr[field]['.validate'],{next,path:['rooms',roomId,field],vars}),false);
  }
  assert.equal(rr.$other['.validate'],false);assert.equal(rr.state.$other['.validate'],false);
  assert.equal(evaluate(rr.state.current['.validate'],{next:{value:'jr-shinjuku'},path:['value']}),false);
});
