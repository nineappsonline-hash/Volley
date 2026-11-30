import { notFound } from 'next/navigation';
import { migratedAuthEnabled } from '@/lib/cloudflare/migrated-auth';
import Preview from './preview';
export const metadata={title:'Playza account authentication preview',robots:{index:false,follow:false}};
export const dynamic='force-dynamic';
export default function Page(){if(!migratedAuthEnabled())notFound();return <Preview/>;}
