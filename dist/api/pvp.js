'use strict';
const {storage}=require('../pvp-store.cjs');
const {handler,tag,check}=require('../showdown.cjs');
const {configuration,results}=require('../results.cjs');
const {lobbyChat}=require('../lobby-chat.cjs');
const production=process.env.VERCEL_ENV==='production';
const store=storage(production);
let config;
try{config=configuration()}catch{console.error('Trophy configuration invalid. Minting disabled.')}
const proofs=results(store,config);
const chat=lobbyChat(store);
const run=handler(store,undefined,Date.now,production?process.env.PVP_REFEREE_KEY:undefined,production?process.env.PVP_HOUSE_ADDRESS:undefined,production?process.env.PVP_ESCROW_PROGRAM:undefined,production?process.env.PVP_SPLIT_PROGRAM:undefined);
module.exports=async function pvp(req,res){
  res.setHeader('Cache-Control','private, no-store');
  try{
    if(req.method==='GET'){
      if(req.query?.publisher==='1'&&production&&config?.referee){
        const status=await require('../trophy-delegate.cjs').publicStatus(store,config.referee);
        return res.status(200).json(status);
      }
      if(['proof','metadata','card','replay','turns','ranked','trophy','mintQueue'].some(k=>Object.hasOwn(req.query||{},k)))return await proofs.serve(req.query,res);
      check(process.env.CRON_SECRET&&req.headers.authorization==='Bearer '+process.env.CRON_SECRET,'Private route.',401);
      let hill,tickError;
      try{hill=await run({action:'tick'},'cron')}catch(error){tickError=error}
      try{await proofs.settle()}catch{console.warn('Trophy processing deferred')}
      if(production&&config?.referee&&process.env.TROPHY_WRAP_KEY){
        try{
          const report=await require('../trophy-delegate.cjs').cron({store,referee:config.referee});
          console.info('Hosted trophy check',JSON.stringify(report));
        }catch{console.error('Hosted trophy check deferred')}
      }
      if(tickError)throw tickError;
      console.info('Match settlements checked',hill.enabled?'Mainnet':'entries closed');
      return res.status(200).json({ok:true});
    }
    check(req.method==='POST','Use POST.',405);
    check(req.headers['content-type']?.startsWith('application/json'),'Expected JSON.');
    check(!req.headers.origin||new URL(req.headers.origin).host===req.headers.host,'Wrong origin.',403);
    const token=req.headers['x-player'];
    check(typeof token==='string'&&/^[a-f0-9]{64}$/.test(token),'Open a new session.');
    const body=req.body;
    check(body&&typeof body==='object'&&JSON.stringify(body).length<=3500,'Invalid request.');
    check(body.action!=='tick','Private route.',403);
    const id=tag(token);
    if(body.action==='chat'){
      const board=await run({action:'lobby'},id);
      return res.status(200).json({chat:await chat.post(board.session,body.text,body.nonce)});
    }
    if(body.action==='trophy')return res.status(200).json(await proofs.claim(body,id,Date.now()));
    if(body.action==='trophyStatus')return res.status(200).json(await proofs.refresh(body.digest));
    const received=Date.now();
    const game=await run(body,id);
    // The final swing is already durable. Render the hit immediately and
    // publish its proof on the scorecard poll or scheduled settlement.
    const defer=body.action==='swing'&&game.splitProgram&&game.turnProof?.version===3;
    const response=defer?game:await proofs.present(game);
    if(body.action==='lobby'||body.action==='heartbeat'||
       response.mode==='sol'&&['open','sign','confirm'].includes(response.phase)){
      try{response.chat=await chat.read()}
      catch{console.warn('Lobby chat unavailable')}
    }
    res.setHeader('X-Pvp-Received',String(received));
    res.setHeader('X-Pvp-Sent',String(Date.now()));
    res.status(200).json(response);
  }catch(e){
    // The request can contain wallet proofs or a signed wire. Only log
    // known operation names and fixed categories, never raw error text.
    const action=req.body?.action;
    if(req.body?.mode==='sol'&&['presence','create','challenge','join','bid','preflight','sign','prepareClaim','claim'].includes(action)){
      const reason=e.code==='PVP_BUSY'?'contention':
        e.message?.startsWith('Wrong signer')?'signer':
        e.message?.startsWith('Wrong escrow')?'message':
        e.message?.startsWith('Refresh before signing')?'expired-approval':
        e.message?.startsWith('Insufficient SOL')?'balance':
        e.message?.startsWith('Opponent no longer')?'opponent-balance':
        e.rpcKind?'mainnet':'request';
      const detail=reason==='message'&&['version','blockhash','accounts','budget','fee','lighthouse','core'].includes(e.entryReason)?e.entryReason:'';
      console.warn('PvP entry or payout',action,Number.isInteger(e.status)?e.status:503,detail?reason+':'+detail:reason);
    }
    if(e.code==='PVP_BUSY'){
      res.setHeader('Retry-After','1');
      return res.status(409).json({error:e.message,code:'PVP_BUSY'});
    }
    if(!e.status)console.error('PvP request failed');
    res.status(e.status||503).json({error:e.status?e.message:'Server busy. Please retry.'});
  }
};
