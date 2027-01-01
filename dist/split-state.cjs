'use strict';
// Finalized reads only. The settlement worker has already checked the network
// and pinned program. Neither account lamports nor a history hit proves a seat.
const {createPublicKey,verify}=require('node:crypto');
const {getCompiledTransactionMessageEncoder}=require('@solana/transaction-messages');
const bs58=require('bs58').default;
const {call}=require('./orbital.js');
const system='11111111111111111111111111111111';
const validNumber=n=>Number.isSafeInteger(n)&&n>=0;
function check(ok){
  if(!ok)throw Object.assign(Error('Cannot verify finalized split escrow.'),{status:503});
}
async function match(r){
  // Resolve lazily because the transfer adapter itself may use this module.
  const {derive,FEE_ADDRESS}=require('./transfers.cjs');
  check(typeof r.splitProgram==='string'&&r.program===r.splitProgram&&
    r.players?.length===2&&validNumber(r.refundAt)&&r.refundAt%1000===0);
  const accounts=[r.escrow,r.players[0].wallet,r.players[1].wallet,r.referee,FEE_ADDRESS,system];
  check(new Set([...accounts,r.program]).size===7&&accounts.every(k=>typeof k==='string'&&bs58.decode(k).length===32));
  const identity=Buffer.from(call('rules.identity',{id:r.id,refundAt:r.refundAt,stake:r.stake}));
  check(await derive(r)===r.escrow);
  return {accounts,identity};
}

async function readSplit(request,r,{minContextSlot}={}){
  const {accounts,identity}=await match(r);
  const options={encoding:'base64',commitment:'finalized'};
  if(minContextSlot!==undefined){
    check(validNumber(minContextSlot));
    options.minContextSlot=minContextSlot;
  }
  const response=await request('getAccountInfo',[r.escrow,options]);
  const slot=response?.context?.slot,value=response?.value;
  check(validNumber(slot)&&slot>=(minContextSlot??0));
  if(value===null)return {mask:0,slot};
  check(value&&value.executable===false&&validNumber(value.lamports)&&
    Array.isArray(value.data)&&value.data[1]==='base64'&&typeof value.data[0]==='string');
  const bytes=Buffer.from(value.data[0],'base64');
  check(bytes.toString('base64')===value.data[0]);
  if(value.owner===system&&bytes.length===0)return {mask:0,slot};
  const mask=bytes[128];
  check(value.owner===r.program&&bytes.length===129&&[1,2,3].includes(mask));
  const header=Buffer.concat([Buffer.from('NCF3'),identity,...accounts.slice(1,4).map(k=>bs58.decode(k))]);
  check(bytes.subarray(0,128).equals(header)&&value.lamports>=r.stake*(mask===3?2:1));
  return {mask,slot};
}

function matchesRefund(raw,row,program,accounts,data){
  const {transaction,meta,slot,version='legacy'}=raw||{};
  if(meta?.err!==null||!validNumber(slot)||slot!==row.slot||
      transaction?.signatures?.[0]!==row.signature||!['legacy',0].includes(version))return false;
  const {header,accountKeys:keys,recentBlockhash,instructions,addressTableLookups=[]}=transaction.message;
  const {numRequiredSignatures,numReadonlySignedAccounts,numReadonlyUnsignedAccounts}=header;
  if(![numRequiredSignatures,numReadonlySignedAccounts,numReadonlyUnsignedAccounts].every(validNumber)||
      !numRequiredSignatures||transaction.signatures.length!==numRequiredSignatures||
      numReadonlySignedAccounts>=numRequiredSignatures||numReadonlyUnsignedAccounts>keys.length-numRequiredSignatures)return false;
  const loaded=meta.loadedAddresses||{writable:[],readonly:[]};
  if((version==='legacy'&&addressTableLookups.length)||
      loaded.writable.length!==addressTableLookups.reduce((n,t)=>n+t.writableIndexes.length,0)||
      loaded.readonly.length!==addressTableLookups.reduce((n,t)=>n+t.readonlyIndexes.length,0))return false;
  const all=[...keys,...loaded.writable,...loaded.readonly];
  if(new Set(all).size!==all.length)return false;
  const writable=i=>i<numRequiredSignatures?i<numRequiredSignatures-numReadonlySignedAccounts:
    i<keys.length?i<keys.length-numReadonlyUnsignedAccounts:i<keys.length+loaded.writable.length;
  // A refund can have any sponsor and additional wallet fee instructions.
  // Require the exact program, operation, terms and six ordered accounts.
  if(!instructions.some(ix=>validNumber(ix.programIdIndex)&&keys[ix.programIdIndex]===program&&ix.data===data&&
      ix.accounts.length===6&&ix.accounts.every((n,i)=>validNumber(n)&&all[n]===accounts[i]&&(i>=3||writable(n)))))return false;
  const message=getCompiledTransactionMessageEncoder().encode({
    version,staticAccounts:keys,lifetimeToken:recentBlockhash,
    header:{numSignerAccounts:numRequiredSignatures,numReadonlySignerAccounts:numReadonlySignedAccounts,
      numReadonlyNonSignerAccounts:numReadonlyUnsignedAccounts},
    instructions:instructions.map(ix=>({programAddressIndex:ix.programIdIndex,
      accountIndices:ix.accounts,data:bs58.decode(ix.data)})),
    ...(version===0?{addressTableLookups:addressTableLookups.map(t=>({lookupTableAddress:t.accountKey,
      writableIndexes:t.writableIndexes,readonlyIndexes:t.readonlyIndexes}))}:{})
  });
  const key=createPublicKey({format:'der',type:'spki',
    key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),bs58.decode(keys[0])])});
  return verify(null,message,key,bs58.decode(row.signature));
}

async function findRefund(request,r){
  const {accounts,identity}=await match(r);
  const data=bs58.encode(Buffer.concat([Buffer.from([3]),identity]));
  const history=await request('getSignaturesForAddress',[r.escrow,{commitment:'finalized',limit:16}]);
  check(Array.isArray(history));
  for(const row of history){
    if(row?.err!==null||!validNumber(row.slot)||row.confirmationStatus&&row.confirmationStatus!=='finalized'||
        !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(row.signature)||r.entries?.some(e=>e?.sig===row.signature))continue;
    const raw=await request('getTransaction',[row.signature,{encoding:'json',commitment:'finalized',maxSupportedTransactionVersion:0}]);
    try{if(matchesRefund(raw,row,r.program,accounts,data))return row.signature}
    catch{ /* Unrelated or malformed transaction. Keep looking for a verified refund. */ }
  }
  return null;
}
module.exports={readSplit,findRefund};
