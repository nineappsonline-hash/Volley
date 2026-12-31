"use client";
import Link from "next/link";
import { useI18n } from "@/lib/i18n";
import { Card,CardHeader,CardTitle,CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
export function NativePhaseNotice({feature}:{feature:"family"|"tournaments"|"subscriptions"|"academy"}){
 const {lang}=useI18n();const ar=lang==="ar";
 const titles={family:["Family management","إدارة الأسرة"],tournaments:["Tournament management","إدارة البطولات"],subscriptions:["Legacy subscriptions","الاشتراكات القديمة"],academy:["New academy setup","إعداد أكاديمية جديدة"]};
 return <Card><CardHeader><CardTitle>{titles[feature][ar?1:0]}</CardTitle></CardHeader><CardContent className="space-y-3"><p className="text-sm text-muted-foreground">{ar?"الميزة دي متوقفة مؤقتًا خلال تحديث Playza. حسابك وحجوزاتك الحالية مش هتتأثر.":"This feature is temporarily unavailable during the Playza update. Your current account and bookings are unaffected."}</p><Button asChild variant="outline"><Link href="/dashboard">{ar?"الرجوع للوحة التحكم":"Back to dashboard"}</Link></Button></CardContent></Card>;
}
