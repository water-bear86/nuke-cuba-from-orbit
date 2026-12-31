'use strict';
const assert=require('node:assert/strict');
const {storage}=require('../dist/pvp-store.cjs');
const {BOOK,empty,league}=require('../dist/crown.cjs');
class Conflict extends Error{}
let etag=0,book=empty(),writes=0,delay=0;
const current=()=>'"v'+etag+'"';
const api={
  BlobPreconditionFailedError:Conflict,
  async get(path,opts){
    assert.equal(path,'pvp/preview-v2/'+BOOK+'.json');
    assert.equal(opts.headers['Accept-Encoding'],'identity');
    assert.equal(opts.useCache,false);assert.equal(opts.access,'private');
    return {stream:JSON.stringify(book),blob:{etag:current()}};
  },
  async head(){return {etag:current()}},
  async put(path,value,opts){
    writes++;assert.equal(opts.allowOverwrite,true);assert.equal(opts.ttlDays,undefined);
    if(opts.ifMatch!==current())throw new Conflict();
    book=JSON.parse(value);etag++;
  }
};
const pause=async ms=>{assert(ms>0);delay++};
const db=storage(false,api,pause);
(async()=>{
  await db.update(BOOK,b=>({...b,at:123}));assert.equal(writes,0);
  await Promise.all(Array.from({length:16},(_,i)=>db.update(BOOK,b=>{b.rooms[i]={id:i};return b})));
  assert.equal(Object.keys(book.rooms).length,16);assert.equal(etag,16);assert(delay);
  const weak=storage(false,{...api,async get(...args){
    const r=await api.get(...args);r.blob.etag='W/'+r.blob.etag;return r;
  },async head(){if(etag===16){book.house=333;etag++}return api.head()}},pause);
  await weak.update(BOOK,b=>({...b,total:b.total+1}));
  assert.equal(book.total,1);assert.equal(book.house,333);
  const old=writes;
  const noVersion=storage(false,{...api,async get(...a){
    const r=await api.get(...a);r.blob.etag='';return r;
  }},pause);
  await assert.rejects(noVersion.update(BOOK,b=>({...b,total:5})),{code:'PVP_BUSY'});assert.equal(writes,old);
  const unavailable=storage(false,{...api,async put(){throw Error('timeout')}},pause);
  await assert.rejects(unavailable.update(BOOK,b=>({...b,total:42})),/timeout/);
  const locked=storage(false,{...api,async put(){throw new Conflict()}},pause);
  await assert.rejects(locked.update(BOOK,b=>({...b,total:55})),{status:409,code:'PVP_BUSY'});
  book=empty();book.rooms.a={phase:'open',expires:100,players:[{id:'x',name:'Al'}]};
  const run=league(locked,null,()=>101);
  assert.deepEqual((await run({action:'board'},'y')).open,[]);
  assert.equal(book.rooms.a.phase,'open');
  await league(db,null,()=>101)({action:'tick'},'cron');
  assert.equal(book.rooms.a.phase,'closed');
  console.log('PASS concurrent conditional writes, stale versions, no-change polls, read-only expiry and cron cleanup');
})().catch(e=>{console.error(e);process.exitCode=1});
