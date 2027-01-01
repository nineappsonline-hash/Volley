import type {Metadata} from "next";
import {notFound} from "next/navigation";
import {PreviewClient} from "./preview-client";
export const metadata:Metadata={title:"Playza January Kinetic Typography – preview only",robots:{index:false,follow:false}};
export const dynamic="force-dynamic";
export default function HallTypographyPreview(){
 if(process.env.PLAYZA_QA_WEB!=="true")notFound();
 return <PreviewClient/>;
}