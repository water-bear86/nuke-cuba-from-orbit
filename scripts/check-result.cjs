'use strict';
// Offline verifier. Run with the engine version that produced the record.
const fs=require('node:fs');
const crypto=require('node:crypto');
const engine=require('../dist/orbital.js');
try{
  const [, ,file,expected]=process.argv;
  if(!file)throw Error('Usage: node scripts/check-result.cjs result.json [expected-sha256]');
  const data=JSON.parse(fs.readFileSync(file,'utf8'));
  const receipt=data.receipt||data;
  const digest=crypto.createHash('sha256').update(JSON.stringify(receipt)).digest('hex');
  if((expected!==undefined&&expected!==digest)||(data.receipt&&data.digest!==digest))throw Error('Digest mismatch.');
  const result=engine.call('receipt.verify',receipt);
  console.log(JSON.stringify({digest,result},null,2));
}catch(e){console.error(e.message);process.exitCode=1}
