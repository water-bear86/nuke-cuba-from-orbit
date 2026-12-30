'use strict';
// Winning a free game establishes a session, not a wallet. Require both
// the winning session and an explicit proof from the proposed recipient.
const {createPublicKey,verify}=require('node:crypto');
const bs58=require('bs58').default;
const {check,checkPlayerWallet,FEE_ADDRESS}=require('./transfers.cjs');
const {summary}=require('./rounds.cjs');

async function freeClaim({store,id,body,now,offer}){
  const {room:code,wallet,time,signature}=body||{};
  check(typeof code==='string'&&/^[0-9a-f]{24}$/.test(code),'Invalid match ID.');
  check(Number.isSafeInteger(now)&&Number.isSafeInteger(time)&&Math.abs(now-time)<120_000,
    'Sign the trophy request again.',403);
  checkPlayerWallet(wallet,{house:FEE_ADDRESS});
  check(typeof signature==='string'&&signature.length===88,'Invalid trophy signature.',403);
  const sig=Buffer.from(signature,'base64');
  check(sig.length===64&&sig.toString('base64')===signature,'Invalid trophy signature.',403);
  const key=createPublicKey({type:'spki',format:'der',key:Buffer.concat([
    Buffer.from('302a300506032b6570032100','hex'),bs58.decode(wallet)
  ])});
  const message=Buffer.from('nukecubafromorbit.com\nClaim free match trophy. No transfer.\n'+code+'\n'+wallet+'\n'+time);
  check(verify(null,message,key,sig),'Trophy signature failed.',403);

  const room=await store.read('room-'+code);
  check(room?.mode==='free'&&room.id===code,'Free match not found.',404);
  check(Number.isSafeInteger(room.expires)&&room.expires>now,'This challenge has expired.',410);
  check(Array.isArray(room.players)&&room.players.length===2&&[0,1].includes(room.winner)&&
    Number.isSafeInteger(room.ended)&&room.ended<=now,'The match is unfinished.',409);
  check(typeof id==='string'&&id.length>0&&room.players[room.winner]?.id===id,
    'Only the winning session can claim this trophy.',403);
  const {seat,receipt}=summary(room,id,now);
  check(seat===room.winner&&receipt?.id===code&&receipt.mode==='free'&&receipt.winner===seat,
    'No final receipt available.',409);
  check(typeof offer==='function','Trophy issuance unavailable.',503);
  return offer({receipt,owner:wallet});
}
module.exports={freeClaim};
