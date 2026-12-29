'use strict';
// Dry, mono arcade audio. The small sample bank is 11 kHz, with guard
// intervals between one-shots. All other effects are made on the sound chip.
class ArcadeSound {
  static clips={
    mitt:[.075,.16],crack:[.335,.21],boom:[.645,.48],water:[1.225,.48],
    home:[1.805,1.24],slam:[3.145,1.32],swim:[4.565,1.34],walkoff:[6.005,1.38]
  };
  constructor(volume){
    this.Context=window.AudioContext||window.webkitAudioContext;
    this.volume=volume;
    this.sources=new Set();
    if(this.Context)this.file=fetch('arcade.mp3').then(r=>r.arrayBuffer()).catch(()=>null);
  }
  arm(){
    if(!this.Context||!this.volume)return;
    try{
      if(!this.ctx)this.setup();
      if(this.ctx.state!=='running')this.ctx.resume().catch(()=>{});
      this.on=true;
      this.setVolume(this.volume);
    }catch{this.on=false}
  }
  setup(){
    const c=this.ctx=new this.Context({latencyHint:'interactive'});
    this.input=c.createBiquadFilter();
    this.input.frequency.value=3700;this.input.Q.value=-4;
    const limit=c.createDynamicsCompressor();
    limit.threshold.value=-11;limit.knee.value=8;limit.ratio.value=8;
    limit.attack.value=.002;limit.release.value=.09;
    this.master=c.createGain();this.master.gain.value=0;
    this.input.connect(limit).connect(this.master).connect(c.destination);
    // Keep playing the synthesized layers if the optional samples fail.
    this.file.then(bytes=>bytes&&c.decodeAudioData(bytes)).then(bank=>{this.bank=bank}).catch(()=>{});
  }
  setVolume(value){
    this.volume=value;
    if(this.master)this.master.gain.setTargetAtTime(this.on?value*.006:0,this.ctx.currentTime,.008);
  }
  mute(){
    this.on=false;this.scene(this.mode);this.setVolume(this.volume);
  }
  scene(mode){
    this.mode=mode;
    for(const track of this.sources)this.stop(track);
  }
  stop(track){
    if(!this.sources.delete(track))return;
    const t=this.ctx.currentTime;
    track.gain.cancelScheduledValues(t);
    track.gain.setTargetAtTime(0,t,.004);
    track.src.stop(t+.022);
  }
  play(buffer,level,rate=1,delay=0,offset=0,length=buffer.duration){
    const c=this.ctx,src=c.createBufferSource(),v=c.createGain();
    const start=c.currentTime+delay,end=start+length/rate;
    src.buffer=buffer;src.playbackRate.value=rate;
    v.gain.value=0;
    v.gain.setValueAtTime(0,start);
    v.gain.linearRampToValueAtTime(level,start+.001);
    v.gain.setValueAtTime(level,Math.max(start+.001,end-.009));
    v.gain.linearRampToValueAtTime(0,end);
    src.connect(v).connect(this.input);
    const track={src,gain:v.gain};
    this.sources.add(track);
    src.onended=()=>this.sources.delete(track);
    src.start(start,offset,length);
    return track;
  }
  sample(name,level,rate=1,delay=0){
    if(this.on&&this.bank)return this.play(this.bank,level,rate,delay,...ArcadeSound.clips[name]);
  }
  // Stepped pitch, quantized amplitude and sample-and-hold noise give the
  // effects their cartridge character without a continuous background loop.
  chip(wave,from,to,duration,level,delay=0,attack=.002){
    if(!this.on)return;
    const rate=12000,buf=this.ctx.createBuffer(1,Math.ceil(rate*duration),rate);
    const data=buf.getChannelData(0),steps=Math.max(4,Math.round(duration*65));
    let phase=0,noise=0;
    for(let i=0;i<data.length;i++){
      const p=i/data.length,step=Math.floor(p*steps)/steps;
      phase+=from*Math.pow(to/from,step)/rate;
      if(phase>=1){phase-=1;noise=Math.random()*2-1}
      const x=wave==='noise'?noise:wave==='pulse'?(phase<.32?.92:-.43):
        wave==='tri'?Math.abs(phase*4-2)-1:Math.sin(phase*Math.PI*2);
      const env=Math.min(1,i/(rate*attack))*(1-p)**(wave==='noise'?1.65:.95);
      data[i]=Math.round(x*env*32)/32;
    }
    return this.play(buf,level,1,delay);
  }
  pickup(index){
    // The rack only hints at weight. Save the contact signature for a hit.
    this.scene('locker');
    const f=[385,431,462,362,330,309][index];
    this.chip('noise',2550,700,.034,.11);
    this.chip('tri',f,f*.69,.057,.13,.009);
  }
  pitch(p,duration=p.duration){
    if(!this.on||duration<.055)return;
    const len=Math.min(.38,duration);
    this.approach=this.chip('tri',p.wide?690:p.gold?1320:1050,p.wide?170:330,len,.105,duration-len,len*.42);
    this.chip('noise',2200,450,.095,.093);
  }
  swing(){this.chip('noise',3750,690,.135,.17,0,.018)}
  bat(index,bunt){
    this.stop(this.approach);
    const speed=(this.mode==='replay'?.78:1)*(bunt?1.18:1);
    const level=(this.mode==='replay'?.73:1)*(bunt?.52:1);
    const fx=(type,a,b,d,v,delay=0)=>this.chip(type,a*speed,b*speed,d/speed,v*level,delay/speed);
    const hit=(name,v,rate)=>this.sample(name,v*level,rate*speed);
    switch(index){
      case 0: // Wood: two short, dry transients and a hollow knock
        hit('crack',1.1,1.12);
        fx('noise',5300,960,.073,.59);
        fx('tri',580,108,.104,.37);
        fx('noise',3900,2200,.028,.28,.019);
        break;
      case 1: // Aluminium: hollow ping
        fx('noise',4100,1400,.055,.37);
        fx('sine',970,888,.266,.26);
        fx('sine',2150,2060,.164,.115);
        fx('tri',231,138,.093,.25);
        break;
      case 2: // Titanium: brighter, beating overtones
        fx('pulse',2710,1490,.061,.24);
        fx('sine',1580,1560,.33,.17);
        fx('sine',1603,1578,.26,.13);
        fx('sine',2740,2570,.221,.093);
        break;
      case 3: // Cork: a pair of springy pops
        hit('mitt',.65,1.34);
        fx('tri',555,134,.084,.47);
        fx('pulse',240,790,.129,.29,.067);
        break;
      case 4: // Rocket: ignition then sputtering exhaust
        fx('pulse',120,1100,.19,.26);
        fx('noise',4450,160,.47,.41,.021);
        for(let i=0;i<4;i++)fx('tri',198,74,.078,.29,.05+i*.064);
        break;
      case 5: // Prototype: charge, then a falling power zap
        fx('pulse',87,510,.205,.27);
        fx('tri',110,56,.52,.32);
        fx('pulse',1490,96,.395,.21,.134);
        break;
    }
  }
  blast(size=1){
    const speed=this.mode==='replay'?.85:1;
    this.sample('boom',.87*size,speed);
    this.chip('noise',4700*speed,235,.37/speed,.36*size);
    this.chip('tri',191,42,.245/speed,.33*size);
    this.chip('noise',1740,106,.231,.18*size,.114);
  }
  strike(n){this.blast(.5+n*.14)}
  ball(walk){
    this.sample('mitt',.67,1.1);
    this.chip('tri',320,walk?860:159,.134,.18);
  }
  result(f){
    if(f.caught){
      this.sample('mitt',.92,.95);
      this.chip('pulse',273,104,.127,.21);
    }else if(f.home){
      this.chip('pulse',389,1330,.18,.15);
      this.chip('noise',4160,410,.24,.15,.04);
      if(this.mode==='live')this.sample(f.before===7?'slam':'home',.39,1.18,.065);
    }else this.blast(f.bunt?.68:1);
  }
  step(){this.chip('noise',1330,540,.056,.135)}
  jump(duration){
    this.chip('tri',270,916,duration*.46,.138);
    this.chip('tri',938,130,duration*.54,.113,duration*.46);
    if(this.mode==='live')this.sample('swim',.42,1.18);
  }
  splash(){
    this.sample('water',.46,1.18);
    this.chip('noise',4900,690,.351,.23);
    this.chip('sine',232,641,.09,.18,.18);
    this.chip('sine',340,964,.11,.148,.28);
  }
  rocket(){
    this.chip('pulse',88,1680,1.12,.19,0,.24);
    this.chip('noise',630,3950,.94,.19,0,.32);
  }
  rewind(){
    this.scene('replay');
    this.chip('pulse',1270,290,.086,.115);
    this.chip('pulse',1270,290,.086,.095,.078);
  }
  ruling(){this.chip('tri',497,166,.085,.18)}
  finish(won){
    this.scene('end');
    if(won)this.sample('walkoff',.4,1.17);
    this.chip('pulse',won?319:520,won?1500:78,.39,.14);
  }
}
