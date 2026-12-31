import { notFound } from 'next/navigation';
import { migratedAuthEnabled } from '@/lib/cloudflare/migrated-auth';
import { headers } from 'next/headers';
import Preview from './preview';
export const metadata={title:'Playza account authentication preview',robots:{index:false,follow:false}};
export const dynamic='force-dynamic';
export default function Page(){if(!migratedAuthEnabled())notFound();return <Preview googleReady={!!process.env.PLAYZA_RUNTIME_GOOGLE_CLIENT_ID && !!process.env.PLAYZA_RUNTIME_GOOGLE_CLIENT_SECRET} googleError={headers().get('x-playza-path')?.includes('googleError=1')??false}/>;}
