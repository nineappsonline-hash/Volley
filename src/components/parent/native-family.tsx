'use client';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, CalendarCheck, CreditCard, UsersRound, Trophy, Flame, ClipboardCheck } from 'lucide-react';
import {useFamilyOverview,useFamilyDetail} from '@/lib/cloudflare/family-client';
import {useI18n} from '@/lib/i18n';
import {formatMoney,formatTime12h} from '@/lib/constants';
import {Card,CardHeader,CardTitle,CardContent} from '@/components/ui/card';
import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {Progress} from '@/components/ui/progress';
import {QueryState} from '@/components/shared/query-state';
import {EmptyState} from '@/components/shared/empty-state';
import {PageHeader} from '@/components/shared/page-header';
import {ProfileAvatar} from '@/components/shared/profile-avatar';
import {CheckinQrCard} from '@/components/profile/checkin-qr-card';
import {TrainingRenewal} from '@/components/workflows/player-workflows';
import {FamilyCard} from '@/components/profile/family-card';
type Item={title:string;value:string|number};
function Metrics({items}:{items:Item[]}){return <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">{items.map(x=><div key={x.title} className="min-w-0 rounded-xl bg-muted/60 p-3"><dt className="text-xs text-muted-foreground">{x.title}</dt><dd className="mt-1 text-lg font-semibold break-words">{x.value}</dd></div>)}</dl>;}
export function NativeParentDashboard(){
 const {t,lang}=useI18n(),ar=lang==='ar',q=useFamilyOverview();
 return <div className="space-y-6"><PageHeader title={t('parent_dashboard_title')} subtitle={t('parent_dashboard_subtitle')}/>
 <QueryState queries={[q]}>
  {!q.data?.children.length?<Card><CardContent className="pt-6"><EmptyState message={t('parent_no_children')} icon={UsersRound}/><p className="mt-3 text-sm text-muted-foreground">{!q.data?.eligible?(ar?'إدارة العائلة تحتاج حساب عضو بالغ وبريد موثّق.':'Family management requires a verified adult member account.'):!q.data?.canAdd?(ar?'انضم لأكاديمية وفعّل عضويتك لإضافة أفراد العائلة.':'Join an academy and activate your membership to add family members.'):null}</p></CardContent></Card>:<div className="grid gap-4 lg:grid-cols-2">
  {q.data.children.map(c=><Card key={c.id} className="overflow-hidden"><CardHeader className="border-b bg-muted/30"><div className="flex items-center gap-3"><ProfileAvatar name={c.name} avatarId={c.avatar_id} className="h-12 w-12"/><div className="min-w-0 flex-1"><CardTitle className="truncate">{c.name}</CardTitle><p className="truncate text-sm text-muted-foreground">{c.academy_name??(ar?'بدون أكاديمية':'No academy')}</p></div><Badge variant={c.is_active?'success':'outline'}>{c.is_active?t('dash_active'):(ar?'غير نشط':'Inactive')}</Badge></div></CardHeader><CardContent className="space-y-4 pt-4">
  <Metrics items={[{title:ar?'الحصص المتبقية':'Sessions left',value:Math.max(c.subscription_sessions-c.used_sessions,0)},{title:ar?'حضور آخر 30 يوم':'Attended in 30 days',value:c.attended30d},{title:t('member_total_paid'),value:formatMoney(Number(c.total_paid),lang)},{title:t('member_last_payment'),value:c.last_payment??t('common_never')}]}/>
  {c.subscription_sessions>0&&<Progress value={Math.min(100,c.used_sessions/c.subscription_sessions*100)}/>}
  <Button asChild variant="outline" className="w-full"><Link href={'/profile/children/'+c.id}>{t('family_view_progress')}<ArrowRight className="h-4 w-4 rtl:rotate-180"/></Link></Button>
  </CardContent></Card>)}</div>}
 </QueryState><FamilyCard/></div>;
}
export function NativeChildProgress({childId}:{childId:string}){
 const {t,lang}=useI18n(),ar=lang==='ar',q=useFamilyDetail(childId);
 if(q.isError&&(q.error as {status?:number}).status===404)return <Card><CardContent className="space-y-3 pt-6"><p role="alert">{ar?'الملف غير متاح في حساب عائلتك.':'This member profile is not available to your family account.'}</p><Button asChild variant="outline"><Link href="/parent">{t('parent_manage_family')}</Link></Button></CardContent></Card>;
 const d=q.data,c=d?.child;
 return <QueryState queries={[q]}>{d&&c&&<div className="space-y-6">
 <PageHeader title={c.name} subtitle={c.academy_name??t('family_member_summary')}><Button asChild variant="outline" size="sm"><Link href="/parent"><ArrowLeft className="h-4 w-4 rtl:rotate-180"/>{t('parent_manage_family')}</Link></Button></PageHeader>
 <Card><CardHeader><div className="flex items-center gap-3"><ProfileAvatar name={c.name} avatarId={c.avatar_id} className="h-12 w-12"/><div><CardTitle>{t('family_member_summary')}</CardTitle><p className="mt-1 text-sm text-muted-foreground">{c.birth_date??t('common_not_set')} · {c.gender==='male'?t('games_gender_male'):c.gender==='female'?t('games_gender_female'):t('common_not_set')}</p></div></div></CardHeader><CardContent className="space-y-3"><Metrics items={[{title:t('member_total_paid'),value:formatMoney(Number(c.total_paid),lang)},{title:t('member_remaining'),value:Math.max(c.subscription_sessions-c.used_sessions,0)},{title:ar?'آخر 30 يوم حضور':'Attendance in 30 days',value:c.attended30d},{title:t('streak_current'),value:d.streaks.current},{title:t('streak_best'),value:d.streaks.best},{title:t('record_played'),value:d.record.played},{title:t('record_wins'),value:d.record.wins},{title:t('record_losses'),value:d.record.losses}]}/>{c.subscription_sessions>0&&<Progress value={Math.min(100,c.used_sessions/c.subscription_sessions*100)}/>}</CardContent></Card>
 {c.checkin_code&&<CheckinQrCard memberName={c.name} code={c.checkin_code}/>}
 {c.academy_id&&c.is_active&&d.canRenew&&<TrainingRenewal memberId={c.id} academyId={c.academy_id}/>}
 <div className="grid gap-4 lg:grid-cols-2">
 <Card><CardHeader><CardTitle className="flex gap-2 items-center"><CreditCard className="h-5 w-5"/>{t('member_payment_history')}</CardTitle></CardHeader><CardContent className="space-y-2">{d.payments.length?d.payments.map(p=><div key={p.id} className="flex items-center justify-between gap-3 rounded-lg border p-3"><div><p className="font-semibold">{formatMoney(Number(p.amount),lang)}</p><p className="text-sm text-muted-foreground">{p.payment_date} · {p.subscription_sessions} {t('member_payment_sessions')}</p></div><Badge variant="success">{t('dash_active')}</Badge></div>):<EmptyState message={t('member_no_payments')} icon={CreditCard}/>}</CardContent></Card>
 <Card><CardHeader><CardTitle className="flex gap-2 items-center"><CalendarCheck className="h-5 w-5"/>{t('member_attendance_history')}</CardTitle></CardHeader><CardContent className="space-y-2">{d.attendance.length?d.attendance.map(a=><div key={a.id} className="flex items-center justify-between gap-3 rounded-lg border p-3"><div><p className="font-medium">{a.date}{a.time?' · '+formatTime12h(a.time,lang):''}</p>{a.location&&<p className="text-sm text-muted-foreground">{a.location}</p>}</div><Badge variant={a.is_present?'success':'outline'}>{a.is_present?(ar?'حضر':'Present'):(ar?'لم يحضر':'Absent')}</Badge></div>):<EmptyState message={t('member_no_attendance')} icon={CalendarCheck}/>}</CardContent></Card>
 <Card><CardHeader><CardTitle className="flex gap-2 items-center"><ClipboardCheck className="h-5 w-5"/>{ar?'التقييمات':'Evaluations'}</CardTitle></CardHeader><CardContent className="space-y-3">{d.evaluations.length?d.evaluations.map(e=><article key={e.id} className="rounded-lg border p-3 space-y-2"><p className="font-semibold">{e.evaluation_date}{e.coach_name?' · '+e.coach_name:''}</p><Metrics items={[{title:ar?'المهارة':'Technique',value:e.technique},{title:ar?'التكتيك':'Tactics',value:e.tactics},{title:ar?'اللياقة':'Fitness',value:e.fitness},{title:ar?'السلوك':'Attitude',value:e.attitude}]}/>{e.notes&&<p className="text-sm whitespace-pre-wrap">{e.notes}</p>}</article>):<p className="text-sm text-muted-foreground">{ar?'مفيش تقييمات مسجلة.':'No evaluations recorded.'}</p>}</CardContent></Card>
 <Card><CardHeader><CardTitle>{ar?'أهداف التدريب':'Training goals'}</CardTitle></CardHeader><CardContent className="space-y-3">{d.goals.length?d.goals.map(g=><article key={g.id} className="space-y-2 rounded-lg border p-3"><p className="font-semibold">{g.title}</p>{g.notes&&<p className="whitespace-pre-wrap text-sm">{g.notes}</p>}<p className="text-xs text-muted-foreground">{g.target_date??''} · {g.progress}%</p><Progress value={Math.max(0,Math.min(100,g.progress))}/></article>):<p className="text-sm text-muted-foreground">{ar?'لسه مفيش أهداف مسجلة.':'No training goals yet.'}</p>}</CardContent></Card>
 <Card><CardHeader><CardTitle className="flex gap-2 items-center"><Trophy className="h-5 w-5"/>{t('badges_title')}</CardTitle></CardHeader><CardContent className="space-y-2">{d.badges.length?d.badges.map(b=><div className="rounded-lg border p-3" key={b.id}><p className="font-medium">{b.icon} {b.badge_name}</p><p className="text-sm text-muted-foreground">{b.description}</p></div>):<p className="text-sm text-muted-foreground">{t('badges_earned').replace('{n}','0')}</p>}</CardContent></Card>
 <Card><CardHeader><CardTitle className="flex gap-2 items-center"><Flame className="h-5 w-5"/>{t('activity_title')}</CardTitle></CardHeader><CardContent className="space-y-3">{d.activity.length?d.activity.map(a=><div key={a.id} className="rounded-lg border p-3"><p>{a.description}</p><p className="text-xs text-muted-foreground">{a.created_at?.slice(0,10)}</p></div>):<p className="text-sm text-muted-foreground">{t('activity_empty')}</p>}</CardContent></Card>
 </div>{d.historyLimited&&<p className="text-sm text-muted-foreground">{ar?'يتم عرض أحدث سجلات الحضور والمدفوعات؛ إجمالي الدفع والحصص يشمل التاريخ الكامل.':'Showing recent attendance and payment history; totals include the full history.'}</p>}</div>}</QueryState>;
}
