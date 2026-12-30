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
  chip(wave,from,to,duration,level,delay,attack){
    const core=Orbital.wasm;
    const count=core.synthesize(wave,from,to,duration,attack,Math.floor(Math.random()*4294967296));
    if(!count)return;
    const buf=this.ctx.createBuffer(1,count,12000);
    buf.getChannelData(0).set(new Float32Array(core.memory.buffer,core.samples(),count));
    return this.play(buf,level,1,delay);
  }
  cue(name,params={}){
    if(!this.on)return;
    const layers=Orbital.call('audio.'+name,{...params,mode:this.mode});
    for(const [i,layer] of layers.entries()){
      if(typeof layer[0]==='string')this.sample(...layer);
      else{
        const track=this.chip(...layer);
        if(name==='pitch'&&!i)this.approach=track;
      }
    }
  }
  pickup(index){this.scene('locker');this.cue('pickup',{index})}
  pitch({wide,gold,duration},time=duration){this.cue('pitch',{wide,gold,duration:time})}
  swing(){this.cue('swing')}
  bat(index,bunt){this.stop(this.approach);this.cue('bat',{index,bunt})}
  blast(size=1){this.cue('blast',{size})}
  strike(index){this.cue('strike',{index})}
  ball(walk){this.cue('ball',{walk})}
  result({caught,home,bunt,before}){this.cue('result',{caught,home,bunt,before})}
  step(){this.cue('step')}
  jump(duration){this.cue('jump',{duration})}
  splash(){this.cue('splash')}
  rocket(){this.cue('rocket')}
  rewind(){this.scene('replay');this.cue('rewind')}
  ruling(){this.cue('ruling')}
  finish(won){this.scene('end');this.cue('finish',{won})}
}
