'use strict';
// The browser and API use integer lamports throughout. A step of 0.0001 SOL
// makes every split exact and limits displayed payouts to six decimals.
const Stakes=(()=>{
  const presets=Object.freeze([10,50,100,250,500,1000,5000].map(n=>n*1_000_000));
  const min=presets[0],max=presets.at(-1),step=100_000;
  const valid=n=>Number.isSafeInteger(n)&&n>=min&&n<=max&&n%step===0;
  function parse(value){
    const match=/^(\d{0,1})(?:[.,](\d{0,4}))?$/.exec(value.trim());
    if(!match)return null;
    const n=Number(match[1])*1_000_000_000+Number((match[2]||'').padEnd(9,'0'));
    return valid(n)?n:null;
  }
  function format(n){
    if(!Number.isSafeInteger(n)||n<0)throw Error('Invalid SOL amount.');
    const digits=String(n).padStart(10,'0');
    return (digits.slice(0,-9)+'.'+digits.slice(-9)).replace(/0+$/,'').replace(/\.$/,'');
  }
  function terms(entry){
    if(!valid(entry))throw Error('Invalid entry.');
    const house=(entry*2/100)*3;
    return {entry,prize:entry*2-house,house};
  }
  return Object.freeze({valid,parse,format,terms,presets,min,max,step,defaultEntry:1_000_000_000});
})();
if(typeof module!=='undefined')module.exports=Stakes;
