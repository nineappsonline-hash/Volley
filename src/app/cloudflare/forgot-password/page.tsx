import {Suspense} from 'react';
import ForgotPasswordForm from './forgot-client';
export const metadata={title:'Recover Playza account',robots:{index:false,follow:false}};
export default function Page(){return <Suspense><ForgotPasswordForm/></Suspense>;}
