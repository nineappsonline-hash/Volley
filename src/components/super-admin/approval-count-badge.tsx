"use client";

import {cn} from "@/lib/utils";
import {useI18n} from "@/lib/i18n";

/** A positive value is always explicit; zero never occupies menu space. */
export function ApprovalCountBadge({count,unavailable=false,className}:{count?:number;unavailable?:boolean;className?:string}){
 const {lang}=useI18n();
 const ar=lang==="ar";
 if(count===undefined&&!unavailable||count!==undefined&&(!Number.isSafeInteger(count)||count<=0)&&!unavailable)return null;
 const display=unavailable?"—":count!>99?"99+":String(count);
 const label=unavailable?(ar?"العدد غير متاح حاليًا":"Count unavailable"):(ar?`${count} طلبات تحتاج مراجعة`:`${count} requests needing review`);
 return <span className={cn("inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 text-[11px] font-bold leading-none tabular-nums",unavailable?"border border-current opacity-70":"bg-primary text-primary-foreground",className)} title={label}>
  <bdi aria-hidden="true">{display}</bdi><span className="sr-only">{label}</span>
 </span>;
}
