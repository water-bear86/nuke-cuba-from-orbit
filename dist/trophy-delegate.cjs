'use strict';
// The delegate is generated only by the authenticated production cron.
// Its encrypted record lives in private storage. The tree owner's secret
// and the deployment wallet are never part of this signing service.
const {randomBytes,generateKeyPairSync,createCipheriv,createDecipheriv,createPrivateKey,createPublicKey,sign,verify}=require('node:crypto');
const bs58=require('bs58').default;
const {check,rpc,GENESIS}=require('./transfers.cjs');
const {tree,issuer:creator}=require('./publication.cjs');
const recordKey='trophy-delegate-v1',statusKey='trophy-publisher-v1';
const scope=referee=>Buffer.from(JSON.stringify(['NCFO/cNFT/delegate/1',tree,creator,referee]));
const rawPublic=key=>createPublicKey(key).export({type:'spki',format:'der'}).subarray(-32);
function seal(wrap,referee){
  const {privateKey}=generateKeyPairSync('ed25519');
  const iv=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',wrap,iv);
  cipher.setAAD(scope(referee));
  const bytes=privateKey.export({type:'pkcs8',format:'der'});
  const sealed=Buffer.concat([iv,cipher.update(bytes),cipher.final(),cipher.getAuthTag()]);
  bytes.fill(0);
  return {version:1,address:bs58.encode(rawPublic(privateKey)),sealed:sealed.toString('base64')};
}
async function openDelegate({store,referee,env=process.env,request=rpc}){
  check(env.VERCEL_ENV==='production'&&env.CNFT_TREE===tree&&referee&&
    /^[a-zA-Z0-9+/]{43}=$/.test(env.TROPHY_WRAP_KEY||''),'Unavailable trophy configuration.',503);
  const wrap=Buffer.from(env.TROPHY_WRAP_KEY,'base64');
  let value=await store.read(recordKey);
  if(!value){
    // Never rotate silently if a pinned delegate or a previous heartbeat exists.
    check(!env.CNFT_DELEGATE&&!await store.read(statusKey),'Missing delegate record.',503);
    try{await store.create(recordKey,seal(wrap,referee))}catch{/* Race or ambiguous write. Read the winner. */}
    value=await store.read(recordKey);
  }
  check(value?.version===1&&typeof value.sealed==='string'&&value.sealed.length===104&&
    (!env.CNFT_DELEGATE||env.CNFT_DELEGATE===value.address),'Unknown delegate.',503);
  const bytes=Buffer.from(value.sealed,'base64');
  const decipher=createDecipheriv('aes-256-gcm',wrap,bytes.subarray(0,12));
  decipher.setAAD(scope(referee));
  decipher.setAuthTag(bytes.subarray(-16));
  const der=Buffer.concat([decipher.update(bytes.subarray(12,-16)),decipher.final()]);
  const privateKey=createPrivateKey({type:'pkcs8',format:'der',key:der});
  const pub=rawPublic(privateKey),address=bs58.encode(pub);
  check(privateKey.asymmetricKeyType==='ed25519'&&address===value.address&&
    ![referee,creator,tree].includes(address),'Delegate identity mismatch.',503);
  const seed=Buffer.concat([der.subarray(-32),pub]);
  const service=require('./bubblegum.cjs').issuer({tree,secret:seed.toString('base64'),rpc:request});
  der.fill(0);seed.fill(0);wrap.fill(0);
  const proof=bs58.encode(sign(null,scope(referee),privateKey));
  check(service.address===address,'Delegate mismatch.',503);
  return {service,proof};
}
async function publicStatus(store,referee){
  const state=await store.read(statusKey);
  if(!state)return {state:'waiting',tree};
  const {address,proof,lastCheck,enabled,lamports,minted}=state;
  const key=createPublicKey({type:'spki',format:'der',key:Buffer.concat([
    Buffer.from('302a300506032b6570032100','hex'),bs58.decode(address)])});
  check(verify(null,scope(referee),key,bs58.decode(proof)),'Bad delegate proof.',503);
  return {tree,address,proof,lastCheck,lamports,minted,state:enabled?'active':'waiting'};
}
async function cron({store,referee,env=process.env,request=rpc}){
  const {service,proof}=await openDelegate({store,referee,env,request});
  const {address}=service;
  check(await request('getGenesisHash',[])===GENESIS,'Invalid network.',503);
  const [treeState,balance]=await Promise.all([service.inspectTree(),request('getBalance',[address,{commitment:'finalized'}])]);
  const lamports=balance.value;
  check(treeState.treeCreator===creator&&Number.isSafeInteger(lamports),'Unknown tree or balance.',503);
  const enabled=env.CNFT_DELEGATE===address&&treeState.treeDelegate===address&&lamports>=990880&&
    treeState.numMinted<treeState.totalMintCapacity;
  const minted=Number(treeState.numMinted);
  const summary={address,proof,lastCheck:Date.now(),enabled,lamports,minted};
  await store.update(statusKey,()=>summary);
  if(!enabled)return {address,enabled};
  const queue=require('./mint-queue.cjs').queue(store,referee,request,address);
  const result=await require('./hosted-mint.cjs').runHosted({store,referee,request,service,queue});
  return {address,enabled,...result};
}
module.exports={openDelegate,cron,publicStatus};
