'use strict';
// Read-only. Run "npm ci --prefix dist" once, then
// node scripts/check-ranked.cjs <receipt-sha256>
// Optional PVP_MAINNET_RPC selects an independent HTTPS Solana RPC.
const {checkRanked}=require('../dist/ranked-check.cjs');
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
async function main(hash){
  check(/^[a-f0-9]{64}$/.test(hash),'Usage: node scripts/check-ranked.cjs <receipt-sha256>');
  const response=await fetch('https://www.nukecubafromorbit.com/api/pvp?turns='+hash,
    {redirect:'error',signal:AbortSignal.timeout(15000)});
  check(response.ok,'Signed turns unavailable. HTTP '+response.status);
  const result=await checkRanked(hash,await response.json());
  console.log(JSON.stringify(result,null,2));
  if(!result.payout)process.exitCode=2;
}
if(require.main===module)main(process.argv[2]).catch(e=>{console.error(e.message);process.exitCode=1});
module.exports={checkRanked};
