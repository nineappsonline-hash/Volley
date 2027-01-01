"use client";

import {useQuery} from "@tanstack/react-query";
import {applicationRequest,useCloudflareApplication} from "@/lib/cloudflare/application-client";

export const approvalCountKeys=["payments","subscriptions","venues","owners","payouts","academies","training","shop","reports","refunds"] as const;
export type ApprovalCountKey=(typeof approvalCountKeys)[number];
export type ApprovalCounts=Record<ApprovalCountKey,number>;

export const approvalCountsQueryKey=["admin-approval-counts"] as const;
export const approvalCountsChangedEvent="playza:approval-counts-changed";

export function useAdminApprovalCounts(admin=true){
 const native=useCloudflareApplication();
 return useQuery({
  queryKey:approvalCountsQueryKey,
  enabled:native&&admin,
  queryFn:async({signal})=>{
   const data=await applicationRequest<{counts:ApprovalCounts}>("/api/cloudflare/account/admin-management",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"approval-counts"}),signal});
   if(!data?.counts||approvalCountKeys.some(k=>!Number.isSafeInteger(data.counts[k])||data.counts[k]<0))throw new Error("APPROVAL_COUNTS_UNAVAILABLE");
   return data.counts;
  },
  staleTime:30_000, refetchInterval:60_000, refetchIntervalInBackground:false,
  refetchOnWindowFocus:true, retry:0,
 });
}

export function sumApprovalCounts(counts:ApprovalCounts|undefined,keys:readonly ApprovalCountKey[]=approvalCountKeys):number|undefined{
 if(!counts||keys.some(k=>!Number.isSafeInteger(counts[k])||counts[k]<0))return undefined;
 return keys.reduce((total,k)=>total+counts[k],0);
}
export const approvalSections=["payments","subscriptions","venues","owners","payouts"] as const;
export const approvalRouteCounts:Readonly<Record<string,ApprovalCountKey>>={
 "/admin?tab=Approvals&section=payments":"payments",
 "/admin?tab=Approvals&section=subscriptions":"subscriptions",
 "/admin?tab=Approvals&section=playgrounds":"venues",
 "/admin?tab=Approvals&section=owners":"owners",
 "/admin?tab=Approvals&section=payouts":"payouts",
 "/admin?tab=Academies":"academies",
 "/admin?tab=Training":"training",
 "/admin/shop?tab=orders":"shop",
 "/admin?tab=Reports":"reports",
 "/admin/refunds":"refunds",
};
