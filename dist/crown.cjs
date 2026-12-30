'use strict';
const {randomBytes}=require('node:crypto');
const Stakes=require('./stakes.js');
const {check,checkPlayerWallet,prove}=require('./transfers.cjs');
const {name,start,playPitch,forfeit,summary,TURN,DAY}=require('./rounds.cjs');
const BOOK='crown-escrow-v2',uid=()=>randomBytes(12).toString('hex');
const ONLINE=90_000,SESSION=12*60*60*1000;
function forget(book,id){
  if(book.online)delete book.online[id];
  if(book.sessions)delete book.sessions[id];
}
function identity(book,id,body,now){
  const session=book.sessions?.[id];
  const wallet=body.login===undefined?session?.wallet:prove(body.login,id,now);
  check(wallet,'Sign in to your wallet again to play.',401);
  const player=name(body.name??session?.name);
  check((!session||session.wallet===wallet&&session.name===player)&&
    (body.sessionWallet===undefined||body.sessionWallet===wallet),
    'Wallet or player changed. Sign out and reconnect.',403);
  return {wallet,player};
}
function register(book,id,wallet,player,now){
  const players=book.online??={};
  const prior=players[id];
  // Public challenge IDs are ephemeral and never expose a session token or wallet.
  for(const [session,p] of Object.entries(players)){
    if(p.wallet===wallet&&session!==id)forget(book,session);
  }
  players[id]={id:prior?.wallet===wallet?prior.id:uid(),wallet,name:player,until:Math.min(now+ONLINE,book.sessions[id].until)};
}
const active=r=>['open','sign','confirm','play'].includes(r.phase);
function invited(book,r,id){
  return r.target?.owner===id||!!(r.bid&&book.king?.owner===id&&r.bid===book.king.id);
}
function empty(){
  return {at:0,house:0,king:null,streaks:{},rooms:{},events:[],total:0};
}
function leaders(book){
  // The settlement order breaks equal lengths, including same-millisecond results.
  return Object.values(book.streaks).sort((a,b)=>b.streak-a.streak||a.achieved-b.achieved);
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
  book.king={id:uid(),wallet:w.wallet,name:w.name,owner:w.owner,since:at};
  cancelBids(book);
}
function settle(book,r){
  if(r.phase!=='play'||r.winner==null)return;
  const at=Math.max(r.ended,book.at);
  book.at=at;
  const w=r.players[r.winner],king=book.king;
  r.phase='final';r.expires=at+3*DAY;
  book.total++;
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
  notify(book,{at,kind:r.took?'take':'win',name:w.name,amount:Stakes.terms(r.stake).prize,match:r.id});
}
function reconcile(book,now){
  now=Math.max(now,book.at);
  for(const [id,s] of Object.entries(book.sessions||{}))if(s.until<=now)forget(book,id);
  for(const [id,p] of Object.entries(book.online||{}))if(p.until<=now)delete book.online[id];
  const rooms=Object.values(book.rooms);
  // Apply forfeits in deadline order so the first player to reach a streak keeps priority.
  for(const r of rooms.filter(x=>x.phase==='play'&&x.deadline&&x.deadline<=now&&x.deadline<x.refundAt).sort((a,b)=>a.deadline-b.deadline)){
    forfeit(r,now);settle(book,r);
  }
  book.at=now;
  for(const r of rooms){
    if(r.phase==='play'&&now>=r.refundAt){r.phase='expired';r.ended=r.refundAt;r.expires=now+3*DAY}
    // Keep unclaimed funds reachable from Receipts until either exit finalizes.
    if(r.phase==='play'||r.funding?.wire||r.payout||r.deposit&&!r.paid&&!r.refunded)continue;
    if(r.expires<=now){
      if(['final','expired','closed'].includes(r.phase))delete book.rooms[r.id];
      else{r.phase='closed';r.expires=now+TURN;delete r.funding}
    }
  }
  return now;
}
function hillView(book,id){
  const {king,at,total}=book,ranking=leaders(book);
  const mine=king?.owner===id;
  const rooms=Object.values(book.rooms);
  const own=rooms.filter(r=>r.phase!=='closed'&&r.players.some(p=>p.id===id));
  const present=Object.entries(book.online||{}).filter(([,p])=>p.until>at);
  const busy=new Set(rooms.filter(active).flatMap(r=>r.players.map(p=>p.wallet)));
  const streak=wallet=>book.streaks[wallet]?.streak||0;
  const rivals=present.filter(([session])=>session!==id).map(([,p])=>({
    id:p.id,name:p.name,streak:streak(p.wallet),king:p.wallet===king?.wallet,busy:busy.has(p.wallet)
  })).sort((a,b)=>Number(a.busy)-Number(b.busy)||b.streak-a.streak||a.name.localeCompare(b.name));
  const me=book.online?.[id],session=book.sessions?.[id];
  const show=r=>({id:r.id,terms:Stakes.terms(r.stake),phase:r.phase,bid:!!r.bid,direct:!!r.target,queued:!!r.queued,
    targetName:r.target?.name,names:r.players.map(p=>p.name),expires:r.expires,
    streak:streak(r.players[0].wallet),king:r.players[0].wallet===king?.wallet});
  return {time:at,total,network:'solana:mainnet',terms:Stakes.terms(Stakes.defaultEntry),stakes:{presets:Stakes.presets,min:Stakes.min,max:Stakes.max,step:Stakes.step},king:king&&{id:king.id,name:king.name,mine,since:king.since,
      streak:book.streaks[king.wallet].streak},
    rivals,onlineCount:present.length,me:me?.until>at?{id:me.id,name:me.name,until:me.until}:null,
    session:session?.until>at?{name:session.name,wallet:session.wallet,until:session.until}:null,
    incoming:rooms.filter(r=>r.phase==='open'&&invited(book,r,id)).reverse().map(show),
    leaders:ranking.slice(0,5).map(w=>({name:w.name,streak:w.streak,king:king?.wallet===w.wallet})),
    own:own.filter(r=>!['final','expired'].includes(r.phase)).map(show),
    latest:own.filter(r=>['final','expired'].includes(r.phase)).sort((a,b)=>b.ended-a.ended).filter((r,i)=>i<3||!r.paid&&!r.refunded).map(show),
    bids:mine?rooms.filter(r=>r.phase==='open'&&r.bid===king.id).map(show):[],
    open:rooms.filter(r=>r.phase==='open'&&!r.bid&&!r.target&&r.players[0].id!==id).reverse().map(show)};
}
function view(book,r,id,bank){
  const data=summary(r,id,book.at);
  const {seat}=data;
  const funding=r.funding;
  return {...data,terms:Stakes.terms(r.stake),phase:r.phase,bid:!!r.bid,king:book.king?.name,took:r.took,crowned:r.crowned,streak:r.streak,
    canAccept:invited(book,r,id),direct:!!r.target,queued:!!r.queued,targetName:r.target?.name,
    signed:!!funding?.sigs[seat],payment:r.deposit,paid:r.paid,refunded:r.refunded,
    escrow:r.escrow,refundAt:r.refundAt,claimPending:!!r.payout,
    canRefund:!!r.deposit&&!r.paid&&!r.refunded&&book.at>=r.refundAt,
    entry:seat>=0&&r.phase==='sign'&&!funding.sigs[seat]?bank.entry(r):undefined,
    fundingId:funding?.hash.blockhash};
}
function verifyOp(body){
  for(const key of ['price','entry','amount','terms','fee','house','pot','prize','payout','winner','wallet'])
    check(!Object.hasOwn(body,key),'Match terms are fixed.');
  if(!['create','bid','challenge','join'].includes(body.action))check(!Object.hasOwn(body,'stake'),'Match terms are fixed.');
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
      book.program??=bank.program;book.referee??=bank.referee;book.houseAddress??=bank.house;
      check(book.referee===bank.referee&&book.program===bank.program&&book.houseAddress===bank.house,'Escrow configuration mismatch.',503);
    }
    const now=reconcile(book,clock());
    if(mutator)await mutator(book,now);
    return book;
  });
  // No RPC sends occur in a retryable storage callback. Persist a unique
  // transaction first, then broadcast. A second worker can only replay it.
  async function drain(book,only){
    const work=Object.values(book.rooms).filter(r=>(r.phase==='confirm'||r.payout)&&(!only||only===r.id));
    for(const room of work.slice(0,8)){
      try{
        const tx=room.payout||room.funding;
        const status=await bank.advance(tx);
        if(status==='pending')continue;
        book=await change((b,now)=>{
          const r=b.rooms[room.id];
          if(room.payout){
            if(r?.payout?.sig!==tx.sig)return;
            delete r.payout;
            if(status==='paid'){
              if(tx.op===3)r.refunded=tx.sig;
              else{r.paid=tx.sig;b.house+=Stakes.terms(r.stake).house}
              r.expires=now+3*DAY;
            }
            return;
          }
          if(r?.phase!=='confirm'||r.funding.sig!==tx.sig)return;
          delete r.funding;
          if(status==='failed'){r.phase='closed';r.expires=now+TURN;return}
          r.deposit=tx.sig;r.phase='play';start(r,now);
        });
      }catch(e){console.error('Mainnet settlement pending',e.name)}
    }
    return book;
  }
  // Never report an opponent's wallet balance to the other seat.
  async function funded(wallet,stake,host,own,skipShortHost=false){
    try{await bank.checkFunds(wallet,stake,host);return true}
    catch(e){
      if(skipShortHost&&host&&!own&&e.status===409)return false;
      if(!own&&e.status===409)check(false,'Opponent no longer has enough SOL. Choose another duel.',409);
      throw e;
    }
  }
  async function both(players,stake,seat,skipShortHost=false){
    const [hostReady]=await Promise.all(players.map((p,j)=>funded(p.wallet,stake,j===0,j===seat,skipShortHost)));
    return hostReady;
  }
  async function request(body,id){
    const received=clock();
    verifyOp(body);
    const {action,room:code}=body;
    if(body.network!==undefined)check(body.network==='solana:mainnet','Mainnet only.');
    if(body.cluster!==undefined)check(body.cluster==='mainnet-beta','Mainnet only.');
    let available=!!bank;
    if(action==='board'&&bank){try{await bank.lobbyReady()}catch{available=false}}
    const lobby=book=>({...hillView(book,id),enabled:available,feeWallet:bank?.house});
    const freshEntry=async now=>({hash:await bank.latest(),sigs:[null,null],checkAt:now+50000});
    check(bank||action==='board'||action==='tick','Mainnet entries are closed.',503);
    if(action==='board'||action==='tick'){
      const current=await store.read(BOOK);
      if(!current)return lobby({...empty(),at:clock()});
      check(!bank||current.referee===bank.referee&&current.program===bank.program&&current.houseAddress===bank.house,'Escrow configuration mismatch.',503);
      const now=clock();
      const due=Object.values(current.rooms).some(r=>r.phase==='play'?r.refundAt<=now||r.deadline&&r.deadline<=now:r.phase!=='confirm'&&(!r.deposit||r.paid||r.refunded)&&r.expires<=now);
      let book=due?await change():{...current,at:Math.max(current.at,now)};
      if(action==='tick'&&bank)book=await drain(book);
      return lobby(book);
    }
    if(['presence','heartbeat','offline'].includes(action)){
      const b=await change(async(book,now)=>{
        if(action==='offline'){forget(book,id);return}
        if(action==='heartbeat'){
          const s=book.sessions?.[id];
          if(s)register(book,id,s.wallet,s.name,now);
          return;
        }
        const player=name(body.name),wallet=prove(body.login,id,now);
        checkPlayerWallet(wallet,bank);
        await bank.checkFunds(wallet,Stakes.min,false);
        const sessions=book.sessions??={};
        for(const [other,s] of Object.entries(sessions)){
          if(other!==id&&s.wallet===wallet)forget(book,other);
        }
        sessions[id]={name:player,wallet,until:now+SESSION};
        register(book,id,wallet,player,now);
      });
      return lobby(b);
    }
    const fresh=['create','bid','challenge'].includes(action),proposedId=fresh?uid():code;
    const queued=action==='create'&&body.match===true;
    async function join(r,guest,now){
      if(!await both([r.players[0],guest],r.stake,1,queued)){
        // A confirmed shortfall invalidates only this unfunded public offer.
        r.phase='closed';r.expires=now+TURN;
        return false;
      }
      r.players.push(guest);r.phase='sign';r.expires=now+TURN;
      await bank.prepare(r,now);
      r.funding=await freshEntry(now);
      return true;
    }
    let offer,roomId;
    let book=await change(async(b,now)=>{
      // Re-select on every conditional write retry. All queued offers have the same lifetime.
      roomId=proposedId;
      if(fresh){
        check(Stakes.valid(body.stake),'Choose 0.01 to 5 SOL with up to four decimal places.');
        const {wallet,player}=identity(b,id,body,now);
        freeSeat(b,wallet,id);
        checkPlayerWallet(wallet,bank);
        if(queued){
          const candidates=Object.values(b.rooms).filter(r=>
            r.queued===true&&r.phase==='open'&&!r.bid&&!r.target&&r.expires>now&&r.stake===body.stake&&
            r.players[0].id!==id&&r.players[0].wallet!==wallet&&r.players[0].name!==player
          ).sort((a,b)=>a.expires-b.expires).slice(0,3);
          for(const r of candidates){
            if(await join(r,{name:player,id,wallet},now)){roomId=r.id;return}
          }
        }
        if(action==='bid'){
          check(b.king&&body.reign===b.king.id,'That reign ended.',409);
          check(b.king.wallet!==wallet&&b.king.owner!==id,'You hold the seat.');
          check(!Object.values(b.rooms).some(r=>r.bid===b.king.id&&['sign','confirm','play'].includes(r.phase)),'Seat battle in progress.',409);
        }
        let target;
        if(action==='challenge'){
          const rival=Object.entries(b.online||{}).find(([,p])=>p.id===body.target&&p.until>now);
          check(rival,'That player went offline.',409);
          const [owner,p]=rival;
          check(owner!==id&&p.wallet!==wallet,'Choose a different opponent.',409);
          check(p.name!==player,'Pick a different player name.',409);
          check(!Object.values(b.rooms).some(r=>active(r)&&r.players.some(x=>x.wallet===p.wallet||x.id===owner)),'That player is already in a duel.',409);
          target={owner,wallet:p.wallet,name:p.name};
        }
        await Promise.all([bank.ready(),funded(wallet,body.stake,true,true)]);
        const bid=action==='bid'?b.king.id:null;
        b.rooms[roomId]={id:roomId,mode:'sol',phase:'open',bid,target,queued,stake:body.stake,round:0,
          expires:now+TURN,players:[{name:player,id,wallet}]};
        return;
      }
      const r=find(b,roomId),i=r.players.findIndex(p=>p.id===id);
      if(r.target)check(i!==-1||r.target.owner===id,'Private challenge.',403);
      if(action==='status'){
        if(i>=0&&r.phase==='sign'&&now>=r.funding.checkAt){
          if(await bank.height()>r.funding.hash.lastValidBlockHeight)r.funding=await freshEntry(now);
          else r.funding.checkAt=now+10000;
        }
        return;
      }
      if(action==='cancel'){
        check((i>=0||invited(b,r,id))&&['open','sign'].includes(r.phase),'Already underway.',409);
        r.phase='closed';r.expires=now+TURN;delete r.funding;return;
      }
      if(action==='join'){
        check(r.phase==='open'&&i===-1,'Seat unavailable.',409);
        check(body.stake===r.stake,'Match the posted stake or refresh the offer.',409);
        const {wallet,player}=identity(b,id,body,now);
        checkPlayerWallet(wallet,bank);
        check(wallet!==r.players[0].wallet,'Use a different wallet from the host.');
        if(r.target)check(r.target.owner===id&&r.target.wallet===wallet,'Only the invited player can accept.',403);
        if(r.bid)check(b.king?.id===r.bid&&b.king.wallet===wallet&&b.king.owner===id,'Only the reigning king can accept.',403);
        freeSeat(b,wallet,id);
        check(player!==r.players[0].name,'Pick a different player name.');
        await join(r,{name:player,id,wallet},now);
        return;
      }
      check(i!==-1,'You are a spectator.',403);
      if(action==='prepareClaim'){
        offer=await bank.offer(r,i,now);
        r.offers??={};r.offers[i]=offer;
        return;
      }
      if(action==='claim'){
        if(!r.paid&&!r.refunded&&!r.payout)bank.claim(r,i,now,body.signed);
        return;
      }
      if(action==='preflight'){
        check(r.phase==='sign'&&body.blockhash===r.funding.hash.blockhash,'Refresh before signing.',409);
        if(await bank.height()>r.funding.hash.lastValidBlockHeight){
          r.funding=await freshEntry(now);return;
        }
        await both(r.players,r.stake,i);
        return;
      }
      if(action==='sign'){
        if(['confirm','play','final'].includes(r.phase))return;
        check(r.phase==='sign','Entry closed.',409);
        if(r.bid)check(b.king?.id===r.bid,'That reign ended. Cancel this bid.',409);
        check(body.blockhash===r.funding.hash.blockhash,'Refresh before signing.',409);
        if(await bank.height()>r.funding.hash.lastValidBlockHeight){
          r.funding=await freshEntry(now);return;
        }
        await Promise.all([bank.ready(),both(r.players,r.stake,i)]);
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
    if(room.phase==='confirm'||room.payout)book=await drain(book,roomId);
    const current=find(book,roomId),out=view(book,current,id,bank);
    if(offer)out.claim=offer.wire;
    const last=current.players[out.seat]?.last;
    if(action==='swing'&&last&&last.id===body.pitchId)out.call=last;
    return out;
  }
  return request;
}
module.exports={league,BOOK,empty,reconcile,settle,hillView};
