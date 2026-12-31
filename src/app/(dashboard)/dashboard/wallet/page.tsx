import type { Metadata } from 'next';
import {notFound} from 'next/navigation';
import {requireSession} from '@/lib/session';
import {walletPreviewEnabled,nativeMatchEnabled} from '@/lib/cloudflare/application-mode';
import {PlayzaWallet} from '@/components/games/playza-wallet';
export const metadata: Metadata={title:'Playza Wallet'};
export default async function WalletPage(){
 if(!walletPreviewEnabled())notFound();
 const {profile}=await requireSession();
 return <PlayzaWallet canAdmin={profile.role==='super_admin'} nativeMatches={nativeMatchEnabled()}/>;
}
