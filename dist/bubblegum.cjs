'use strict';
// Server only. This signer pays for one Bubblegum mint, never for escrow.
// Umi builds and signs locally. Every network request goes through the host RPC.
const {createUmi}=require('@metaplex-foundation/umi-bundle-defaults');
const {keypairIdentity,publicKey,none,transactionBuilder}=require('@metaplex-foundation/umi');
const {mplBubblegum,mintV2,findTreeConfigPda,getTreeConfigAccountDataSerializer,
  MPL_BUBBLEGUM_PROGRAM_ID,Version}=require('@metaplex-foundation/mpl-bubblegum');
const bs58=require('bs58').default;
const {GENESIS}=require('./transfers.cjs');
const {validMemo}=require('./trophies.cjs');
const memoProgram=publicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');

function ensure(ok,message){
  if(!ok)throw Error(message);
}

function issuer({tree,secret,rpc}){
  const umi=createUmi('https://rpc.invalid').use(mplBubblegum());
  const merkleTree=publicKey(tree);
  const [config]=findTreeConfigPda(umi,{merkleTree});
  const key=Buffer.from(secret,'base64');
  ensure(key.length===64&&key.toString('base64')===secret,'Invalid trophy issuer key.');
  umi.use(keypairIdentity(umi.eddsa.createKeypairFromSecretKey(new Uint8Array(key))));
  const address=umi.identity.publicKey;
  async function mainnet(){
    ensure(await rpc('getGenesisHash',[])===GENESIS,'Mainnet identity check failed.');
  }
  async function inspectTree(){
    const {value}=await rpc('getAccountInfo',[config,{encoding:'base64',commitment:'finalized'}]);
    ensure(value?.owner===MPL_BUBBLEGUM_PROGRAM_ID&&!value.executable&&value.data?.[1]==='base64',
      'Missing Bubblegum tree configuration.');
    const bytes=Buffer.from(value.data[0],'base64');
    const [entry]=getTreeConfigAccountDataSerializer().deserialize(bytes);
    // Kinobi deserializes the discriminator as ordinary data, so check it here.
    ensure(Buffer.from(entry.discriminator).equals(Buffer.from([122,245,175,248,171,34,0,207]))&&
      entry.version===Version.V2&&!entry.isPublic,'Expected a private Bubblegum V2 tree.');
    return entry;
  }
  async function checkTree(){
    const entry=await inspectTree();
    ensure([entry.treeCreator,entry.treeDelegate].includes(address),'Unauthorized trophy issuer.');
    ensure(entry.numMinted<entry.totalMintCapacity,'Trophy tree is full.');
  }
  async function prepare({owner,uri,name,digest,resultMemo}){
    const leafOwner=publicKey(owner);
    ensure(typeof digest==='string'&&/^[0-9a-f]{64}$/i.test(digest),'Invalid receipt digest.');
    ensure(validMemo(resultMemo,digest),'Invalid trophy result memo.');
    ensure(typeof name==='string'&&name.trim()&&Buffer.byteLength(name)<=32,'Invalid trophy name.');
    ensure(typeof uri==='string'&&Buffer.byteLength(uri)<=200&&URL.canParse(uri)&&
      new URL(uri).protocol==='https:','Invalid metadata URI.');
    await mainnet();
    await checkTree();
    const {value}=await rpc('getLatestBlockhash',[{commitment:'finalized'}]);
    // A single signature covers the public result and the immutable trophy.
    const memo={instruction:{programId:memoProgram,keys:[],data:Buffer.from(resultMemo)},
      signers:[],bytesCreatedOnChain:0};
    const mint=mintV2(umi,{
      merkleTree,leafOwner,leafDelegate:leafOwner,treeCreatorOrDelegate:umi.identity,
      metadata:{name,uri,sellerFeeBasisPoints:0,isMutable:false,collection:none(),
        creators:[{address,verified:true,share:100}]}
    }).addRemainingAccounts({signer:umi.identity,isWritable:false});
    const tx=await transactionBuilder([memo]).add(mint)
      .setBlockhash(value.blockhash).buildAndSign(umi);
    return {wire:Buffer.from(umi.transactions.serialize(tx)).toString('base64'),
      signature:bs58.encode(tx.signatures[0])};
  }
  async function simulate({wire}){
    await mainnet();
    const {value}=await rpc('simulateTransaction',[wire,{encoding:'base64',sigVerify:true,
      commitment:'confirmed',accounts:{encoding:'base64',addresses:[address]}}]);
    return value;
  }
  async function send({wire,signature}){
    // Retrying a persisted mint must never change its blockhash or resign it.
    const bytes=Buffer.from(wire,'base64');
    ensure(bytes.length<=1232&&bytes.toString('base64')===wire,'Invalid mint bytes.');
    const tx=umi.transactions.deserialize(new Uint8Array(bytes));
    const {accounts,instructions}=tx.message;
    const [note,ix]=instructions;
    const text=Buffer.from(note?.data||[]).toString('utf8');
    ensure(tx.signatures.length===1&&accounts[0]===address&&instructions.length===2&&
      accounts[note.programIndex]===memoProgram&&note.accountIndexes.length===0&&
      /^[ -~]{1,400}$/.test(text)&&text.startsWith('NCFO3:result:')&&/[0-9a-f]{64}/i.test(text)&&
      accounts[ix.programIndex]===MPL_BUBBLEGUM_PROGRAM_ID&&accounts[ix.accountIndexes[0]]===config&&
      accounts[ix.accountIndexes[6]]===merkleTree&&bs58.encode(tx.signatures[0])===signature&&
      bytes.equals(Buffer.from(umi.transactions.serialize(tx)))&&
      umi.eddsa.verify(tx.serializedMessage,tx.signatures[0],address),'Mint signature or message mismatch.');
    await mainnet();
    const result=await rpc('sendTransaction',[wire,{encoding:'base64',preflightCommitment:'confirmed',maxRetries:3}]);
    ensure(result===signature,'Unexpected mint transaction signature.');
    return result;
  }
  async function status(signature){
    await mainnet();
    const result=await rpc('getSignatureStatuses',[[signature],{searchTransactionHistory:true}]);
    const tx=result?.value?.[0];
    if(tx?.confirmationStatus!=='finalized'||tx.err===undefined){
      console.info('Trophy mint status',tx?.confirmationStatus==='confirmed'?'confirming':tx?'processing':'not-found');
      return 'pending';
    }
    return tx.err===null?'confirmed':'failed';
  }
  async function expired(wire,signatures){
    await mainnet();
    const all=[...new Set(signatures)];
    ensure(all.length<=8&&all.every(x=>typeof x==='string'),'Invalid mint history.');
    const tx=umi.transactions.deserialize(new Uint8Array(Buffer.from(wire,'base64')));
    const blockhash=tx.message.blockhash;
    ensure(typeof blockhash==='string','Invalid mint blockhash.');
    const [valid,history,treeState]=await Promise.all([
      rpc('isBlockhashValid',[blockhash,{commitment:'finalized'}]),
      rpc('getSignaturesForAddress',[merkleTree,{limit:1000,commitment:'finalized'}]),
      inspectTree()
    ]);
    const minted=Number(treeState.numMinted);
    if(valid?.value!==false||!Array.isArray(history)||
      !Number.isSafeInteger(minted)||history.length<minted)return false;
    if(history.some(row=>all.includes(row.signature)))return false;
    for(const signature of all){
      const [status,receipt]=await Promise.all([
        rpc('getSignatureStatuses',[[signature],{searchTransactionHistory:true}]),
        rpc('getTransaction',[signature,{encoding:'json',commitment:'finalized',maxSupportedTransactionVersion:0}])
      ]);
      if(status?.value?.[0]!==null||receipt!==null)return false;
    }
    return true;
  }
  return {address,prepare,simulate,send,status,expired,inspectTree};
}
module.exports={issuer};
