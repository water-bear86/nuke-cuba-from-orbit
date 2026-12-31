'use strict';
// Verify one public receipt with no signing key or transaction submission.
const {createUmi}=require('@metaplex-foundation/umi-bundle-defaults');
const {none,createNoopSigner}=require('@metaplex-foundation/umi');
const {mplBubblegum,mintV2,MPL_BUBBLEGUM_PROGRAM_ID,getMintV2InstructionDataSerializer,
  getLeafSchemaSerializer,findLeafAssetIdPda}=require('@metaplex-foundation/mpl-bubblegum');
const bs58=require('bs58').default;
const umi=createUmi('https://rpc.invalid').use(mplBubblegum());
const memo='MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const check=(ok,message)=>{if(!ok)throw Error(message)};

async function readMint({signature,owner,uri,name,resultMemo,tree,issuer,rpc}){
  const sig=bs58.decode(signature);
  check(sig.length===64,'Invalid mint signature.');
  const raw=await rpc('getTransaction',[signature,{encoding:'json',commitment:'finalized',
    maxSupportedTransactionVersion:0}]);
  const {slot,meta,transaction,version='legacy'}=raw||{};
  check(Number.isSafeInteger(slot)&&slot>0&&meta?.err===null&&transaction?.signatures?.length===1&&
    transaction.signatures[0]===signature,'Finalized mint unavailable.');
  const {accountKeys:keys,instructions,header,recentBlockhash,addressTableLookups}=transaction.message;
  check((version===0||version==='legacy')&&!addressTableLookups?.length&&
    header.numRequiredSignatures===1&&header.numReadonlySignedAccounts===0&&keys[0]===issuer&&
    instructions.length===2,'Unexpected mint transaction.');
  const [note,ix]=instructions;
  check(keys[note.programIdIndex]===memo&&note.accounts.length===0&&
    Buffer.from(bs58.decode(note.data)).equals(Buffer.from(resultMemo)),'Result memo mismatch.');

  // Derive every expected account, including the tree config, optional account
  // placeholders and the verified creator's extra signer account.
  const signer=createNoopSigner(issuer);
  const metadata={name,uri,isMutable:false,sellerFeeBasisPoints:0,collection:none(),
    creators:[{address:issuer,verified:true,share:100}]};
  const [expected]=mintV2(umi,{payer:signer,treeCreatorOrDelegate:signer,merkleTree:tree,
    leafOwner:owner,leafDelegate:owner,metadata}).addRemainingAccounts({signer,isWritable:false}).getInstructions();
  check(keys[ix.programIdIndex]===MPL_BUBBLEGUM_PROGRAM_ID&&ix.accounts.length===expected.keys.length&&
    expected.keys.every(({pubkey},i)=>keys[ix.accounts[i]]===pubkey),'Mint accounts mismatch.');
  // Canonical bytes include the V2 discriminator and both absent asset-data fields.
  const expectedBytes=getMintV2InstructionDataSerializer().serialize({metadata});
  check(Buffer.from(bs58.decode(ix.data)).equals(expectedBytes),'Mint metadata mismatch.');
  const message=umi.transactions.serializeMessage({version,header,accounts:keys,blockhash:recentBlockhash,
    addressLookupTables:[],instructions:instructions.map(i=>({programIndex:i.programIdIndex,
      accountIndexes:i.accounts,data:bs58.decode(i.data)}))});
  check(umi.eddsa.verify(message,sig,issuer),'Invalid issuer signature.');

  // The no-collection V2 mint emits the leaf in its first inner noop. A
  // compression program's later noop is a different event.
  const inner=meta.innerInstructions?.find(group=>group.index===1)?.instructions?.[0];
  const returned=meta.returnData;
  let bytes;
  if(inner&&keys[inner.programIdIndex]===expected.keys[9].pubkey){
    bytes=bs58.decode(inner.data).slice(8);
  }else{
    check(returned?.programId===MPL_BUBBLEGUM_PROGRAM_ID&&returned.data?.[1]==='base64',
      'Missing Bubblegum leaf.');
    bytes=Buffer.from(returned.data[0],'base64');
  }
  const [leaf]=getLeafSchemaSerializer().deserialize(bytes);
  check(leaf.__kind==='V2'&&leaf.owner===owner&&leaf.delegate===owner&&
    leaf.id===findLeafAssetIdPda(umi,{merkleTree:tree,leafIndex:leaf.nonce})[0],'Mint leaf mismatch.');
  return {signature,assetId:leaf.id,slot};
}
module.exports={readMint};
