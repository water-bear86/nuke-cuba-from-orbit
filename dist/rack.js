'use strict';
// The rack and the batter use the same 32 x 112 pixel bats.
function batArt(id){
  const c=document.createElement('canvas');c.width=32;c.height=112;
  const ctx=c.getContext('2d'),ink='#110923';
  const rect=(x,y,w,h,col)=>{ctx.fillStyle=col;ctx.fillRect(x,y,w,h)};
  const body=[
    ['#703321','#b95f26','#ed9845','#ffd282','#fff3b3'],
    ['#35356b','#676f9d','#a0bad1','#e1faff','#fff'],
    ['#192469','#2268af','#31bbff','#6cffff','#fff'],
    ['#56213b','#b35b20','#fb9e20','#ffdf4d','#ffffba'],
    ['#462368','#833e94','#c560dd','#ffa1f3','#fff9ff'],
    ['#651138','#ba182c','#ff3832','#ff8055','#ffedd8']
  ][id];
  const grip=['#7e2f1f','#1153a5','#193067','#7a131c','#511880','#780123'][id];
  const gold='#ffd033',ice='#a5faff';
  function band(y,a,r,palette=body){
    const [dark,mid,base,light,shine]=palette;
    rect(15-r,y,2*r+2,a,ink);rect(16-r,y,2*r,a,dark);
    rect(16-r,y,2*r-2,a,mid);rect(17-r,y,Math.max(1,2*r-5),a,base);
    rect(17-r,y,Math.max(1,Math.round(r*.48)),a,light);rect(18-r,y,1,a,shine);
  }
  rect(11,3,10,2,ink);rect(9,4,14,3,ink);rect(8,6,16,3,ink);
  band(5,1,5);band(6,2,7);band(8,34,8);band(42,7,7);band(49,6,6);
  band(55,5,5);band(60,6,4);band(66,36,3);
  rect(11,100,10,2,ink);band(102,4,5);rect(11,106,10,2,ink);
  rect(12,72,8,28,ink);rect(13,73,6,26,grip);
  for(let y=74;y<98;y+=4){
    rect(13,y,3,1,'#ffffffad');rect(16,y-1,3,1,'#fff6');
    rect(13,y+1,3,1,'#160f3870');rect(16,y,3,1,'#160f3870');
  }
  rect(12,69,8,2,id===0?'#eab778':ice);
  function stripe(y,col){
    rect(8,y,16,3,col);rect(8,y,2,3,'#fff6');rect(20,y,4,3,'#22113666');
  }
  function motif(rows,y,col){
    rows.forEach((row,i)=>[...row].forEach((k,j)=>{
      if(k==='#')rect(16-Math.floor(row.length/2)+j,y+i,1,1,col);
    }));
  }
  if(id===0){
    for(const [x,y,n] of [[14,10,14],[18,16,13],[13,30,8],[16,32,13],[20,8,7]]){
      rect(x,y,1,n,'#94431a99');rect(x+1,y+1,1,n,'#ffce7277');
    }
    stripe(37,'#79282a');stripe(41,'#752729');
  }else if(id===1){
    stripe(10,'#1e469c');stripe(35,'#175eba');stripe(39,'#15206a');
    for(let i=0;i<3;i++){
      rect(9,20+i*4,5,2,'#1153a5');rect(14,19+i*4,5,2,'#1153a5');rect(19,18+i*4,5,2,'#1153a5');
    }
  }else if(id===2){
    stripe(11,ink);stripe(36,ink);
    motif(['     ####','    #### ','   ####  ','  ####   ',' ####    ','#########','   ##### ','   ####  ','  ####   ','  ###    ',' ##      ',' #       '],17,'#ffffff');
    rect(12,50,8,2,ice);rect(12,54,8,1,ice);
  }else if(id===3){
    band(3,5,5);rect(11,2,10,2,ink);stripe(9,'#c52532');stripe(37,'#b71937');
    for(let i=0;i<4;i++){
      rect(8,17+i*5,5,3,'#ca2521');rect(13,16+i*5,6,3,'#e8391f');rect(19,15+i*5,5,3,'#ac2227');
    }
  }else if(id===4){
    stripe(10,'#64f8ff');stripe(15,ink);
    for(let i=0;i<3;i++){rect(12,22+i*5,8,3,ink);rect(13,22+i*5,6,1,ice)}
    for(const x of [3,22]){
      rect(x,37,7,18,ink);rect(x+1,38,5,15,'#fc393a');rect(x+2,39,2,11,'#ffb741');
      rect(x+1,54,5,6,'#ff7b16');rect(x+2,54,3,9,'#fffb88');
    }
    stripe(39,'#ffe842');rect(12,56,8,4,ice);
  }else{
    stripe(9,gold);stripe(37,gold);stripe(41,'#ffe696');
    motif(['      #      ','     ###     ','     ###     ','    #####    ','#############',' ########### ','  #########  ','   #######   ','   #######   ','  #### ####  ','  ##     ##  '],18,gold);
    rect(11,51,10,3,gold);rect(12,60,8,3,gold);
  }
  return c;
}
class BatRack {
  constructor(onPick,onBack,sound){
    this.art=Ballgame.bats.map((_,i)=>batArt(i));
    this.el=document.getElementById('locker');
    this.equip=document.getElementById('equip');
    this.sound=sound;
    this.slots=Ballgame.bats.map((bat,i)=>{
      const button=document.createElement('button');
      button.className='slot';
      button.innerHTML='<img alt="" src="'+this.art[i].toDataURL()+'"><span>0'+(i+1)+'</span>';
      button.onclick=()=>this.select(i);
      document.getElementById('rack').append(button);
      return button;
    });
    this.equip.onclick=()=>{if(!this.equip.disabled)onPick(this.index)};
    document.getElementById('leaveRack').onclick=onBack;
  }
  open(index,points){
    this.points=points;
    this.el.hidden=false;
    document.getElementById('career').innerHTML='Career &nbsp;<b>'+points.toLocaleString('en-US')+' PTS</b>';
    this.slots.forEach((b,i)=>{
      const spec=Ballgame.bats[i],locked=spec.cost>points;
      b.classList.toggle('locked',locked);
      b.setAttribute('aria-label',spec.name+(locked?', unlocks at '+spec.cost+' career points':''));
    });
    this.select(index,false);
    this.equip.focus({preventScroll:true});
  }
  select(index,playSound=true){
    this.index=index;
    this.slots.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===index)));
    const spec=Ballgame.bats[index],short=spec.cost-this.points;
    document.getElementById('batName').textContent=spec.name;
    document.getElementById('perk').textContent=spec.perk;
    this.equip.disabled=short>0;
    this.equip.textContent=short>0?short.toLocaleString('en-US')+' PTS TO GO':'Play ball';
    if(playSound)this.sound(340+index*68,640+index*104,.117,.06,'triangle');
  }
  key(e){
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
      e.preventDefault();
      this.select((this.index+(e.key==='ArrowLeft'?-1:1)+this.slots.length)%this.slots.length);
      this.slots[this.index].focus({preventScroll:true});
    }else if((e.code==='Enter'||e.code==='Space')&&this.slots.includes(document.activeElement)){
      e.preventDefault();
      const i=this.slots.indexOf(document.activeElement);
      if(i===this.index)this.equip.click();else this.select(i);
    }
  }
}
