'use client';
import {useQuery} from '@tanstack/react-query';
import {applicationRequest} from './application-client';
import type {Profile} from '@/lib/types';

export type FamilyMember=Profile & {academy_name:string|null;payment_count:number;total_paid:number;last_payment:string|null;used_sessions:number;attended30d:number};
export type FamilyOverview={children:FamilyMember[];canAdd:boolean;eligible:boolean};
export type FamilyDetail={
 child:FamilyMember;
 payments:{id:string;amount:number;payment_date:string;membership_type:string;subscription_sessions:number}[];
 attendance:{id:string;is_present:boolean;session_id:string;date:string;time:string;location:string|null;status:string}[];
 evaluations:{id:string;evaluation_date:string;technique:number;tactics:number;fitness:number;attitude:number;notes:string|null;coach_name:string|null}[];
 goals:{id:string;title:string;notes:string|null;target_date:string|null;progress:number}[];
 badges:{id:string;badge_type:string;badge_name:string;description:string|null;icon:string|null}[];
 activity:{id:string;activity_type:string;description:string;created_at:string}[];
 record:{played:number;wins:number;losses:number;draws:number};
 streaks:{current:number;best:number};historyLimited:boolean;canRenew:boolean;
};
export const familyRequest=<T>(input:Record<string,unknown>)=>applicationRequest<T>('/api/cloudflare/account/family',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});
export function useFamilyDetail(childId:string){return useQuery({queryKey:['family-detail',childId],queryFn:()=>familyRequest<FamilyDetail>({action:'detail',childId}),retry:false,staleTime:0});}
export function useFamilyOverview(enabled=true){return useQuery({enabled,queryKey:['children','native-overview'],queryFn:()=>familyRequest<FamilyOverview>({action:'list'}),retry:false,staleTime:0});}
