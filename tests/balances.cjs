'use strict';
const assert=require('node:assert/strict');
const {generateKeyPairSync}=require('node:crypto');
const load=require('node:module').createRequire(require.resolve('../dist/transfers.cjs'));
const bs58=load('bs58').default;
const {getCompiledTransactionMessageDecoder}=load('@solana/transaction-messages');
const {GENESIS,FEE_ADDRESS,escrow}=require('../dist/transfers.cjs');
const secret=generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64');
const address=()=>bs58.encode(generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).subarray(-32));
const wallet=address(),program=address(),stake=123400000,reserve=422300;
const host=stake+reserve+20000,guest=stake+reserve+10000;
let balance=host,network=GENESIS,rent=reserve,fee=10000,networkCalls=0,balances=0,prices=0;
async function read(method,params){
  switch(method){
    case 'getBalance':
      assert.deepEqual(params,[wallet,{commitment:'confirmed'}]);balances++;
      return {value:balance};
    case 'getGenesisHash':networkCalls++;return network;
    case 'getLatestBlockhash':return {value:{blockhash:address(),lastValidBlockHeight:50}};
    case 'getMinimumBalanceForRentExemption':assert.equal(params[0],0);return rent;
    case 'getFeeForMessage':{
      const tx=getCompiledTransactionMessageDecoder().decode(Buffer.from(params[0],'base64'));
      assert.equal(tx.header.numSignerAccounts,2);
      assert.equal(tx.staticAccounts[tx.instructions[0].programAddressIndex],program);
      assert(!tx.staticAccounts.includes(wallet));prices++;
      return {value:fee};
    }
    default:assert.fail('Unexpected RPC '+method);
  }
}
const create=()=>escrow(read,secret,FEE_ADDRESS,program);
(async()=>{
  const bank=create();
  const [asHost,asGuest]=await Promise.all([true,false].map(seat=>bank.checkFunds(wallet,stake,seat)));
  assert.deepEqual(asHost,{balance,required:host,stake,fees:20000,reserve});
  assert.deepEqual(asGuest,{balance,required:guest,stake,fees:10000,reserve});
  assert.equal(networkCalls,1);assert.equal(prices,2);assert.equal(balances,2);
  balance=guest;
  await assert.rejects(bank.checkFunds(wallet,stake,true),e=>e.status===409&&e.message.includes('0.1238423 SOL')&&e.message.includes('0.1238323 SOL')&&!e.message.includes(wallet));
  assert.equal((await bank.checkFunds(wallet,stake,false)).required,guest);
  for(balance of [0,stake,guest-1])await assert.rejects(bank.checkFunds(wallet,stake,false),{status:409});
  assert.equal(prices,2);assert.equal(balances,7);
  for(balance of [null,-1,NaN,'500000000',Infinity])await assert.rejects(bank.checkFunds(wallet,stake,false),{status:503});
  balance=host;
  for(const bad of [program,FEE_ADDRESS,bank.referee,'bad',null,'11111111111111111111111111111111']){
    await assert.rejects(bank.checkFunds(bad,stake,false),{status:400});
  }
  await assert.rejects(bank.checkFunds(wallet,'1',true),{status:400});
  await assert.rejects(bank.checkFunds(wallet,stake,undefined),{status:400});
  network='wrong';await assert.rejects(bank.checkFunds(wallet,stake,true),/Mainnet identity/);
  network=GENESIS;
  const bad=create();fee=null;
  await assert.rejects(bad.checkFunds(wallet,stake,true),{status:503});
  fee=10000;rent=null;
  await assert.rejects(bad.checkFunds(wallet,stake,true),{status:503});
  rent=reserve;assert.equal((await bad.checkFunds(wallet,stake,true)).balance,host);
  console.log('PASS fresh Mainnet balances, exact entry and claim fee quotes, rent floor, missing and malformed RPC responses');
})().catch(e=>{console.error(e);process.exitCode=1});
