'use strict';
const assert=require('node:assert/strict');
const load=require('node:module').createRequire(require.resolve('../dist/bubblegum.cjs'));
const {issuer}=load('./bubblegum.cjs');
const {GENESIS}=load('./transfers.cjs');
const {createUmi}=load('@metaplex-foundation/umi-bundle-defaults');
const {mplBubblegum,findTreeConfigPda,getTreeConfigAccountDataSerializer,Version,DecompressibleState,
  MPL_BUBBLEGUM_PROGRAM_ID,getMintV2InstructionDataSerializer}=load('@metaplex-foundation/mpl-bubblegum');
const bs58=load('bs58').default;
const umi=createUmi('https://rpc.invalid').use(mplBubblegum());
const mintKey=umi.eddsa.generateKeypair();
const random=()=>umi.eddsa.generateKeypair().publicKey;
const tree=random(),owner=random(),address=mintKey.publicKey,blockhash=random();
const [config]=findTreeConfigPda(umi,{merkleTree:tree});
const info={treeCreator:random(),treeDelegate:address,isPublic:false,version:Version.V2,
  totalMintCapacity:16384n,numMinted:10n,isDecompressible:DecompressibleState.Disabled};
let genesis=GENESIS,txStatus=null,program=MPL_BUBBLEGUM_PROGRAM_ID,signed;
let blockValid=false,treeHistory=Array.from({length:10},(_,i)=>({signature:'old-'+i}));
const sent=[];
const simulation={err:null,fee:5000,accounts:[{lamports:1000000}]};
async function rpc(method,params){
  switch(method){
    case 'getGenesisHash':return genesis;
    case 'getAccountInfo':{
      assert.equal(params[0],config);
      const bytes=Buffer.from(getTreeConfigAccountDataSerializer().serialize(info));
      return {value:{owner:program,data:[bytes.toString('base64'),'base64']}};
    }
    case 'getLatestBlockhash':return {value:{blockhash,lastValidBlockHeight:12345}};
    case 'simulateTransaction':
      assert.deepEqual(params,[signed.wire,{encoding:'base64',sigVerify:true,
        commitment:'confirmed',accounts:{encoding:'base64',addresses:[address]}}]);
      return {value:simulation};
    case 'sendTransaction':
      assert.equal(params[1].encoding,'base64');
      sent.push(params[0]);return signed.signature;
    case 'getSignatureStatuses':
      assert.deepEqual(params,[[signed.signature],{searchTransactionHistory:true}]);
      return {value:[txStatus]};
    case 'isBlockhashValid':assert.equal(params[0],blockhash);return {value:blockValid};
    case 'getSignaturesForAddress':assert.equal(params[0],tree);return treeHistory;
    case 'getTransaction':assert.equal(params[0],signed.signature);return null;
    default:throw Error('Unexpected RPC method '+method);
  }
}
(async()=>{
  const args={tree,secret:Buffer.from(mintKey.secretKey).toString('base64'),rpc};
  const service=issuer(args);
  assert.equal(service.address,address);
  const data={owner,uri:'https://example.org/result.json',name:'Proof of Bunt',digest:'00abcdef'.repeat(8)};
  data.resultMemo='NCFO3:result:'+data.digest+':24:0';
  signed=await service.prepare(data);
  assert.equal(await service.simulate(signed),simulation);
  assert.equal(sent.length,0);
  const bytes=Buffer.from(signed.wire,'base64');
  const tx=umi.transactions.deserialize(new Uint8Array(bytes));
  assert(umi.eddsa.verify(tx.serializedMessage,tx.signatures[0],address));
  assert.equal(bs58.encode(tx.signatures[0]),signed.signature);
  const {accounts,instructions}=tx.message;
  assert.equal(tx.message.blockhash,blockhash);
  assert.equal(instructions.length,2);
  assert.equal(tx.signatures.length,1);
  const [memo,ix]=instructions,metas=ix.accountIndexes.map(i=>accounts[i]);
  assert.equal(accounts[memo.programIndex],'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
  assert.equal(memo.accountIndexes.length,0);
  assert.equal(Buffer.from(memo.data).toString(),data.resultMemo);
  assert.equal(accounts[ix.programIndex],MPL_BUBBLEGUM_PROGRAM_ID);
  assert.deepEqual([metas[0],metas[1],metas[2],metas[4],metas[5],metas[6],metas[13]],
    [config,address,address,owner,owner,tree,address]);
  const [mint]=getMintV2InstructionDataSerializer().deserialize(ix.data);
  assert.deepEqual(mint.discriminator,[120,121,23,146,173,110,199,205]);
  assert.equal(mint.assetDataSchema.__option,'None');
  assert.equal(mint.assetData.__option,'None');
  assert.equal(mint.metadata.isMutable,false);
  assert.equal(mint.metadata.sellerFeeBasisPoints,0);
  assert.equal(mint.metadata.uri,data.uri);
  assert.equal(mint.metadata.name,data.name);
  assert.deepEqual(mint.metadata.creators,[{address,share:100,verified:true}]);
  await service.send(signed);
  await issuer(args).send(signed);
  assert.deepEqual(sent,[signed.wire,signed.wire]);
  for(const [state,result] of [[null,'pending'],[{confirmationStatus:'confirmed',err:null},'pending'],
    [{confirmationStatus:'finalized',err:{}},'failed'],[{confirmationStatus:'finalized',err:null},'confirmed']]){
    txStatus=state;assert.equal(await service.status(signed.signature),result);
  }
  txStatus=null;
  assert.equal(await service.expired(signed.wire,[signed.signature]),true);
  blockValid=true;assert.equal(await service.expired(signed.wire,[signed.signature]),false);
  blockValid=false;treeHistory.push({signature:signed.signature});
  assert.equal(await service.expired(signed.wire,[signed.signature]),false);
  treeHistory.pop();
  await assert.rejects(service.send({...signed,signature:'other'}),/mismatch/);
  bytes[bytes.length-3]^=1;
  await assert.rejects(service.send({...signed,wire:bytes.toString('base64')}),/mismatch/);
  await assert.rejects(service.prepare({...data,digest:'n/a'}),/digest/);
  for(const resultMemo of [null,'x'+data.resultMemo,'NCFO3:result:other',data.resultMemo+'é',
      data.resultMemo.padEnd(401,'a')]){
    await assert.rejects(service.prepare({...data,resultMemo}),/memo/);
  }
  await assert.rejects(service.prepare({...data,name:'🎮'.repeat(9)}),/name/);
  await assert.rejects(service.prepare({...data,uri:'http://unsafe.invalid'}),/URI/);
  for(const [key,bad,error] of [['version',Version.V1,/private/],['isPublic',true,/private/],
    ['treeDelegate',random(),/Unauthorized/],['numMinted',info.totalMintCapacity,/full/]]){
    const prior=info[key];info[key]=bad;
    await assert.rejects(service.prepare(data),error);info[key]=prior;
  }
  program=random();
  await assert.rejects(service.prepare(data),/configuration/);
  genesis='other';
  await assert.rejects(service.simulate(signed),/Mainnet/);
  await assert.rejects(service.prepare(data),/Mainnet/);
  await assert.rejects(service.send(signed),/Mainnet/);
  await assert.rejects(service.status(signed.signature),/Mainnet/);
  assert.equal(sent.length,2);
  console.log('PASS offline Bubblegum V2 signed result memo and mint, simulation, winner ownership, private tree, exact retry and finalized status');
})().catch(e=>{console.error(e);process.exitCode=1});
