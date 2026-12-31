'use strict';
// A 256-unit trading card. All lettering is drawn with a five-by-seven
// alphabet, so even an isolated NFT viewer needs no installed fonts.
const letters={
  A:[14,17,17,31,17,17,17],B:[30,17,17,30,17,17,30],C:[15,16,16,16,16,16,15],
  D:[30,17,17,17,17,17,30],E:[31,16,16,30,16,16,31],F:[31,16,16,30,16,16,16],
  G:[15,16,16,23,17,17,15],H:[17,17,17,31,17,17,17],I:[31,4,4,4,4,4,31],
  J:[7,2,2,2,2,18,12],K:[17,18,20,24,20,18,17],L:[16,16,16,16,16,16,31],
  M:[17,27,21,21,17,17,17],N:[17,25,25,21,19,19,17],O:[14,17,17,17,17,17,14],
  P:[30,17,17,30,16,16,16],Q:[14,17,17,17,21,18,13],R:[30,17,17,30,20,18,17],
  S:[15,16,16,14,1,1,30],T:[31,4,4,4,4,4,4],U:[17,17,17,17,17,17,14],
  V:[17,17,17,17,17,10,4],W:[17,17,17,21,21,21,10],X:[17,17,10,4,10,17,17],
  Y:[17,17,10,4,4,4,4],Z:[31,1,2,4,8,16,31],0:[14,17,19,21,25,17,14],
  1:[4,12,4,4,4,4,14],2:[14,17,1,2,4,8,31],3:[30,1,1,14,1,1,30],
  4:[2,6,10,18,31,2,2],5:[31,16,16,30,1,1,30],6:[14,16,16,30,17,17,14],
  7:[31,1,2,4,8,8,8],8:[14,17,17,14,17,17,14],9:[14,17,17,15,1,1,14],
  '-':[0,0,0,31,0,0,0],_:[0,0,0,0,0,0,31],'#':[10,10,31,10,31,10,10],
  '?':[14,17,1,2,4,0,4],'@':[14,17,23,21,23,16,14],
  a:[0,0,14,1,15,17,15],b:[16,16,30,17,17,17,30],c:[0,0,15,16,16,16,15],
  d:[1,1,15,17,17,17,15],e:[0,0,14,17,31,16,14],f:[6,9,8,30,8,8,8],
  g:[0,15,17,17,15,1,14],h:[16,16,30,17,17,17,17],i:[4,0,12,4,4,4,14],
  j:[2,0,6,2,2,18,12],k:[16,16,18,20,24,20,18],l:[12,4,4,4,4,4,14],
  m:[0,0,26,21,21,21,21],n:[0,0,30,17,17,17,17],o:[0,0,14,17,17,17,14],
  p:[0,30,17,17,30,16,16],q:[0,15,17,17,15,1,1],r:[0,0,22,25,16,16,16],
  s:[0,0,15,16,14,1,30],t:[8,8,30,8,8,9,6],u:[0,0,17,17,17,17,15],
  v:[0,0,17,17,17,10,4],w:[0,0,17,17,21,21,10],x:[0,0,17,10,4,10,17],
  y:[0,17,17,17,15,1,14],z:[0,0,31,2,4,8,31]
};
const ink='#0e092e',paper='#fffce6',sun='#ffdd34';
function path(d,fill,stroke='none',w=0){
  return '<path fill="'+fill+'" stroke="'+stroke+'" stroke-width="'+w+'" d="'+d+'"/>';
}
function label(text,x,y,height,maxWidth,fill,tilt=0,shadow=''){
  let width=0,d='';
  for(const ch of text){
    if(ch===' '){width+=4;continue}
    (letters[ch]||letters['?']).forEach((row,j)=>{
      for(let i=0;i<5;i++){
        if(!(row&(16>>i)))continue;
        const start=i;
        while(i<4&&row&(8>>i))i++;
        d+='M'+(width+start)+' '+j+'h'+(i-start+1)+'v1H'+(width+start)+'Z';
      }
    });
    width+=6;
  }
  width--;
  const sy=height/7,sx=Math.min(sy,maxWidth/width);
  const face=color=>path(d,color,color,.18);
  return '<g transform="translate('+x+' '+y+') skewX('+tilt+') scale('+sx+' '+sy+') translate('+(-width/2)+' 0)">'+
    (shadow?'<g transform="translate(0 .7)">'+face(shadow)+'</g>':'')+face(fill)+'</g>';
}
function star(x,y,size,color){
  return '<g transform="translate('+x+' '+y+') scale('+size/10+')">'+
    path('M-1 -5H1V-3H2V-2H5V0H4V1H3V3H4V5H2V4H1V3H-1V4H-2V5H-4V3H-3V1H-4V0H-5V-2H-2V-3H-1Z',color)+'</g>';
}
function shine(x,y,r){
  return '<g transform="translate('+x+' '+y+') scale('+r/5+')">'+
    path('M-1 -5H1V-2H2V-1H5V1H2V2H1V5H-1V2H-2V1H-5V-1H-2V-2H-1Z',paper)+'</g>';
}
function mirror(content){
  return content+'<g transform="translate(256 0) scale(-1 1)">'+content+'</g>';
}
// Trace the edge as a stepped contour so a medallion only needs one path.
function disc(r,color){
  let d='';
  for(let y=-r;y<r;y+=2){
    const x=2*Math.round(Math.sqrt(r*r-(y+1)**2)/2);
    d+=(d?'H':'M')+x+(d?'':' '+y)+'v2';
  }
  for(let y=r;y>-r;y-=2)d+='H'+(-2*Math.round(Math.sqrt(r*r-(y-1)**2)/2))+'v-2';
  return path(d+'Z',color);
}
function bat(){
  return '<g transform="translate(128 92) rotate(61)">'+
    path('M-5 -98H5V-96H9V-93H11V-56H10V-42H9V-30H8V-18H7V-4H6V13H5V89H8V96H6V98H-6V96H-8V89H-5V13H-6V-4H-7V-18H-8V-30H-9V-42H-10V-56H-11V-93H-9V-96H-5Z',ink)+
    path('M-5 -95H5V-93H8V-54H7V-38H6V-25H5V-10H4V5H3V91H6V95H-6V91H-3V5H-4V-10H-5V-25H-6V-38H-7V-54H-8V-93H-5Z','url(#wood)')+
    path('M-5 -92h3v30h-3zM-5 -58h3v6h-3z',paper)+
    path('M-8 -67h16v4h-16zM-8 -61h16v2h-16zM-3 54h6v36h-6z','#b73426')+
    path('M-3 55h6v4h-6zM-3 63h6v4h-6zM-3 71h6v4h-6zM-3 79h6v4h-6zM-3 87h6v4h-6z','#ffbe53')+'</g>';
}
function lamps(){
  let bulbs='';
  for(let j=0;j<3;j++)for(let i=0;i<5;i++)bulbs+='M'+(5*i)+' '+(5*j)+'h4v4h-4Z';
  return path('M27 94H31V147H27ZM24 105H34V108H24Z',ink)+
    '<g transform="translate(19 79) rotate(-12)">'+path('M-2 -2H26V16H-2Z','#5f52aa',ink,2)+
    path(bulbs,paper)+'</g>'+path('M27 114H29V137H27ZM29 112H31V115H29Z','#8f78c1');
}
function medal(){
  const seam=path('M-12 -29h4v6h-3v5h-3v7h-2v7h-1v8h1v7h2v7h3v5h3v6h-4v-5h-3v-5h-3v-7h-2v-8h-1v-8h1v-8h2v-7h3v-5h3Z','#c92b46')+
    path('M-17 -25h9v3h-9ZM-20 -18h9v3h-9ZM-23 -10h10v3h-10ZM-24 -2h10v3h-10ZM-23 6h10v3h-10ZM-21 14h10v3h-10ZM-17 21h9v3h-9Z','#f4514d');
  let edging='';
  for(let i=0;i<32;i++)edging+='<g transform="rotate('+(11.25*i)+')">'+path('M-1 -47H1V-44H-1Z',i%2?'#ba4b14':paper)+'</g>';
  return '<g transform="translate(128 96)">'+disc(54,ink)+disc(51,'url(#gold)')+disc(48,'#c05914')+
    disc(46,'url(#gold)')+edging+disc(42,ink)+disc(39,'#3d2861')+
    disc(37,'#1a1445')+disc(34,'#080522')+
    '<g transform="rotate(-23)">'+disc(32,'url(#pearl)')+
    path('M-27 -6h3v-7h3v-4h4v-4h4v-3h8v-3h13v3h7v3h-20v3h-8v4h-5v6h-3v6h-6Z','#fff')+
    seam+'<g transform="scale(-1 1)">'+seam+'</g></g>'+
    shine(-31,-35,9)+shine(35,24,5)+shine(24,-28,3)+'</g>';
}
function escape(text){
  return text.replace(/[^\x20-\x7e]/g,'?').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
}
function art(receipt,digest,bunts){
  if(typeof digest!=='string'||!/^[a-f0-9]{64}$/i.test(digest)||!['free','sol'].includes(receipt?.mode)||
    ![0,1].includes(receipt.winner)||receipt.players?.length!==2||!Array.isArray(receipt.rounds)||!receipt.rounds.length)
    throw Error('Expected a finished duel and a SHA-256 digest.');
  const players=receipt.players.map(({name,score})=>{
    if(typeof name!=='string'||!name.length||name.length>12||!Number.isSafeInteger(score?.feet)||score.feet<0)
      throw Error('Invalid trophy score.');
    // Use the names frozen at matchup. Legacy cards keep their original lettering.
    return {name:receipt.scoring===3?'@'+name:name.toUpperCase(),feet:score.feet};
  });
  const champ=players[receipt.winner],rival=players[1-receipt.winner];
  const badge=bunts?.[receipt.winner]?.count;
  const type=receipt.mode==='sol'?'RANKED':'FREE';
  const final=receipt.forfeit?'FORFEIT':'FINAL';
  const overtime=receipt.rounds.length>1?' OT '+(receipt.rounds.length-1):'';
  const score=champ.feet+' - '+rival.feet+' FT';
  const serial='#'+digest.slice(0,10).toUpperCase();
  // A match's digest controls the little lights, starfield and foil color.
  const bytes=Buffer.from(digest,'hex');
  const foil=['#84f6ff','#ffb1fc','#8cffc2','#ffd174'][bytes[31]%4];
  let sky='',stands='';
  for(let i=0;i<70;i++){
    const x=14+(i*61+bytes[i%32])%227,y=35+(i*31+bytes[(i+7)%32])%70;
    sky+='M'+x+' '+y+'h1v1h-1Z';
  }
  for(let i=0;i<116;i++){
    const x=12+i*2,y=142+(i*13+bytes[i%32])%15;
    stands+='M'+x+' '+y+'h2v2h-2Z';
  }
  const title=champ.name+' wins against '+rival.name+' / '+score+' / '+final+overtime+
    (badge?' / PROOF OF BUNT x'+Number(badge):'');
  return '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 256 256" role="img">'+
    '<title>'+escape(title)+'</title><desc>Nuke Cuba From Orbit / '+type+' / '+escape(title)+' / '+digest+'</desc>'+
    `<defs>
    <linearGradient id="dusk" x2="0" y2="1"><stop stop-color="#040631"/><stop offset=".38" stop-color="#292676"/><stop offset=".68" stop-color="#812f9f"/><stop offset=".86" stop-color="#ff4c68"/><stop offset="1" stop-color="#ffb13d"/></linearGradient>
    <linearGradient id="gold" x2=".32" y2="1"><stop stop-color="#fffbd5"/><stop offset=".26" stop-color="#ffc322"/><stop offset=".45" stop-color="#ffffa6"/><stop offset=".5" stop-color="#ffdf43"/><stop offset=".51" stop-color="#ff9316"/><stop offset=".88" stop-color="#ec6019"/><stop offset="1" stop-color="#ffd438"/></linearGradient>
    <linearGradient id="pearl" x2=".4" y2="1"><stop stop-color="#fffde4"/><stop offset=".55" stop-color="#fffce9"/><stop offset=".56" stop-color="#f1e7dc"/><stop offset=".82" stop-color="#d6dffa"/><stop offset=".83" stop-color="#a5b2dc"/><stop offset="1" stop-color="#7e83bc"/></linearGradient>
    <linearGradient id="wood"><stop stop-color="#ed8126"/><stop offset=".25" stop-color="#fff298"/><stop offset=".55" stop-color="#ffbe44"/><stop offset=".77" stop-color="#e77d24"/><stop offset="1" stop-color="#a7321f"/></linearGradient>
    <linearGradient id="ribbon" x2="0" y2="1"><stop stop-color="#ff7e4d"/><stop offset=".15" stop-color="#ff4736"/><stop offset=".52" stop-color="#fa2736"/><stop offset=".53" stop-color="#d81739"/><stop offset="1" stop-color="#9a1433"/></linearGradient>
    </defs>`+
    path('M0 0H256V256H0Z',ink)+path('M5 13H9V9H13V5H243V9H247V13H251V243H247V247H243V251H13V247H9V243H5Z','url(#gold)')+
    path('M9 14H14V9H242V14H247V242H242V247H14V242H9Z',ink)+
    path('M12 16H16V12H240V16H244V152H12Z','url(#dusk)')+
    path(sky,foil)+mirror(shine(26,57,3)+shine(85,42,3)+lamps())+
    mirror(path('M12 117H22V122H37V126H52V132H70V136H85V153H12Z','#612a83')+
      path('M12 125H21V129H34V133H49V137H66V141H92V144H128V161H12Z',ink)+
      path('M12 127H21V131H34V135H49V139H66V143H92V145H66V141H49V137H34V133H21V129H12Z',foil))+
    path(stands,'#594878')+mirror(bat())+medal()+
    mirror(star(25,23,9,sun)+star(59,89,12,sun)+shine(48,104,3)+shine(63,72,3))+
    label('NUKE CUBA FROM ORBIT',129,18,11,182,paper,-9,'#af263c')+
    mirror(path('M23 145H72V163H23L31 154Z','#c5213f',ink,3)+path('M52 152H77V164H69Z','#640d30'))+
    path('M53 132H203V156H53Z',ink,ink,4)+path('M53 132H203V156H53Z','url(#ribbon)',sun,1.5)+
    mirror(star(68,144,10,sun))+(badge?label('PROOF OF BUNT',129,138,11,104,paper,-9,'#8e1232'):
      label('WINNER',129,137,13,99,paper,-9,'#8e1232'))+
    label(champ.name,130,165,21,205,'url(#gold)',-9,'#922444')+
    label(score,128,193,11,188,paper)+label('VS '+rival.name,128,210,8,182,foil)+
    path('M16 225H240V226H16ZM16 228H240V229H16Z','#49386d')+
    label(type+' '+final+overtime,73,234,6.5,107,sun)+label(serial,193,234,6.5,87,foil)+'</svg>';
}
module.exports={art};
