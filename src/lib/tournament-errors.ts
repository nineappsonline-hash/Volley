const messages: Record<string,[string,string]> = {
 TOURNAMENT_ORGANIZER_REQUIRED:["You don't have permission to manage this tournament.","مش مسموحلك تدير البطولة دي."],
 TOURNAMENT_NOT_FOUND:["Tournament not found. Refresh the list.","البطولة مش موجودة. حدّث القائمة."],
 TOURNAMENT_FULL:["There aren't enough spaces in this tournament.","عدد الأماكن المتاحة مش كفاية."],
 TOURNAMENT_CAPACITY_BELOW_ROSTER:["Capacity can't be smaller than the current roster.","السعة مينفعش تكون أقل من عدد المشاركين الحالي."],
 TOURNAMENT_FEE_LOCKED:["The advertised fee can't change after players have been added.","الرسوم مينفعش تتغير بعد تسجيل لاعبين."],
 TOURNAMENT_HISTORY_PROTECTED:["This tournament has participants or recorded results. Cancel it instead of deleting its history.","البطولة فيها مشاركين أو نتايج مسجلة. غيّر حالتها لملغاة بدل ما تمسح سجلها."],
 INVALID_TOURNAMENT_FIELDS:["Check the tournament details.","راجع بيانات البطولة."],
 INVALID_TOURNAMENT_DATE:["Check the tournament date and time.","راجع تاريخ ومعاد البطولة."],
 INVALID_TOURNAMENT_TIME:["Check the start and end times.","راجع ميعاد البداية والنهاية."],
 INVALID_MATCH_DATE:["The fixture must be within the tournament dates.","معاد الماتش لازم يكون جوا مدة البطولة."],
 INVALID_TOURNAMENT_FEE:["Enter a valid fee (EGP, up to two decimal places).","اكتب رسوم صحيحة بالجنيه، بحد أقصى رقمين بعد العلامة."],
 INVALID_TOURNAMENT_NUMBER:["Check the entered numbers.","راجع الأرقام اللي دخلتها."],
 INVALID_TOURNAMENT_FIXTURES:["Choose a format and add between 2 and 64 teams.","اختار نظام البطولة وضيف من فريقين لـ64 فريق."],
 INVALID_MATCH_RESULT:["Enter a valid result for two teams. Knockout games cannot be drawn.","سجل نتيجة صحيحة بين فريقين، وخروج المغلوب مفيهوش تعادل."],
 FIXTURE_LOCKED:["Use the tournament runner to change generated fixtures or their results.","استخدم إدارة البطولة لتعديل الماتشات المتولدة أو نتايجها."],
 KNOCKOUT_RESULT_LOCKED:["A recorded knockout result can't be changed.","نتيجة ماتش خروج المغلوب المسجلة مينفعش تتغير."],
 RESULT_LOCKED:["Recorded match results are protected.","النتيجة المسجلة للماتش محمية."],
 USE_TOURNAMENT_SCORE:["Enter knockout scores in the tournament runner.","سجل نتايج خروج المغلوب من إدارة البطولة."],
 TOURNAMENT_CLOSED:["This tournament has already been completed or canceled.","البطولة دي خلصت أو اتلغت."],
 BRACKET_RECONCILIATION_REQUIRED:["The bracket changed. Refresh and review the existing results before editing.","جدول البطولة اتغير. حدّث الصفحة وراجع النتايج قبل التعديل."],
 PARTICIPANT_ALREADY_ASSIGNED:["A selected player is already assigned to another team.","في لاعب من اللي اخترتهم متسجل في فريق تاني."],
 TOURNAMENT_CONFLICT:["The change conflicts with the current roster, schedule or permissions. Refresh and review before trying again.","التعديل مش متوافق مع المشاركين أو الجدول أو الصلاحيات الحالية. حدّث الصفحة وراجع البيانات قبل ما تحاول تاني."],
 REQUEST_REPLAY_CONFLICT:["This request changed. Refresh the tournament before trying again.","بيانات الطلب اتغيرت. حدّث البطولة قبل ما تحاول تاني."],
};
export function tournamentErrorMessage(error:unknown,lang:string,fallback:string) {
 const code=(error instanceof Error?error.message:undefined);
 const known=code&&messages[code];
 return known?known[lang==="ar"?1:0]:fallback;
}
