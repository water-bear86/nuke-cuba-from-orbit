'use strict';

class Battleboard {
  static clock(expires,now){
    const seconds=Math.max(0,Math.ceil((expires-now)/1000));
    return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
  }
  static tick(container,now){
    for(const timer of container.querySelectorAll('.battleboard [data-expires]')){
      const end=Number(timer.dataset.expires);
      timer.textContent=this.clock(end,now);
      if(end<=now){
        const row=timer.closest('.bbRow');
        row.classList.add('bbExpired');
        row.querySelector('.bbMove').textContent='Expired';
        timer.removeAttribute('data-expires');
      }
    }
  }
  static render(info){
    const now=info.time??Date.now();
    const text=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const count=n=>Number.isSafeInteger(n)&&n>=0?n:0;
    const unique=rows=>Array.from(new Map((rows||[]).filter(x=>typeof x?.id==='string'&&/^[a-f\d]+$/i.test(x.id)).map(x=>[x.id,x])).values());
    const active=r=>!r.expires||r.expires>now;
    const own=unique(info.own),incoming=unique([...(info.incoming||[]),...(info.bids||[])]).filter(active),open=unique(info.open).filter(active);
    const rivals=unique(info.rivals);
    const online=Number.isSafeInteger(info.onlineCount)?count(info.onlineCount)+' online':rivals.length+' rival'+(rivals.length===1?'':'s')+' online';
    const badge=(id,king)=>king?
      '<svg class="bbBadge" viewBox="0 0 18 16" role="img" aria-label="King"><path fill="#f0801f" d="M2 5h14v6h-2v4H4v-4H2z"/><path fill="#ffdb3f" d="M0 3h2v2h2v2h2V5h2V1h2v4h2v2h2V5h2V3h2v6h-2v2H2V9H0zM4 12h10v2H4z"/><path fill="#fff8ad" d="M0 2h2v2H0zM8 0h2v2H8zM16 2h2v2h-2z"/><path fill="#f24b42" d="M8 7h2v2H8z"/></svg>':
      '<svg class="bbBadge cap'+(parseInt(id.slice(-2),16)%5)+'" viewBox="0 0 18 16" aria-hidden="true"><path fill="currentColor" d="M6 1h3v2h3v2h2v5h3v2H8v2H1V7h1V5h2V3h2z"/><path fill="#000041" opacity=".42" d="M1 8h2V5h2v5H4v2h4v2H1zM8 10h9v2H8z"/><path fill="#fffbea" d="M8 5h3v3H8zM5 9h9v1H5z"/></svg>';
    const action=(type,id,label,detail)=>'<button type="button" data-'+type+'="'+id+'" aria-label="'+label+' '+text(detail)+'">'+label+'</button>';
    const section=(label,rows,kind,content)=>rows.length?
      '<section class="bbGroup '+kind+'"><h3>'+label+' <span>'+rows.length+'</span></h3><ul>'+rows.map(content).join('')+'</ul></section>':'';
    const streak=n=>count(n)?count(n)+' in a row':'No streak';
    const offer=(r,mine=false,invite=false)=>{
      const host=r.names?.[0]||'Player';
      const name=mine?(r.names?.[1]||r.targetName||(r.bid?'King':'Open to all')):host;
      const amount=Stakes.format(r.terms.entry)+' SOL';
      const expires=Number.isSafeInteger(r.expires)&&(!mine||['open','sign'].includes(r.phase));
      const subtitle=mine?({sign:'Sign entry',confirm:'Confirming',play:'In play'}[r.phase]||'Waiting'):r.bid?'Seat bid · '+streak(r.streak):streak(r.streak);
      const button=mine?action('room',r.id,'View',name):!info.enabled?'Closed':own.length?'Busy':
        action('room',r.id,invite?'Accept':'Join',name+' at '+amount);
      return '<li class="bbRow"><div class="bbWho">'+badge(r.id,!!r.king||mine&&r.bid)+
        '<div><b>'+text(name)+'</b><small>'+subtitle+'</small></div></div>'+
        '<div class="bbStake">'+amount+(expires?'<time data-expires="'+r.expires+'">'+this.clock(r.expires,now)+'</time>':'')+
        '</div><div class="bbMove">'+button+'</div></li>';
    };
    const rival=r=>{
      const button=r.busy?'In game':own.length?'Busy':!info.enabled?'Closed':action('rival',r.id,'Challenge',r.name);
      return '<li class="bbRow bbRival'+(r.king?' bbKing':'')+'"><div class="bbWho">'+badge(r.id,r.king)+
        '<div><b>'+text(r.name)+'</b><small>'+streak(r.streak)+'</small></div></div><div class="bbMove">'+button+'</div></li>';
    };
    const empty=!own.length&&!incoming.length&&!open.length&&!rivals.length;
    return '<div class="battleboard"><div class="bbTop"><span>'+ (info.enabled?'Mainnet':'Entries closed')+
      '</span><span class="bbOnline">'+online+'</span></div>'+
      section('Your match',own,'bbMine',r=>offer(r,true))+
      section('Incoming',incoming,'bbInbox',r=>offer(r,false,true))+
      section('Open duels',open,'bbPublic',r=>offer(r))+
      section('Rivals',rivals,'bbPlayers',rival)+
      (empty?'<div class="bbEmpty"><div aria-hidden="true"><img src="ball.svg" alt="" width="54" height="54"></div>'+
        '<b>First up!</b><p>'+(info.enabled?'Post a duel or challenge a friend with a link.':'Ranked entries are closed. Free duels are open.')+'</p></div>':'')+
      '</div>';
  }
}
if(typeof module!=='undefined')module.exports=Battleboard;
