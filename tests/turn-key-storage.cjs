'use strict';
const assert=require('node:assert/strict');
// Match IndexedDB's asynchronous read and structured clone of CryptoKey.
module.exports=(saved=new Map())=>({
  open(){
    const request={result:{
      close(){},
      transaction(){
        const tx={objectStore:()=>({
          get(wallet){
            const read={result:structuredClone(saved.get(wallet))};
            queueMicrotask(()=>{read.onsuccess();tx.oncomplete()});
            return read;
          },
          add(pair,wallet){assert(!saved.has(wallet));saved.set(wallet,structuredClone(pair))}
        })};
        return tx;
      }
    }};
    queueMicrotask(()=>request.onsuccess());
    return request;
  }
});
