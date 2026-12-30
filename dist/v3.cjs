'use strict';
// Unsigned Proof of Game transactions. There is no RPC or signing capability here.
const {createHash}=require('node:crypto');
const {address,isOffCurveAddress}=require('@solana/addresses');
const {AccountRole}=require('@solana/instructions');
const {compileTransaction,assertIsTransactionWithinSizeLimit}=require('@solana/transactions');
const {createTransactionMessage,setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,appendTransactionMessageInstruction}=require('@solana/transaction-messages');
const bs58=require('bs58').default;
const {FEE_ADDRESS,check,derive}=require('./transfers.cjs');
const Orbital=require('./orbital.js');
const SYSTEM='11111111111111111111111111111111';

const moves=['','left','right','bunt'];
// Millisecond timing occupies the upper 14 bits. A take has its own encoding.
function packShot(shot){
  if(shot===null)return 0xffff;
  check(Array.isArray(shot)&&shot.length===2,'Expected a swing or a take.');
  const [ms,move]=shot,tag=moves.indexOf(move);
  check(Number.isInteger(ms)&&ms>=0&&ms<=2000&&tag!==-1,'Invalid swing.');
  return (ms<<2)|tag;
}

function packTurn(turn,round){
  check(Number.isInteger(round)&&round>=0&&round<=0xffffffff,'Invalid inning.');
  check(Array.isArray(turn)&&turn.length===(round===0?6:1),'Incomplete turn.');
  const bytes=Buffer.alloc(turn.length*2);
  for(let i=0;i<turn.length;i++)bytes.writeUInt16LE(packShot(turn[i]),2*i);
  return bytes;
}

function fixed(input,size){
  check(input instanceof Uint8Array&&input.length===size,'Invalid byte length.');
  return Buffer.from(input);
}
function u32(value){
  check(Number.isInteger(value)&&value>=0&&value<=0xffffffff,'Expected an unsigned 32-bit integer.');
  const out=Buffer.alloc(4);
  out.writeUInt32LE(value);
  return out;
}
function reveal(seed,salt){
  return Buffer.concat([u32(seed),fixed(salt,16)]);
}
function commitment(seed,salt){
  return createHash('sha256').update(reveal(seed,salt)).digest();
}
function packRound({seed,inputs}){
  check(Array.isArray(inputs)&&inputs.length===2,'Both players are required.');
  const inning=inputs[0]?.length===6?0:1;
  return Buffer.concat([u32(seed),packTurn(inputs[0],inning),packTurn(inputs[1],inning)]);
}
function unpackRound(data){
  const n=data?.length===28?6:1,bytes=fixed(data,4+4*n);
  const turn=i=>Array.from({length:n},(_,j)=>{
    const shot=bytes.readUInt16LE(4+2*(i*n+j));
    check(shot<=8003||shot===0xffff,'Invalid shot code.');
    return shot===0xffff?null:[shot>>>2,moves[shot&3]];
  });
  return {seed:bytes.readUInt32LE(0),inputs:[turn(0),turn(1)]};
}
function number(value){
  const result=Number(value);
  check(Number.isSafeInteger(result),'Unsafe account value.');
  return result;
}
function readRecord(data){
  const b=fixed(data,256);
  check(b.subarray(0,4).equals(Buffer.from('NCF3'))&&b[228]<=3,'Unknown escrow record.');
  const key=i=>bs58.encode(b.subarray(i,i+32));
  return {
    id:b.subarray(4,16).toString('hex'),refundAt:number(b.readBigInt64LE(16)*1000n),
    stake:number(b.readBigUInt64LE(24)),referee:key(96),
    players:[{wallet:key(32),session:key(128)},{wallet:key(64),session:key(160)}],
    commitment:b.subarray(192,224),round:b.readUInt32LE(224),status:b[228],
    score:number(b.readBigUInt64LE(232)),deadline:number(b.readBigInt64LE(240))
  };
}

function transaction(program,payer,hash,accounts,data){
  let msg=setTransactionMessageFeePayer(address(payer),createTransactionMessage({version:'legacy'}));
  msg=setTransactionMessageLifetimeUsingBlockhash(hash,msg);
  const ix={programAddress:address(program),accounts,data};
  const tx=compileTransaction(appendTransactionMessageInstruction(ix,msg));
  assertIsTransactionWithinSizeLimit(tx);
  return tx;
}

// Opcode 6 can be simulated with signature verification disabled. It never
// includes the pot, either wallet, either session, the house or the referee.
const meta=(key,role)=>({address:address(key),role});
function verifyRound(program,payer,hash,round){
  const data=Buffer.concat([Buffer.from([6]),packRound(round)]);
  return transaction(program,payer,hash,[meta(SYSTEM,AccountRole.READONLY)],data);
}

function verifyGame(program,payer,hash,rounds){
  check(Array.isArray(rounds)&&rounds.length>0&&rounds.length<=96,'Expected 1 through 96 rounds.');
  const pieces=rounds.map((round,i)=>{
    const part=packRound(round);
    check(part.length===(i===0?28:8),'Incorrect round length.');
    return part;
  });
  return transaction(program,payer,hash,[meta(SYSTEM,AccountRole.READONLY)],Buffer.concat([Buffer.from([7]),...pieces]));
}
function payload(op,f){
  switch(op){
    case 0:return fixed(f.commitment,32);
    case 1:case 2:return Buffer.concat([u32(f.round),reveal(f.seed,f.salt),packTurn(f.inputs,f.round)]);
    case 3:case 5:return Buffer.alloc(0);
    case 4:
      check(f.round>0,'Expected an extra inning.');
      return Buffer.concat([u32(f.round),fixed(f.commitment,32)]);
    default:throw new Error('Unsupported escrow opcode.');
  }
}
function compile(room,op,payer,hash,fields={}){
  const {id,refundAt,stake,program,referee,escrow,players}=room;
  check(Array.isArray(players)&&players.length===2,'Expected two players.');
  const {WRITABLE,WRITABLE_SIGNER,READONLY,READONLY_SIGNER}=AccountRole;
  const posting=op===1||op===2;
  const accounts=[meta(escrow,WRITABLE),
    ...players.map(p=>meta(p.wallet,op===0?WRITABLE_SIGNER:WRITABLE)),
    meta(referee,posting||op===4?READONLY_SIGNER:READONLY),
    meta(FEE_ADDRESS,posting||op===5?WRITABLE:READONLY),meta(SYSTEM,READONLY),
    ...players.map((p,i)=>meta(p.session,op===i+1?READONLY_SIGNER:READONLY))];
  check(new Set([program,...accounts.map(a=>a.address)]).size===9,'Duplicate escrow account.');
  for(const i of [1,2,3,6,7])check(!isOffCurveAddress(accounts[i].address),'Expected a signer address.');
  const identity=Buffer.from(Orbital.call('rules.identity',{id,refundAt,stake}));
  const data=Buffer.concat([Buffer.from([op]),identity,payload(op,fields)]);
  return transaction(program,payer,hash,accounts,data);
}

module.exports={derive,compile,verifyRound,verifyGame,packRound,unpackRound,packShot,packTurn,commitment,readRecord};
