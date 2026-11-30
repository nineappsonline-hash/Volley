import {Suspense} from 'react';
import CloudflarePasswordReset from './reset-client';
export const metadata={title:'Reset Playza password',robots:{index:false,follow:false}};
export default function ResetPage(){return <Suspense><CloudflarePasswordReset/></Suspense>;}
