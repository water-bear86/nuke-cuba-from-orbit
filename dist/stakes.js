'use strict';
const Stakes=(()=>{
  const engine=typeof module==='undefined'?Orbital:require('./orbital.js');
  const config=engine.call('rules.config');
  Object.freeze(config.presets);
  return Object.freeze({...config,
    valid:value=>engine.call('rules.valid',value),
    parse:text=>engine.call('rules.parse',text),
    format:lamports=>engine.call('rules.format',lamports),
    terms:entry=>engine.call('rules.terms',entry)
  });
})();
if(typeof module!=='undefined')module.exports=Stakes;
