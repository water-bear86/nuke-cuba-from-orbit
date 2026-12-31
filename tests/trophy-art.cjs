'use strict';
const assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const {loadImage,createCanvas}=require('@napi-rs/canvas');
const {art}=require('../dist/trophy-art.cjs');
const digest='1d026ac0'.repeat(8);
const receipt={mode:'sol',winner:1,players:[{name:'FUDEL',score:{feet:2480}},
  {name:'CHAMPION_123',score:{feet:2815}}],rounds:[{},{}],forfeit:null};
function parse(xml){
  const dom=new JSDOM(xml,{contentType:'image/svg+xml'});
  try{
    const doc=dom.window.document,root=doc.documentElement;
    assert.equal(root.namespaceURI,'http://www.w3.org/2000/svg');
    assert.equal(root.getAttribute('width'),'1024');
    assert.equal(root.getAttribute('height'),'1024');
    assert.equal(root.getAttribute('viewBox'),'0 0 256 256');
    const allowed=new Set(['svg','path','defs','linearGradient','stop','g','title','desc']);
    for(const el of doc.querySelectorAll('*')){
      assert(allowed.has(el.localName));
      for(const attr of el.attributes)assert(!/^(href|on|style)/i.test(attr.name));
    }
    return doc.querySelector('desc').textContent;
  }finally{dom.window.close()}
}
(async()=>{
  const svg=art(receipt,digest);
  assert.equal(svg,art(receipt,digest));
  assert.match(parse(svg),/RANKED \/ CHAMPION_123 wins against FUDEL \/ 2815 - 2480 FT \/ FINAL OT 1/);
  assert(parse(svg).endsWith(digest));
  const visible=xml=>xml.slice(xml.indexOf('</desc>'));
  const duel={...receipt,scoring:3,players:[{name:'BatMan_1',score:{feet:2480}},
    {name:'YourHandle99',score:{feet:2815}}]};
  for(const mode of ['sol','free']){
    const card=art({...duel,mode},digest);
    assert.match(parse(card),/@YourHandle99 wins against @BatMan_1/);
    for(const seat of [0,1]){
      const players=structuredClone(duel.players);
      players[seat].name=players[seat].name.toUpperCase();
      assert.notEqual(visible(card),visible(art({...duel,mode,players},digest)));
    }
  }
  const meta=require('../dist/results.cjs').metadata(duel,digest,[{count:0},{count:0}]);
  assert.equal(meta.attributes.find(a=>a.trait_type==='Winner').value,'YourHandle99');
  assert.equal(meta.attributes.find(a=>a.trait_type==='Opponent').value,'BatMan_1');
  assert.equal(art(receipt,digest,[{count:1},{count:0}]),svg,'Only the winning player earns the ribbon');
  const bunt=art(receipt,digest,[{count:0},{count:2}]);
  assert.match(parse(bunt),/PROOF OF BUNT x2/);
  assert.notEqual(visible(svg),visible(bunt));
  assert.notEqual(visible(svg),visible(art(receipt,'f'.repeat(64))));
  const free=art({...receipt,mode:'free',rounds:[{}],forfeit:{deadline:123,ended:123}},digest);
  const note=parse(free);
  assert(note.includes('FREE')&&note.includes('FORFEIT')&&!note.includes(' OT '));
  assert.notEqual(visible(svg),visible(free));
  const malicious=art({...receipt,players:[{name:'<a>"&\'\x00',score:{feet:9}},receipt.players[1]]},digest);
  assert(parse(malicious).includes('<A>"&\'?'));
  assert(!malicious.includes('<A>'));
  assert.throws(()=>art(receipt,'"><script/>'));
  assert.throws(()=>art({...receipt,winner:null},digest));
  assert.throws(()=>art({...receipt,players:[{name:'AA',score:{feet:'<svg/>'}},receipt.players[1]]},digest));
  const image=await loadImage(Buffer.from(svg));
  assert.equal(image.width,1024);
  assert.equal(image.height,1024);
  const ctx=createCanvas(128,128).getContext('2d');
  ctx.drawImage(image,0,0,128,128);
  const pixels=ctx.getImageData(0,0,128,128).data;
  assert(new Set(new Uint32Array(pixels.buffer)).size>100);
  assert(pixels.every((v,i)=>i%4!==3||v===255));
  console.log('PASS deterministic self-contained trophy SVG, escaped names, score, overtime, forfeit and thumbnail rendering');
})().catch(e=>{console.error(e);process.exitCode=1});
