'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
const {createCanvas}=require('@napi-rs/canvas');
const read=name=>fs.readFileSync(__dirname+'/../dist/'+name,'utf8');

// Exercise the actual selector with controlled rolls, distinct from the game
// tests that force full footage for every eligible hit and strikeout.
for(const [w,h,reduced] of [[960,540,false],[390,844,true]]){
  const {window}=new JSDOM(read('index.html'),{url:'https://example.org',runScripts:'outside-only'});
  const canvas=createCanvas(w,h);
  window.HTMLCanvasElement.prototype.getContext=()=>canvas.getContext('2d');
  window.matchMedia=query=>({matches:reduced&&query.includes('reduced-motion')});
  window.Orbital=require('../dist/orbital.js');
  window.Ballgame=require('../dist/ballgame.js');
  window.ChallengeLobby=class {};
  window.BatRack=class {};
  window.ArcadeSound=class {};
  const create=window.document.createElement.bind(window.document);
  window.document.createElement=name=>name==='canvas'?createCanvas(1,1):create(name);
  const rolls=[0xffffffff,0,0x60000000,0x50000000];
  window.crypto.getRandomValues=values=>{
    assert(rolls.length,'unexpected random selection');
    values[0]=rolls.shift();return values;
  };
  window.eval(read('game.js').replace(/\}\)\(\);\s*$/,`
    let picked=false;
    instantReplay=automatic=>{picked=automatic};
    nextPlay=()=>{picked=false};
    window.checkReplay=(seen=false)=>{reviewed=seen;highlight();return picked};
    window.paint=(width,height,progress)=>{w=width;h=height;drawStinger(progress)};
  })();`));
  assert.equal(window.checkReplay(true),false);
  assert.equal(rolls.length,4,'manual viewing suppresses the automatic cut');
  assert.equal(window.checkReplay(),false);
  assert.equal(window.checkReplay(),true);
  assert.equal(window.checkReplay(),false);
  assert.equal(rolls.length,2,'the next highlight must sit out');
  assert.equal(window.checkReplay(),false);
  assert.equal(window.checkReplay(),true);
  assert.equal(rolls.length,0);
  const pixels=t=>{window.paint(w,h,t);return canvas.toBuffer('image/png')};
  const start=pixels(0),center=pixels(.5);
  assert.equal(start.equals(center),reduced,'only reduced-motion users should get a static title');
  window.close();
}
console.log('PASS random Toly Cam selection, cooldown, manual suppression, animated and reduced-motion replay graphics');
