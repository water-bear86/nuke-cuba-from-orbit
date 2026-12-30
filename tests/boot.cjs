'use strict';
// Start from the actual script tags, without preloading any game globals.
// Only the network and browser device APIs are substituted here.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {Script}=require('node:vm');
const {JSDOM}=require('jsdom');
const cv=require('@napi-rs/canvas');
const read=file=>fs.readFileSync(__dirname+'/../dist/'+file);

async function boot(available){
  const dom=new JSDOM(read('index.html').toString(),{
    url:'https://game.test/',runScripts:'outside-only',pretendToBeVisual:true
  });
  const w=dom.window;
  const evaluate=src=>{
    const filename=new URL(src).pathname.slice(1);
    new Script(read(filename).toString(),{filename}).runInContext(dom.getInternalVMContext());
  };
  const d=w.document,app=d.querySelector('#game');
  try{
    Object.assign(w,{TextEncoder,TextDecoder,Path2D:cv.Path2D,DOMMatrix:cv.DOMMatrix,
      matchMedia:()=>({matches:false}),requestAnimationFrame:()=>1,cancelAnimationFrame:()=>{}});
    const create=d.createElement.bind(d);
    d.createElement=(tag,...args)=>tag==='canvas'?cv.createCanvas(1,1):create(tag,...args);
    w.HTMLCanvasElement.prototype.getContext=function(){
      return (this.canvas??=cv.createCanvas(this.width,this.height)).getContext('2d');
    };
    w.Image=class extends cv.Image {set src(url){super.src=read(url)}};
    w.fetch=async url=>{
      assert.equal(url,'orbital.wasm');
      return new Response(available?read(url):null,{status:available?200:503});
    };
    d.head.append=tag=>{
      assert.equal(tag.async,false);
      evaluate(tag.src);
      tag.onload();
    };
    for(const tag of d.querySelectorAll('script[src]'))evaluate(tag.src);
    assert.equal(app.inert,true);
    const until=async done=>{
      const end=Date.now()+3000;
      while(!done()&&Date.now()<end)await new Promise(resolve=>setTimeout(resolve,10));
      assert(done(),app.textContent.slice(0,120));
    };
    await until(()=>!app.inert);
    if(!available){assert.match(app.textContent,/Retry/);return}
    assert(w.Orbital&&w.Orbital.wasm);
    d.querySelector('#play').click();
    assert.equal(app.dataset.view,'locker');
    assert.equal(d.querySelectorAll('#rack .slot').length,6);
    d.querySelector('#equip').click();
    await until(()=>app.dataset.view==='play');
    assert.equal(app.dataset.phase,'ready');
  }finally{w.close()}
}
(async()=>{
  await boot(true);await boot(false);
  console.log('PASS Wasm boot, six bats, first windup and failed-download recovery');
})().catch(e=>{console.error(e);process.exitCode=1});
