'use strict';
const {createHash}=require('node:crypto');

const KEY='lobby-chat-v1';
const LIFE=60*60*1000;
const WINDOW=60*1000;
const LIMIT=30;
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status})};

function lobbyChat(store,clock=Date.now){
  function publicView(state){
    const now=clock();
    return {messages:(state?.messages||[])
      .filter(m=>m&&Number.isSafeInteger(m.at)&&m.at>now-LIFE&&m.at<=now+5000)
      .slice(-LIMIT).map(({id,name,text,at})=>({id,name,text,at}))};
  }
  return {
    async read(){return publicView(await store.read(KEY))},
    async post(session,text,nonce){
      const now=clock();
      if(!session||!Number.isSafeInteger(session.until)||session.until<=now||typeof session.wallet!=='string'||
         !/^[A-Za-z0-9_]{2,12}$/.test(session.name||''))fail('Sign in to chat.',401);
      if(typeof text!=='string')fail('Write a message.');
      const message=text.trim().replace(/\s+/g,' ');
      if(message.length<2||[...message].length>160||Buffer.byteLength(message)>640)
        fail('Keep messages between 2 and 160 characters.');
      if(typeof nonce!=='string'||!/^[a-f0-9]{16}$/.test(nonce))fail('Retry your message.');
      const author=createHash('sha256').update(session.wallet).digest('hex');
      const updated=await store.update(KEY,current=>{
        const messages=(current.messages||[]).filter(m=>m?.at>now-LIFE).slice(-LIMIT+1);
        if(messages.some(m=>m.author===author&&m.nonce===nonce))return current;
        const recent=Object.fromEntries(Object.entries(current.recent||{})
          .filter(([,v])=>v?.window>now-WINDOW));
        const previous=recent[author];
        if(previous&&now-previous.at<5000)fail('Wait a moment before sending another message.',429);
        if(previous&&previous.count>=5)fail('Chat limit reached. Try again in a minute.',429);
        recent[author]={at:now,window:previous?.window||now,count:(previous?.count||0)+1};
        messages.push({id:author.slice(0,8)+nonce,name:session.name,text:message,at:now,author,nonce});
        return {messages,recent};
      });
      return publicView(updated);
    }
  };
}
module.exports={lobbyChat};
