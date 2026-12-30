'use strict';
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const read=file=>fs.readFileSync(__dirname+'/../dist/'+file,'utf8');
for(const [page,host,enabled] of [
  ['index.html','www.nukecubafromorbit.com',true],
  ['verify.html','nuke-cuba-from-orbit-preview.vercel.app',true],
  ['verify.html','localhost',false],
  ['index.html','game.test',false]
]){
  const {window:w}=new JSDOM(read(page),{
    url:'https://'+host+'/'+page+'?proof=secret#local-transcript',runScripts:'outside-only'
  });
  try{
    assert.equal(w.document.querySelectorAll('script[defer][src="analytics.js"]').length,1);
    w.eval(read('analytics.js'));w.eval(read('analytics.js'));
    const injected=w.document.querySelectorAll('script[src="/_vercel/insights/script.js"]');
    assert.equal(injected.length,Number(enabled));
    if(!enabled){assert.equal(w.vaq,undefined);continue}
    assert.equal(w.vaq.length,1);
    const [hook,filter]=w.vaq[0];
    assert.equal(hook,'beforeSend');
    const pageview=filter({type:'pageview',url:w.location.href,referrer:'?duel=private'});
    assert.deepEqual({...pageview},{type:'pageview',url:w.location.origin+'/'+page});
    assert.equal(filter({type:'event',url:w.location.href}),null);
  }finally{w.close()}
}
console.log('PASS analytics loads once and excludes local transcripts, proof IDs and duel links');
