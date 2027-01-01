'use strict';
const {randomBytes,createHash,createPublicKey,verify}=require('node:crypto');
const {isAddress,isOffCurveAddress}=require('@solana/addresses');
const bs58=require('bs58').default;
const {call}=require('./orbital.js');
const memo='MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
function requireProof(ok,message='Match proof mismatch.',status=409){
  if(!ok)throw Object.assign(Error(message),{status});
}
const bytes=val=>Buffer.from(JSON.stringify(val));
const sha=val=>createHash('sha256').update(val).digest('hex');
const digest=value=>sha(bytes(value));
const turnKey=key=>typeof key==='string'&&isAddress(key)&&!isOffCurveAddress(key);
function bind(room,body,seat){
  if(room.scoring!==3)return;
  const key=body.turnKey;
  requireProof(turnKey(key),'Refresh the game to enable signed swings.',400);
  if(seat===0){
    room.turnKeys=[key];
    room.entropy=randomBytes(32).toString('hex');
    room.commitment=digest(['NCFO3',room.id,room.entropy]);
    room.attestations=[];
  }else{
    requireProof(room.turnKeys?.length===1&&room.turnKeys[0]!==key,'Choose a different turn key.');
    room.turnKeys.push(key);
  }
  requireProof(!room.turnKeys.some(k=>room.players.some(p=>k===p.wallet)),'Use a separate turn key.');
}
function roundSeed(room,n){
  requireProof(Number.isSafeInteger(n)&&n>=0&&/^[0-9a-f]{64}$/.test(room.entropy)&&
    room.commitment===digest(['NCFO3',room.id,room.entropy]));
  return createHash('sha256').update(bytes(['NCFO3/pitch',room.id,room.entropy,n])).digest().readUInt32LE(0);
}
function checkTurn(key,id,round,index,pitchId,move,signature){
  requireProof(turnKey(key)&&typeof pitchId==='string'&&/^[a-f0-9]{32}$/.test(pitchId)&&
    typeof signature==='string'&&/^[A-Za-z0-9+/]{86}==$/.test(signature),'Missing swing signature.',403);
  const pub=createPublicKey({format:'der',type:'spki',
    key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),bs58.decode(key)])});
  const message=bytes(['nuke-cuba-from-orbit/turn/v3',id,round,index,pitchId,move]);
  requireProof(verify(null,message,pub,Buffer.from(signature,'base64')),'Swing signature failed.',403);
}
// The server measures arrival time. A player signature authenticates the choice
// and one issued pitch, never a client-supplied number of milliseconds.
function record(room,next,body,seat,received){
  if(room?.scoring!==3||body.action!=='swing'||room.phase!=='play'||!Number.isInteger(seat))return;
  const p=room.players[seat],pitch=p.pitch;
  if(!pitch||pitch.id!==body.pitchId||p.last?.id===body.pitchId)return;
  if(next.players[seat]?.last?.id!==body.pitchId)return;
  const {round,index,pitchId,move,turnSignature}=body;
  checkTurn(room.turnKeys[seat],room.id,round,index,pitchId,move,turnSignature);
  const list=next.attestations[round]??=[[],[]];
  requireProof(list[seat].length===index);
  list[seat].push([pitchId,move,pitch.start,received,turnSignature]);
}
function fundingMemo(room){
  requireProof(room.turnKeys?.length===2&&room.turnKeys.every(turnKey)&&
    room.turnKeys[0]!==room.turnKeys[1]&&room.commitment===digest(['NCFO3',room.id,room.entropy]));
  return 'NCFO3:'+room.id+':'+room.commitment+':'+room.turnKeys.join(':');
}
function evidence(room,receipt){
  requireProof(room.deposit&&receipt?.scoring===3&&receipt.mode==='sol'&&room.id===receipt.id&&
    room.winner===receipt.winner&&receipt.rounds.length===room.attestations.length);
  const result=call('receipt.verify',receipt);
  requireProof(result.winner===room.winner);
  const memoText=fundingMemo(room);
  for(const [i,r] of receipt.rounds.entries()){
    requireProof(roundSeed(room,i)===r.seed);
    for(const [seat,inputs] of r.inputs.entries()){
      const shots=room.attestations[i][seat];
      requireProof(shots.length===(inputs?.length||0));
      for(const [j,[id,move,start,received,sig]] of shots.entries()){
        checkTurn(room.turnKeys[seat],room.id,i,j,id,move,sig);
        const ms=received-start;
        requireProof(Number.isSafeInteger(ms)&&ms>=0&&
          JSON.stringify(inputs[j])===JSON.stringify(move===null||ms>2000?null:[ms,move]));
      }
    }
  }
  const split=room.splitProgram?{splitProgram:room.splitProgram,guestFunding:room.entries?.[1]?.sig||room.guestDeposit}:{};
  if(room.splitProgram)requireProof(split.guestFunding&&split.guestFunding!==room.deposit);
  return {version:3,funding:room.deposit,...split,memo:memoText,entropy:room.entropy,
    turnKeys:room.turnKeys,turns:room.attestations,receiptDigest:digest(receipt)};
}
function resultMemo(proof){
  return 'NCFO3/final:'+proof.receiptDigest+':'+digest(proof);
}
function memoIx(text){
  return {programAddress:memo,accounts:[],data:Buffer.from(text)};
}
module.exports={bind,roundSeed,record,fundingMemo,evidence,resultMemo,memoIx,checkTurn,digest};
