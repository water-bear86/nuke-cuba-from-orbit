(() => {
  const target = document.querySelector('#logo');
  const stamp = document.createElement('canvas');
  stamp.width=335; stamp.height=249;
  const ctx=stamp.getContext('2d');
  ctx.scale(.5,.5);
  // Sign-painted, stepped varsity lettering. All caps sit on a common 100 by 120 grid.
  const chars = {
    L:'M0 0H35V90H100V120H0Z',
    Y:'M0 0H35L50 42L65 0H100L67 75V120H33V75Z',
    P:'M0 0H82L100 18V64L82 82H35V120H0ZM35 27V55H65V27Z',
    S:'M17 0H100V29H34V46H83L100 63V103L83 120H0V91H66V74H17L0 57V17Z',
    ':':'M0 25H30V55H0ZM0 90H30V120H0Z',
    N:'M0 120V0H34L68 61V0H100V120H66L32 59V120Z',
    U:'M0 0H35V89H65V0H100V102L82 120H18L0 102Z',
    K:'M0 0H35V47H42L65 0H102L70 56L103 120H64L42 73H35V120H0Z',
    E:'M0 0H100V29H35V46H89V73H35V91H100V120H0Z',
    C:'M18 0H82L100 18V45H66V30H35V90H66V75H100V102L82 120H18L0 102V18Z',
    B:'M0 0H83L100 17V48L89 59L100 70V103L83 120H0ZM34 27V47H65V27ZM34 73V93H65V73Z',
    A:'M0 120V18L18 0H82L100 18V120H65V84H35V120ZM35 29V55H65V29Z',
    F:'M0 0H100V28H34V49H87V77H34V120H0Z',
    R:'M0 0H83L100 17V64L84 79L102 120H65L48 81H34V120H0ZM34 28V54H66V28Z',
    O:'M18 0H82L100 18V102L82 120H18L0 102V18ZM34 28V92H66V28Z',
    M:'M0 120V0H31L50 37L69 0H100V120H70V56L52 91H48L30 56V120Z',
    I:'M0 0H46V120H0Z',
    T:'M0 0H100V30H67V120H33V30H0Z'
  };
  function letters(word,x,y,w,h,gap,depth,palette,stroke){
    const units=[...word].reduce((a,b)=>a+(b===' '?33:b==='I'?46:100),0)+gap*(word.length-1);
    let p = new Path2D(),offset=0;
    for(const c of word){
      if(c!==' ')p.addPath(new Path2D(chars[c]),new DOMMatrix([w/units,0,-.17*h/120,h/120,x+offset*w/units,y]));
      offset+=(c===' '?33:c==='I'?46:100)+gap;
    }
    const grad=ctx.createLinearGradient(0,y,0,y+h);
    palette.forEach(([pos,color])=>grad.addColorStop(pos,color));
    ctx.lineJoin='round';
    function layer(d,fill,outline,width){
      ctx.save();ctx.translate(-d*.6,d);
      if(width){ctx.strokeStyle=outline;ctx.lineWidth=width;ctx.stroke(p)}
      ctx.fillStyle=fill;ctx.fill(p,'evenodd');ctx.restore();
    }
    for(let d=depth+5;d>=0;d-=2)layer(d,'#08052c','#08052c',stroke*1.7);
    for(let d=depth;d>=0;d-=2)layer(d,d>depth*.6?'#9b093a':'#e52729','#110629',stroke*.9);
    layer(0,grad,'#100a33',stroke);
    ctx.save();ctx.clip(p,'evenodd');ctx.translate(3,4);ctx.lineWidth=7;ctx.strokeStyle='#fffdda99';ctx.stroke(p);ctx.restore();
  }
  const ice=[[0,'#fffef2'],[.46,'#fffcec'],[.47,'#dcf4ff'],[.62,'#cbeaff'],[1,'#76baff']];
  const heat=[[0,'#fffe9a'],[.24,'#ffed49'],[.47,'#ffd61d'],[.48,'#ffad16'],[.75,'#ff8c16'],[1,'#ff4617']];
  function streak(x,y,dir){
    ctx.save(); ctx.translate(x,y);ctx.scale(dir,1);
    for(let i=0;i<3;i++){
      ctx.fillStyle=['#ffe255','#ff8b1f','#fe3934'][i];
      ctx.beginPath();ctx.moveTo(0,i*16);ctx.lineTo(72-10*i,16*i+3);ctx.lineTo(70-10*i,16*i+8);ctx.lineTo(-2,i*16+11);ctx.fill();
    }
    ctx.restore();
  }
  function star(x,y,d){
    ctx.save();ctx.translate(x,y);ctx.rotate(-.14);ctx.beginPath();
    for(let i=0;i<10;i++){const r=i%2?d*.46:d,a=i*Math.PI/5;ctx.lineTo(r*Math.sin(a),-r*Math.cos(a))}
    ctx.closePath();ctx.fillStyle='#ffdb29';ctx.fill();ctx.restore();
  }
  letters('TOLY PRESENTS:',173,9,362,33,14,4,heat,5);
  ctx.save();ctx.translate(21,42);ctx.scale(.934,.934);
  letters('NUKE',125,26,477,148,10,18,ice,10);
  letters('CUBA',72,199,561,172,9,19,heat,12);
  letters('FROM ORBIT',111,410,436,56,14,7,ice,7);
  streak(87,418,-1); streak(555,418,1);
  star(64,110,32);star(631,108,29);
  ctx.restore();
  const to=target.getContext('2d');to.imageSmoothingEnabled=false;to.drawImage(stamp,0,0,670,498);
  const sky=document.querySelector('#sky'), s=sky.getContext('2d');
  let seed=75621;
  const rnd=()=>((seed=seed*16807%2147483647)/2147483647);
  const stars=Array.from({length:106},()=>[rnd(),rnd()*.77,rnd(),rnd()*6.28]);
  const reduce=matchMedia('(prefers-reduced-motion:reduce)').matches;
  function glints(){
    if(document.hidden||document.querySelector('#cover').hidden)return;
    const w=sky.clientWidth,h=sky.clientHeight;
    if(w!==sky.width||h!==sky.height){sky.width=w;sky.height=h}
    s.clearRect(0,0,w,h);
    const now=reduce?0:performance.now()/1000;
    for(const [a,b,r,phi] of stars){
      if(w<h? b>.38:a>.47&&b>.17||a>.7||b>.68)continue;
      const x=Math.round(a*w),y=Math.round(b*h),k=(Math.sin(now*(.7+r)+phi)+1)*.5;
      const sz=Math.max(1,Math.round((.5+r)*Math.min(w,h)/520));
      s.globalAlpha=.15+.72*k;s.fillStyle=r>.6?'#fffce3':'#8e9aff';s.fillRect(x,y,sz,sz);
      if(r>.84&&k>.65){s.fillRect(x-sz,y,sz*3,sz);s.fillRect(x,y-sz*2,sz,sz*5)}
    }
  }
  glints();setInterval(glints,110);
})();
