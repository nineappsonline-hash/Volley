import type { Metadata } from 'next';
import {notFound,redirect} from 'next/navigation';
import {requireSession} from '@/lib/session';
import {applicationPreviewEnabled} from '@/lib/cloudflare/application-mode';
import {AdminPlayerSkillRatings} from '@/components/games/player-skill-ratings';

export const metadata: Metadata={title:'Player skill ratings'};
export default async function PlayerSkillRatingsPage(){
 if(!applicationPreviewEnabled())notFound();
 const {user}=await requireSession();
 if(user.role!=='super_admin')redirect('/dashboard');
 return <AdminPlayerSkillRatings/>;
}
