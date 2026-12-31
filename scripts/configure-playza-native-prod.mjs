// Separate production standby frontend; no traffic until explicitly switched.
import {readFileSync,writeFileSync} from "node:fs";
const file="cloudflare.config.ts";let generated=readFileSync(file,"utf8");
if (!/\bname\s*:\s*["']playza-native-prod-web["']/.test(generated)) throw new Error("Refusing to configure any worker except playza-native-prod-web");
// workers.dev Worker-to-Worker fetch must explicitly use public routing.
// The API is still service-key protected and QA contains only fixtures.
if(/\bcompatibilityFlags\s*:\s*\[/.test(generated)){
 if(!generated.includes('"global_fetch_strictly_public"'))generated=generated.replace(/(\bcompatibilityFlags\s*:\s*\[)/,'$1"global_fetch_strictly_public", ');
}else{
 generated=generated.replace(/(\bname\s*:\s*["']playza-native-prod-web["']\s*,)/,'$1\n      compatibilityFlags: ["global_fetch_strictly_public"],');
}
if(!generated.includes('"global_fetch_strictly_public"'))throw new Error("Production fetch flag not configured");
const blocks=[...generated.matchAll(/\benv\s*:\s*\{/g)];
if(blocks.length!==1)throw new Error("Unexpected Worker env block");
const values={
 PLAYZA_RUNTIME_ENABLED:"true",PLAYZA_MIGRATED_AUTH_ENABLED:"true",PLAYZA_APPLICATION_PREVIEW_ENABLED:"true",
 PLAYZA_WALLET_PREVIEW_ENABLED:"true",PLAYZA_NATIVE_MATCH_ENABLED:"true",
 PLAYZA_MIGRATED_AUTH_URL:"https://playza-native-prod-api.zaitandfilter.workers.dev",
 PLAYZA_RUNTIME_URL:"https://playza-native-prod-api.zaitandfilter.workers.dev",
 PLAYZA_QA_WEB:"false",PLAYZA_CUTOVER_STANDBY:process.env.PLAYZA_RELEASE_ACTIVE==="true"?"false":"true",NEXT_PUBLIC_SITE_URL:"https://playza.life",
 NEXT_PUBLIC_SUPABASE_URL:"https://unused.invalid",NEXT_PUBLIC_SUPABASE_ANON_KEY:"disabled-in-native-qa",
};
// These values are provisioned in the production standby Worker as encrypted secrets; never embed them in source.
const secretNames=["PLAYZA_MIGRATED_AUTH_SERVICE_KEY","PLAYZA_RUNTIME_SERVICE_KEY","PLAYZA_RUNTIME_GOOGLE_CLIENT_ID","PLAYZA_RUNTIME_GOOGLE_CLIENT_SECRET"];
const required=[...Object.keys(values),...secretNames];
for(const k of required)if(new RegExp("\\b"+k+"\\s*:").test(generated))throw new Error("Unexpected existing binding "+k);
const entries=[...Object.entries(values).map(([k,v])=>k+": bindings.text("+JSON.stringify(v)+"),"),...secretNames.map(k=>k+": bindings.secret(),")];
const at=blocks[0].index+blocks[0][0].length;
writeFileSync(file,generated.slice(0,at)+"\n        "+entries.join("\n        ")+"\n"+generated.slice(at));
console.log("Configured Playza production frontend; explicit release mode controls standby.");
