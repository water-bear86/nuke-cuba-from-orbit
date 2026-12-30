'use strict';
// Drive the actual browser controls and submit the final modal's receipt to
// the same Wasm verifier used when an exported record is opened elsewhere.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {Script}=require('node:vm');
const {JSDOM}=require('jsdom');
const cv=require('@napi-rs/canvas');
const engine=require('../dist/orbital.js');
const read=file=>fs.readFileSync(__dirname+'/../dist/'+file,'utf8');
const verify=record=>engine.call('receipt.verify',record);

(async()=>{
  const dom=new JSDOM(read('index.html'),{url:'https://game.test/',runScripts:'outside-only'});
  const w=dom.window,d=w.document,el=id=>d.getElementById(id);
  const receipts=[];
  try{
    w.Orbital=engine;
    w.ReceiptUI={attach(target,record){
      assert.equal(target,el('copy'));
      receipts.push(JSON.parse(JSON.stringify(record)));
    }};
    w.Math.random=()=>0.5;
    w.localStorage.setItem('fudel.career','100000');
    w.matchMedia=()=>({matches:false});
    w.requestAnimationFrame=()=>1;w.cancelAnimationFrame=()=>{};
    w.Image=class{set src(_){this.onload()}};
    const create=d.createElement.bind(d);
    d.createElement=(tag,...args)=>tag==='canvas'?cv.createCanvas(1,1):create(tag,...args);
    w.HTMLCanvasElement.prototype.getContext=()=>cv.createCanvas(1,1).getContext('2d');
    for(const name of ['ballgame','rack','duel','stakes','battleboard','challenges','sound','game']){
      let src=read(name+'.js');
      if(name==='game')src=src.replace(/\}\)\(\);\s*$/,`
        draw=()=>{};pickReplay=()=>false;
        window.test={advance,get pitch(){return pitch},get state(){return state},get phase(){return phase}};
      })();`);
      new Script(src,{filename:name+'.js'}).runInContext(dom.getInternalVMContext());
    }
    const q=w.test;
    function key(code,type='keydown'){
      d.dispatchEvent(new w.KeyboardEvent(type,{code,bubbles:true,cancelable:true}));
    }
    for(let bat=0;bat<6;bat++){
      el(bat?'action':'play').click();
      el('rack').children[bat].click();el('equip').click();
      await new Promise(resolve=>setImmediate(resolve));
      assert.equal(q.state,'play');
      const win=bat%2===0;
      for(let frame=0;frame<1300&&q.state==='play';frame++){
        if(q.phase==='pitch'){
          const p=q.pitch;
          if(!p.id){key('Space');q.advance(p.duration)}
          else if(win&&!p.wide)q.advance(p.duration-0.0000001);
          else if(win||p.id===1){q.advance(p.duration+p.window+0.1);continue}
          else q.advance(0.23);
          key('KeyK');key('Space');key('KeyK','keyup');
        }
        q.advance(0.08);
      }
      assert.equal(q.state,'end');
      assert.equal(receipts.length,bat+1);
      const record=receipts[bat];
      assert.equal(record.bat,bat);
      assert.equal(record.score.won,win);
      assert.deepEqual(record.plays[0],[[],[1.46,'right']]);
      assert.deepEqual(record.plays[3][1],win?null:[0.23,'right']);
      assert.deepEqual(verify(record).score,record.score);
      const forged=structuredClone(record);
      forged.score.points++;
      assert.throws(()=>verify(forged));
      forged.score.points--;
      forged.plays.pop();
      assert.throws(()=>verify(forged));
    }
    console.log('PASS solo receipts, six bats, early swings, takes, chased pitches, changed scores and incomplete records');
  }finally{w.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
