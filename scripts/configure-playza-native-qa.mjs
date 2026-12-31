// Isolated frontend QA only. Never target the live Worker or real data.
import {readFileSync,writeFileSync} from "node:fs";
const file="cloudflare.config.ts",generated=readFileSync(file,"utf8");
if (!/\bname\s*:\s*["']playza-native-qa-web["']/.test(generated)) throw new Error("Refusing to configure any worker except playza-native-qa-web");
const blocks=[...generated.matchAll(/\benv\s*:\s*\{/g)];
if(blocks.length!==1)throw new Error("Unexpected Worker env block");
const values={
 PLAYZA_RUNTIME_ENABLED:"true",PLAYZA_MIGRATED_AUTH_ENABLED:"true",PLAYZA_APPLICATION_PREVIEW_ENABLED:"true",
 PLAYZA_WALLET_PREVIEW_ENABLED:"true",PLAYZA_NATIVE_MATCH_ENABLED:"true",
 PLAYZA_MIGRATED_AUTH_URL:"https://playza-native-qa-api.zaitandfilter.workers.dev",
 PLAYZA_RUNTIME_URL:"https://playza-native-qa-api.zaitandfilter.workers.dev",
 PLAYZA_QA_WEB:"true",NEXT_PUBLIC_SITE_URL:"https://playza-native-qa-web.zaitandfilter.workers.dev",
 NEXT_PUBLIC_SUPABASE_URL:"https://unused.invalid",NEXT_PUBLIC_SUPABASE_ANON_KEY:"disabled-in-native-qa",
};
const secretNames=["PLAYZA_MIGRATED_AUTH_SERVICE_KEY","PLAYZA_RUNTIME_SERVICE_KEY"];
const required=[...Object.keys(values),...secretNames];
for(const k of required)if(new RegExp("\\b"+k+"\\s*:").test(generated))throw new Error("Unexpected existing binding "+k);
const entries=[...Object.entries(values).map(([k,v])=>k+": bindings.text("+JSON.stringify(v)+"),"),...secretNames.map(k=>k+": bindings.secret(),")];
const at=blocks[0].index+blocks[0][0].length;
writeFileSync(file,generated.slice(0,at)+"\n        "+entries.join("\n        ")+"\n"+generated.slice(at));
console.log("Configured isolated Playza QA frontend only; no legacy credentials or production bindings.");
