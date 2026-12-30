'use strict';
// Both the locker and batter draw the same Rust-authored pixel layers.
function batArt(){
  const {width,height,layers}=Orbital.call('bats.art');
  return layers.map(rects=>{
    const canvas=document.createElement('canvas');
    canvas.width=width;canvas.height=height;
    const context=canvas.getContext('2d');
    for(const [x,y,w,h,color] of rects){
      context.fillStyle=color;
      context.fillRect(x,y,w,h);
    }
    return canvas;
  });
}
class BatRack {
  constructor(onPick,onBack,sound){
    this.art=batArt();
    this.el=document.getElementById('locker');
    this.equip=document.getElementById('equip');
    this.sound=sound;
    this.slots=this.art.map((bat,i)=>{
      const button=document.createElement('button');
      button.className='slot';
      button.innerHTML='<img alt="" src="'+bat.toDataURL()+'"><span>0'+(i+1)+'</span>';
      button.onclick=()=>this.select(i);
      document.getElementById('rack').append(button);
      return button;
    });
    this.equip.onclick=()=>{if(!this.equip.disabled)onPick(this.index)};
    document.getElementById('leaveRack').onclick=onBack;
  }
  open(index,points){
    this.bats=Orbital.call('bats.locker',{points});
    this.el.hidden=false;
    document.getElementById('career').innerHTML='Career &nbsp;<b>'+points.toLocaleString('en-US')+' PTS</b>';
    this.slots.forEach((b,i)=>{
      const {label,locked}=this.bats[i];
      b.classList.toggle('locked',locked);
      b.setAttribute('aria-label',label);
    });
    this.select(index,false);
    this.equip.focus({preventScroll:true});
  }
  select(index,playSound=true){
    this.index=index;
    this.slots.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===index)));
    const {name,perk,locked,short}=this.bats[index];
    document.getElementById('batName').textContent=name;
    document.getElementById('perk').textContent=perk;
    this.equip.disabled=locked;
    this.equip.textContent=locked?short.toLocaleString('en-US')+' PTS TO GO':'Play ball';
    if(playSound)this.sound(index);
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
