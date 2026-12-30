'use strict';
// Static Vercel Web Analytics. Only page paths belong in analytics. Duel links,
// local replays, proof IDs and wallet information must stay out of the event.
(() => {
  const {protocol,hostname,origin,pathname}=location;
  if(protocol!=='https:'||!(/^(www\.)?nukecubafromorbit\.com$/.test(hostname)||
      /^nuke-cuba-from-orbit(?:-[a-z0-9-]+)?\.vercel\.app$/.test(hostname)))return;
  if(!['/','/index.html','/verify.html'].includes(pathname))return;
  const src='/_vercel/insights/script.js';
  if(document.querySelector('script[src="'+src+'"]'))return;
  window.va=window.va||function(){(window.vaq=window.vaq||[]).push(arguments)};
  window.va('beforeSend',event=>{
    if(event.type!=='pageview')return null;
    return {type:'pageview',url:origin+pathname};
  });
  const script=document.createElement('script');
  script.src=src;
  script.referrerPolicy='no-referrer';
  script.defer=true;
  document.head.appendChild(script);
})();
