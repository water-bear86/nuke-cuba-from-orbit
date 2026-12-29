'use strict';
const {randomBytes}=require('node:crypto');
const {ENTRY,PRIZE,POT,HOUSE,check,prove}=require('./transfers.cjs');
const {name,start,playPitch,forfeit,summary,TURN,DAY}=require('./rounds.cjs');
const HOUR=3600000,BOOK='crown-mainnet-v3',uid=()=>randomBytes(12).toString('hex');
function empty(){
  return {at:0,pot:0,house:0,king:null,streaks:{},rooms:{},jobs:{},events:[],total:0};
}
function leaders(book){
  // The settlement order breaks equal lengths, including same-millisecond results.
  return Object.values(book.streaks).sort((a,b)=>b.streak-a.streak||a.achieved-b.achieved);
}
function queue(book,id,kind,to,amount,now){
  check(!book.jobs[id]&&Number.isSafeInteger(amount)&&amount>0,'Invalid payout.',409);
  book.jobs[id]={id,kind,to,amount,created:now};
}
function notify(book,event){book.events=[event,...book.events].slice(0,6)}
function cancelBids(book){
  for(const r of Object.values(book.rooms)){
    if(r.bid&&r.bid!==book.king?.id&&['open','sign'].includes(r.phase)){
      r.phase='closed';delete r.funding;
    }
  }
}
function crown(book,w,at){
  book.king={id:uid(),wallet:w.wallet,name:w.name,owner:w.owner,since:at,ends:at+HOUR};
  cancelBids(book);
}
function tick(book,now){
  book.at=Math.max(book.at,now);
  const king=book.king;
  if(!king||king.ends>now)return;
  const job='pot-'+king.id;
  queue(book,job,'crown',king.wallet,book.pot,king.ends);
  notify(book,{at:king.ends,kind:'crown',name:king.name,amount:book.pot,job});
  book.last={name:king.name,amount:book.pot,job,at:king.ends,streak:book.streaks[king.wallet].streak};
  book.pot=0;book.king=null;book.streaks={};cancelBids(book);
}
function settle(book,r){
  if(r.phase!=='play'||r.winner==null)return;
  const at=Math.max(r.ended,book.at);
  tick(book,at);
  const w=r.players[r.winner],king=book.king;
  const job='win-'+r.id;
  queue(book,job,'duel',w.wallet,PRIZE,at);
  r.phase='final';r.expires=at+DAY;r.job=job;
  book.house+=HOUSE;book.pot+=POT;book.total++;
  const loser=r.players[1-r.winner];
  delete book.streaks[loser.wallet];
  const streak=1+(book.streaks[w.wallet]?.streak||0);
  book.streaks[w.wallet]={wallet:w.wallet,name:w.name,owner:w.id,streak,achieved:book.total};
  const [leader]=leaders(book);
  // Beating the king breaks their streak. A third player can inherit the lead.
  if(king?.wallet!==leader.wallet)crown(book,leader,at);
  else if(w.wallet===king.wallet){king.name=w.name;king.owner=w.id}
  r.took=king?.wallet!==leader.wallet&&w.wallet===leader.wallet;
  r.crowned=king?.wallet!==leader.wallet?leader.name:null;
  r.streak=streak;
  notify(book,{at,kind:r.took?'take':'win',name:w.name,amount:PRIZE,job});
}
function reconcile(book,now){
  now=Math.max(now,book.at);
  const rooms=Object.values(book.rooms);
  // Order timeouts relative to the crown deadline, even after a late cron invocation.
  for(const r of rooms.filter(x=>x.phase==='play'&&x.deadline&&x.deadline<=now).sort((a,b)=>a.deadline-b.deadline)){
    forfeit(r,now);settle(book,r);
  }
  tick(book,now);
  for(const r of rooms){
    if(r.phase==='play'||r.funding?.wire)continue;
    if(r.expires<=now){
      if(r.phase==='final'||r.phase==='closed')delete book.rooms[r.id];
      else{r.phase='closed';r.expires=now+TURN;delete r.funding}
    }
  }
  for(const [id,job] of Object.entries(book.jobs)){
    if(job.paid&&job.created<now-3*DAY&&id!==book.last?.job)delete book.jobs[id];
  }
  return now;
}
function hillView(book,id){
  const {king,at,pot,total,last}=book,ranking=leaders(book);
  const mine=king?.owner===id;
  const rooms=Object.values(book.rooms);
  const own=rooms.filter(r=>r.phase!=='closed'&&r.players.some(p=>p.id===id));
  const show=r=>({id:r.id,phase:r.phase,bid:!!r.bid,names:r.players.map(p=>p.name),expires:r.expires});
  return {time:at,pot,total,network:'solana:mainnet',terms:{entry:ENTRY,prize:PRIZE,pot:POT,house:HOUSE},king:king&&{id:king.id,name:king.name,mine,since:king.since,ends:king.ends,
      streak:book.streaks[king.wallet].streak},
    last:last&&{...last,paid:book.jobs[last.job]?.paid},
    leaders:ranking.slice(0,5).map(w=>({name:w.name,streak:w.streak,king:king?.wallet===w.wallet})),
    own:own.filter(r=>r.phase!=='final').map(show),
    latest:own.filter(r=>r.phase==='final').sort((a,b)=>b.ended-a.ended).slice(0,3).map(show),
    bids:mine?rooms.filter(r=>r.phase==='open'&&r.bid===king.id).map(show):[],
    open:rooms.filter(r=>r.phase==='open'&&!r.bid&&r.players[0].id!==id).slice(-6).map(show)};
}
function view(book,r,id,bank){
  const data=summary(r,id,book.at);
  const {seat}=data;
  const funding=r.funding;
  return {...data,phase:r.phase,bid:!!r.bid,king:book.king?.name,pot:book.pot,took:r.took,crowned:r.crowned,streak:r.streak,
    canAccept:!!(r.bid&&book.king?.owner===id&&r.bid===book.king.id),
    signed:!!funding?.sigs[seat],payment:r.deposit,paid:book.jobs[r.job]?.paid,
    entry:seat>=0&&r.phase==='sign'&&!funding.sigs[seat]?bank.entry(r):undefined,
    fundingId:funding?.hash.blockhash};
}
function verifyOp(body){
  for(const key of ['price','entry','amount','stake','fee','pot','payout','winner','wallet'])
    check(!Object.hasOwn(body,key),'Match terms are fixed.');
}
function find(book,code){
  check(typeof code==='string'&&/^[0-9a-f]{24}$/.test(code)&&book.rooms[code],'Challenge not found.',404);
  return book.rooms[code];
}
function freeSeat(book,wallet,id,skip){
  check(!Object.values(book.rooms).some(r=>r.id!==skip&&['sign','confirm','play','open'].includes(r.phase)
    &&r.players.some(p=>p.wallet===wallet||p.id===id)),'Finish or cancel your open duel first.',409);
}
function league(store,bank,clock){
  const change=async mutator=>store.update(BOOK,async (book=empty())=>{
    if(bank){
      book.vault??=bank.vault;book.houseAddress??=bank.house;
      check(book.vault===bank.vault&&book.houseAddress===bank.house,'Treasury mismatch.',503);
    }
    const now=reconcile(book,clock());
    if(mutator)await mutator(book,now);
    return book;
  });
  // No RPC sends occur in a retryable storage callback. Persist a unique
  // transaction first, then broadcast. A second worker can only replay it.
  async function drain(book,only){
    const work=[
      ...Object.values(book.rooms).filter(r=>r.phase==='confirm'&&(!only||only===r.id)).map(r=>({room:r.id,tx:r.funding})),
      ...Object.values(book.jobs).filter(j=>!j.paid&&(!only||j.id==='win-'+only)).map(j=>({job:j.id,tx:j.tx}))
    ].slice(0,8);
    for(const item of work){
      try{
        let tx=item.tx;
        if(item.job&&!tx){
          const job=book.jobs[item.job];
          if(!job||job.paid)continue;
          const prepared=await bank.withdrawal(job);
          book=await change(b=>{
            const j=b.jobs[item.job];
            if(j&&!j.paid&&!j.tx)j.tx=prepared;
          });
          tx=book.jobs[item.job]?.tx;
          if(!tx)continue;
        }
        const status=await bank.advance(tx);
        if(status==='pending')continue;
        if(status==='review'){console.error('Check unconfirmed withdrawal',item.job);continue}
        book=await change((b,now)=>{
          if(item.room){
            const r=b.rooms[item.room];
            if(r?.phase!=='confirm'||r.funding.sig!==tx.sig)return;
            delete r.funding;
            if(status==='failed'){r.phase='closed';r.expires=now+TURN;return}
            r.deposit=tx.sig;r.phase='play';start(r,now);
          }else{
            const j=b.jobs[item.job];
            if(j?.tx?.sig!==tx.sig)return;
            if(status==='paid')j.paid=tx.sig;
            delete j.tx;
          }
        });
      }catch(e){console.error('Mainnet settlement pending',e.name)}
    }
    return book;
  }
  async function request(body,id){
    const received=clock();
    verifyOp(body);
    const {action,room:code}=body;
    if(body.network!==undefined)check(body.network==='solana:mainnet','Mainnet only.');
    if(body.cluster!==undefined)check(body.cluster==='mainnet-beta','Mainnet only.');
    const freshEntry=async now=>({hash:await bank.latest(),sigs:[null,null],checkAt:now+50000});
    check(bank||action==='board'||action==='tick','Mainnet entries are closed.',503);
    if(action==='board'||action==='tick'){
      const current=await store.read(BOOK);
      if(!current)return {...hillView({...empty(),at:clock()},id),enabled:!!bank};
      check(!bank||current.vault===bank.vault&&current.houseAddress===bank.house,'Treasury mismatch.',503);
      const now=clock();
      const due=current.king?.ends<=now||
        Object.values(current.rooms).some(r=>r.phase==='play'?r.deadline&&r.deadline<=now:r.phase!=='confirm'&&r.expires<=now);
      let book=due?await change():{...current,at:Math.max(current.at,now)};
      if(action==='tick'&&bank)book=await drain(book);
      return {...hillView(book,id),enabled:!!bank};
    }
    const fresh=action==='create'||action==='bid',roomId=fresh?uid():code;
    let book=await change(async(b,now)=>{
      if(fresh){
        const wallet=prove(body.login,id,now);
        await bank.ready(b);
        freeSeat(b,wallet,id);
        check(wallet!==bank.house&&wallet!==bank.vault,'Choose a player wallet.');
        if(action==='bid'){
          check(b.king&&body.reign===b.king.id,'That reign ended.',409);
          check(b.king.wallet!==wallet&&b.king.owner!==id,'You hold the seat.');
          check(!Object.values(b.rooms).some(r=>r.bid===b.king.id&&['sign','confirm','play'].includes(r.phase)),'Seat battle in progress.',409);
        }
        const bid=action==='bid'?b.king.id:null;
        b.rooms[roomId]={id:roomId,mode:'sol',phase:'open',bid,round:0,
          expires:Math.min(now+TURN,bid?b.king.ends:Infinity),players:[{name:name(body.name),id,wallet}]};
        return;
      }
      const r=find(b,roomId),i=r.players.findIndex(p=>p.id===id);
      if(action==='status'){
        if(i>=0&&r.phase==='sign'&&now>=r.funding.checkAt){
          if(await bank.height()>r.funding.hash.lastValidBlockHeight)r.funding=await freshEntry(now);
          else r.funding.checkAt=now+10000;
        }
        return;
      }
      if(action==='cancel'){
        check((i>=0||r.bid&&b.king?.owner===id&&r.bid===b.king.id)&&['open','sign'].includes(r.phase),'Already underway.',409);
        r.phase='closed';r.expires=now+TURN;delete r.funding;return;
      }
      if(action==='join'){
        check(r.phase==='open'&&i===-1,'Seat unavailable.',409);
        const wallet=prove(body.login,id,now);
        check(wallet!==r.players[0].wallet&&wallet!==bank.house&&wallet!==bank.vault,'Use a different wallet from the host.');
        if(r.bid)check(b.king?.id===r.bid&&b.king.wallet===wallet&&b.king.owner===id,'Only the reigning king can accept.',403);
        freeSeat(b,wallet,id);
        const player=name(body.name);
        check(player!==r.players[0].name,'Pick a different player name.');
        r.players.push({name:player,id,wallet});r.phase='sign';r.expires=now+TURN;
        r.funding=await freshEntry(now);return;
      }
      check(i!==-1,'You are a spectator.',403);
      if(action==='sign'){
        if(['confirm','play','final'].includes(r.phase))return;
        check(r.phase==='sign','Entry closed.',409);
        if(r.bid)check(b.king?.id===r.bid,'That reign ended. Cancel this bid.',409);
        check(body.blockhash===r.funding.hash.blockhash,'Refresh before signing.',409);
        if(await bank.height()>r.funding.hash.lastValidBlockHeight){
          r.funding=await freshEntry(now);return;
        }
        await bank.ready(b);
        bank.authorize(r,i,body.signed);
        if(r.funding.wire)r.phase='confirm';
        return;
      }
      check(action==='pitch'||action==='swing','Ranked games require live swings.',409);
      if(r.phase==='final')return;
      check(r.phase==='play','Both entries must finalize first.',409);
      playPitch(r,i,body,now,received);
      settle(b,r);
    });
    const room=find(book,roomId);
    if(room.phase==='confirm'||room.phase==='final'&&!book.jobs[room.job]?.paid)book=await drain(book,roomId);
    const current=find(book,roomId),out=view(book,current,id,bank);
    const last=current.players[out.seat]?.last;
    if(action==='swing'&&last&&last.id===body.pitchId)out.call=last;
    return out;
  }
  return request;
}
module.exports={league,BOOK,HOUR,empty,reconcile,settle,hillView};
