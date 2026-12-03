/** Compact, email-client-safe version of the approved MagicPath booking design.
 * Uses nested tables + inline styles so Outlook/Gmail don't need JS or Tailwind.
 */
export type GameBookingEmailInput = {
  memberName: string;
  gameName: string;
  sport: string;
  gameDate: string;
  startTime: string;
  durationHours: number | null;
  location: string;
  amountPerPlayer: number | null;
  guestNames: string[];
  bookingUrl: string;
  directionsUrl: string | null;
  status: "confirmed" | "pending";
};

const P = "#4C1D95";
const L = "#C6FF00";
const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[c] ?? c));

function dateLabel(value: string) {
  // Date-only strings must not be shifted by the server's timezone.
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) return esc(value);
  const date = new Date(value + "T12:00:00Z");
  if (Number.isNaN(date.getTime())) return esc(value);
  return esc(new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(date));
}
function timeLabel(value: string) {
  const match = /^(\\d{1,2}):(\\d{2})/.exec(value);
  if (!match) return esc(value);
  const hours = Number(match[1]);
  if (hours > 23) return esc(value);
  return `${hours % 12 || 12}:${match[2]} ${hours < 12 ? "AM" : "PM"}`;
}
function field(label: string, value: string) {
  return `<td valign="top" style="width:50%;padding:10px 8px 10px 0;"><div style="color:#8b7a9d;font-size:10px;font-weight:700;letter-spacing:1.4px;margin-bottom:5px;">${label}</div><div style="color:#35204f;font-size:14px;line-height:21px;font-weight:700;">${value}</div></td>`;
}
function button(text: string, href: string, background: string, color: string, border: string) {
  return `<table role="presentation" cellspacing="0" cellpadding="0" width="100%" style="border-collapse:separate;margin-top:12px;"><tr><td align="center" bgcolor="${background}" style="background:${background};border:${border};border-radius:9px;"><a href="${esc(href)}" style="display:block;padding:16px 12px;font-size:13px;line-height:19px;font-weight:800;letter-spacing:1px;color:${color};text-align:center;text-decoration:none;">${text} &nbsp; ↗</a></td></tr></table>`;
}
export function gameBookingEmail(data: GameBookingEmailInput) {
  const confirmed = data.status === "confirmed";
  const stateLabel = confirmed ? "BOOKING CONFIRMED" : "AWAITING PAYMENT APPROVAL";
  const description = confirmed
    ? "Your spot is confirmed! Here's everything you need for game day."
    : "We've received your booking request. Your spot will be confirmed after your payment is reviewed and approved.";
  const guests = data.guestNames.map(name => name.trim()).filter(Boolean);
  const extra = guests.length
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:16px 0 0;border:1px solid #e5d9ef;border-radius:10px;border-collapse:separate;"><tr><td style="background:#f3edf8;padding:12px 16px;color:${P};font-size:13px;font-weight:800;">ADDITIONAL GUESTS <span style="float:right;">${guests.length} ${guests.length === 1 ? "GUEST" : "GUESTS"}</span></td></tr>${guests.map((name, i) => `<tr><td style="padding:10px 16px;border-top:1px solid #f0ebf5;color:#35204f;font-size:13px;font-weight:700;">${i + 1}. &nbsp;${esc(name)}</td></tr>`).join("")}</table>`
    : "";
  const date = dateLabel(data.gameDate);
  const start = timeLabel(data.startTime);
  const end = data.durationHours && data.durationHours > 0 && data.durationHours <= 24
    ? (() => { const m = /^(\\d{1,2}):(\\d{2})/.exec(data.startTime); if (!m) return ""; const minutes = (Number(m[1]) * 60 + Number(m[2]) + Math.round(data.durationHours * 60)) % 1440; return timeLabel(`${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`); })()
    : "";
  const time = end ? `${start} – ${end}` : start;
  const price = data.amountPerPlayer == null ? "See booking" : data.amountPerPlayer === 0 ? "Free" : `${esc(data.amountPerPlayer.toFixed(0))} EGP`;
  const subject = confirmed ? `You're in! Your Playza booking — ${data.gameName}` : `Booking received — ${data.gameName} | Playza`;
  const text = [
    `Hi ${data.memberName},`, description,
    `Match: ${data.gameName}`, `Date: ${date.replace(/&[^;]+;/g, "")}`,
    `Time: ${time}`, `Location: ${data.location}`, `Per player: ${price}`,
    ...(guests.length ? [`Additional guests (${guests.length}): ${guests.join(", ")}`] : []),
    `View booking: ${data.bookingUrl}`,
    ...(data.directionsUrl ? [`Directions: ${data.directionsUrl}`] : []),
    "See you on the court!", "Team Playza",
  ].join("\n");
  const html = `<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(subject)}</title></head><body style="margin:0;padding:0;background:#f0eff4;font-family:Arial,Helvetica,sans-serif;color:#35204f;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f0eff4" style="background:#f0eff4;"><tr><td align="center" style="padding:20px 12px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;border-collapse:separate;background:white;border-radius:12px;overflow:hidden;">
<tr><td bgcolor="#2c174a" style="background:#2c174a;padding:23px 30px 26px;">
<img src="https://playza.life/logo.png" width="145" alt="Playza" style="display:block;border:0;width:145px;height:auto;max-height:75px;object-fit:contain;margin:0 0 13px;">
<div style="font-size:10px;font-weight:800;letter-spacing:1.8px;color:${L};">${confirmed ? "YOUR SPOT IS SECURED" : "YOUR REQUEST IS IN"}</div>
<div style="font-size:43px;line-height:48px;font-weight:900;letter-spacing:-1.4px;color:#fff;margin:7px 0 9px;">${confirmed ? "YOU’RE <span style='color:" + L + "'>IN!</span>" : "ALMOST <span style='color:" + L + "'>THERE!</span>"}</div>
<div style="font-size:13px;color:#e0d3eb;line-height:20px;margin-bottom:13px;">${confirmed ? "Your next great game starts here." : "We’ve received your match request."}</div>
<span style="display:inline-block;background:${confirmed ? L : "#fff0b6"};color:#35204f;border-radius:6px;padding:9px 12px;font-size:10px;font-weight:900;letter-spacing:.8px;">${stateLabel}</span>
</td></tr>
<tr><td style="padding:25px 28px 29px;">
<div style="font-size:19px;font-weight:800;color:#35204f;margin-bottom:9px;">Hey ${esc(data.memberName)} 👋</div>
<p style="font-size:14px;line-height:22px;color:#6d6476;margin:0 0 19px;">${description}</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e9e1ee;border-radius:12px;border-collapse:separate;">
<tr><td bgcolor="#f5f0f9" style="background:#f5f0f9;padding:13px 16px;font-size:10px;font-weight:800;letter-spacing:1.2px;color:#604580;">● &nbsp; YOUR UPCOMING GAME</td></tr>
<tr><td style="padding:18px 16px 9px;">
<div style="font-size:22px;line-height:27px;font-weight:900;color:#35204f;margin-bottom:4px;">${esc(data.gameName)}</div><div style="font-size:12px;color:#907f9f;">${esc(data.sport)} · More games. More people. More play.</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:13px;border-top:1px dashed #e9e1ee;"><tr>${field("DATE", date)}${field("TIME", time)}</tr><tr>${field("LOCATION", esc(data.location))}${field("PER PLAYER", price)}</tr></table>
${extra}
</td></tr></table>
${button("VIEW MY BOOKING", data.bookingUrl, L, "#35204f", "2px solid " + L)}
${data.directionsUrl ? button("GET DIRECTIONS", data.directionsUrl, "#f5effc", P, "2px solid #7B2CBF") : ""}
<div style="background:#f6f2fa;border-radius:10px;padding:14px 16px;margin-top:20px;color:#675874;font-size:12px;line-height:19px;"><strong style="color:#35204f;font-size:13px;">✦ &nbsp; A little game-day tip</strong><br>Arrive 10–15 minutes early, bring some water, and get ready to play.</div>
<p style="color:#6e6177;font-size:13px;line-height:21px;margin:18px 0 0;">See you on the court! ✌️<br><strong style="color:#35204f;">The Playza Team</strong></p>
</td></tr>
<tr><td align="center" bgcolor="#2c174a" style="padding:23px 16px;background:#2c174a;"><img src="https://playza.life/logo.png" width="105" alt="Playza" style="display:block;border:0;width:105px;height:auto;max-height:60px;margin:0 auto 10px;"><div style="font-size:10px;letter-spacing:1.5px;font-weight:800;color:${L};">MORE GAMES. MORE PEOPLE. MORE PLAY.</div><div style="margin-top:14px;font-size:11px;"><a href="https://playza.life/games" style="color:#e8d8f6;text-decoration:none;">Explore Games</a> &nbsp; · &nbsp; <a href="https://playza.life" style="color:#e8d8f6;text-decoration:none;">Visit Playza</a></div><div style="font-size:10px;color:#c1afd2;margin-top:13px;line-height:17px;">You received this email because you joined a match on Playza.<br>© Playza. Made for people who play.</div></td></tr>
</table></td></tr></table></body></html>`;
  return { subject, html, text };
}
