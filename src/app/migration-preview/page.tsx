import { notFound } from 'next/navigation';
import { runtimeEnabled } from '@/lib/cloudflare/server';
import Preview from './preview';
export const dynamic='force-dynamic';
export default function MigrationPreview(){if(!runtimeEnabled())notFound();return <Preview/>;}
