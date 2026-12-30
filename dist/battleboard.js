'use strict';
const boardEngine=typeof module==='undefined'?Orbital:require('./orbital.js');
class Battleboard {
  static clock(expires,now){return boardEngine.call('board.clock',{expires,now})}
  static tick(container,now){
    const timers=Array.from(container.querySelectorAll('.battleboard [data-expires]'));
    if(!timers.length)return;
    const ends=timers.map(el=>Number(el.dataset.expires));
    const updates=boardEngine.call('board.tick',{ends,now});
    timers.forEach((timer,i)=>{
      const {label,expired}=updates[i];
      timer.textContent=label;
      if(expired){
        const row=timer.closest('.bbRow');
        row.classList.add('bbExpired');
        row.querySelector('.bbMove').textContent='Expired';
        timer.removeAttribute('data-expires');
      }
    });
  }
  static setStake(container,stake){
    const value=boardEngine.call('board.stake',stake);
    for(const label of container.querySelectorAll('.bbChallengeStake'))label.textContent=value;
  }
  static render(info){return boardEngine.call('board.render',{...info,time:info.time??Date.now()})}
}
if(typeof module!=='undefined')module.exports=Battleboard;
