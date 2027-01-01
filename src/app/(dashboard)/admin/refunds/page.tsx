import type { Metadata } from 'next';
import { notFound,redirect } from 'next/navigation';
import { requireSession } from '@/lib/session';
import { applicationPreviewEnabled,walletPreviewEnabled } from '@/lib/cloudflare/application-mode';
import { AdminRefundRequests } from '@/components/games/refund-requests';

export const metadata: Metadata={title:'Refund requests'};
export default async function RefundRequestsPage(){
 if(!applicationPreviewEnabled()||!walletPreviewEnabled())notFound();
 const {user}=await requireSession();
 if(user.role!=='super_admin')redirect('/dashboard');
 return <AdminRefundRequests/>;
}
