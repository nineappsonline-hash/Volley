/** Founder-side checks match the native account constraints; server validation remains authoritative. */
export type FounderAccount = {
  name: string; username: string; email: string; phone: string;
  gender: string; birth_date: string; password: string; password_confirm: string;
};
export type FounderField = keyof FounderAccount;
export type FounderErrors = Partial<Record<FounderField, string>>;
export function validateFounderAccount(account: FounderAccount, arabic: boolean, native = true, today = new Date().toISOString().slice(0, 10)): FounderErrors {
  const m = (ar: string, en: string) => arabic ? ar : en;
  const errors: FounderErrors = {};
  if (!account.name.trim() || account.name.trim().length > 100) errors.name = m("اكتب اسمك الكامل (لحد 100 حرف).", "Enter your full name (up to 100 characters).");
  if (!/^[a-z0-9_]{3,20}$/.test(account.username)) errors.username = m("اسم المستخدم من 3 لـ20 حرف إنجليزي صغير أو رقم أو شرطة سفلية.", "Use 3–20 lowercase letters, digits or underscores.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(account.email.trim()) || account.email.trim().length > 254) errors.email = m("اكتب إيميل صحيح.", "Enter a valid email address.");
  if (!/^[+()0-9 .-]+$/.test(account.phone.trim()) || !/^\d{7,15}$/.test(account.phone.replace(/\D/g, ""))) errors.phone = m("اكتب رقم موبايل صحيح من 7 لـ15 رقم.", "Enter a valid phone number with 7–15 digits.");
  if (!["male", "female"].includes(account.gender)) errors.gender = m("اختار النوع.", "Choose your gender.");
  const dob = account.birth_date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || !Number.isFinite(Date.parse(dob + "T00:00:00Z")) || new Date(dob + "T00:00:00Z").toISOString().slice(0, 10) !== dob || dob < "1900-01-01" || dob > today) errors.birth_date = m("اختار تاريخ ميلاد صحيح.", "Choose a valid birth date.");
  const min = native ? 8 : 6;
  if (account.password.length < min) errors.password = m("كلمة السر لازم تكون " + min + " حروف على الأقل.", "Password must have at least " + min + " characters.");
  else if (native && new TextEncoder().encode(account.password).length > 72) errors.password = m("كلمة السر طويلة أوي، اختار كلمة أقصر.", "Password is too long; choose a shorter password.");
  if (!account.password_confirm || account.password !== account.password_confirm) errors.password_confirm = m("تأكيد كلمة السر مش مطابق.", "The passwords do not match.");
  return errors;
}
