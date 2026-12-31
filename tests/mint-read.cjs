'use strict';
const assert=require('node:assert/strict');
const load=require('node:module').createRequire(require.resolve('../dist/mint-read.cjs'));
const {readMint}=load('./mint-read.cjs');
const {createUmi}=load('@metaplex-foundation/umi-bundle-defaults');
const {none,some,keypairIdentity,transactionBuilder}=load('@metaplex-foundation/umi');
const {mplBubblegum,mintV2,MPL_BUBBLEGUM_PROGRAM_ID,getLeafSchemaSerializer,
  findLeafAssetIdPda}=load('@metaplex-foundation/mpl-bubblegum');
const bs58=load('bs58').default;
const umi=createUmi('https://rpc.invalid').use(mplBubblegum());
umi.use(keypairIdentity(umi.eddsa.generateKeypair()));
const random=()=>umi.eddsa.generateKeypair().publicKey;
const issuer=umi.identity.publicKey,tree=random(),owner=random(),name='Proof of Bunt',uri='https://example.org/trophy';
const resultMemo='NCFO3:result:'+('a'.repeat(64))+':1449:1425';
const memo={instruction:{programId:'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr',
  keys:[],data:Buffer.from(resultMemo)},signers:[],bytesCreatedOnChain:0};
const nonce=22n,zero=new Uint8Array(32);
const [assetId]=findLeafAssetIdPda(umi,{merkleTree:tree,leafIndex:nonce});
const serialize=fields=>getLeafSchemaSerializer().serialize({__kind:'V2',id:assetId,owner,delegate:owner,
  nonce,dataHash:zero,creatorHash:zero,collectionHash:zero,assetDataHash:zero,flags:0,...fields});
async function fixture(metadata={},args={}){
  const mint=mintV2(umi,{treeCreatorOrDelegate:umi.identity,merkleTree:tree,leafOwner:owner,leafDelegate:owner,
    metadata:{name,uri,isMutable:false,sellerFeeBasisPoints:0,collection:none(),
      creators:[{address:issuer,verified:true,share:100}],...metadata},...args})
    .addRemainingAccounts({signer:umi.identity,isWritable:false});
  const tx=await transactionBuilder([memo]).add(mint).setBlockhash(random()).buildAndSign(umi);
  const {header,accounts:accountKeys,instructions,blockhash:recentBlockhash,version}=tx.message;
  const message={header,accountKeys,recentBlockhash,addressTableLookups:[],instructions:instructions.map(i=>({
    programIdIndex:i.programIndex,accounts:i.accountIndexes,data:bs58.encode(i.data)}))};
  const signature=bs58.encode(tx.signatures[0]);
  const raw={slot:88,version,transaction:{message,signatures:[signature]},
    meta:{err:null,returnData:{programId:MPL_BUBBLEGUM_PROGRAM_ID,data:[Buffer.from(serialize()).toString('base64'),'base64']}}};
  const rpc=async(method,params)=>{
    assert.equal(method,'getTransaction');
    assert.deepEqual(params,[signature,{encoding:'json',commitment:'finalized',maxSupportedTransactionVersion:0}]);
    return raw;
  };
  return {raw,verify:overrides=>readMint({issuer,tree,name,uri,owner,resultMemo,signature,rpc,...overrides}),
    expected:{signature,assetId,slot:88}};
}
(async()=>{
  const {verify,expected,raw}=await fixture();
  assert.deepEqual(await verify(),expected);
  for(const override of [{issuer:random()},{tree:random()},{owner:random()},{resultMemo:resultMemo+' '},
    {name:'Other'},{uri:'https://example.org/other'}])await assert.rejects(verify(override),/mismatch|Unexpected/);
  for(const metadata of [{isMutable:true},{sellerFeeBasisPoints:25},{creators:[]}]){
    await assert.rejects((await fixture(metadata)).verify(),/metadata/);
  }
  await assert.rejects((await fixture({},{assetData:some(zero)})).verify(),/metadata/);
  await assert.rejects((await fixture({},{leafDelegate:random()})).verify(),/accounts/);
  const {meta,transaction:{message}}=raw;
  meta.returnData.data[0]=Buffer.from(serialize({id:random()})).toString('base64');
  await assert.rejects(verify(),/leaf/);
  delete meta.returnData;
  await assert.rejects(verify(),/leaf/);
  const inner={programIdIndex:message.instructions[1].accounts[9],
    data:bs58.encode(Buffer.concat([Buffer.alloc(8),serialize(),Buffer.alloc(32)]))};
  meta.innerInstructions=[{index:1,instructions:[inner]}];
  assert.deepEqual(await verify(),expected);
  inner.programIdIndex=0;
  await assert.rejects(verify(),/leaf/);
  message.recentBlockhash=random();
  await assert.rejects(verify(),/issuer signature/);
  message.instructions[0].accounts=[0];
  await assert.rejects(verify(),/memo/);
  message.header.numRequiredSignatures=2;
  await assert.rejects(verify(),/transaction/);
  meta.err={};
  await assert.rejects(verify(),/Finalized/);
  console.log('PASS offline finalized cNFT, memo, mint V2, owner, metadata, issuer signature and leaf checks');
})().catch(e=>{console.error(e);process.exitCode=1});
