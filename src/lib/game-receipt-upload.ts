"use client";
import { createClient } from "@/lib/supabase/client";
import { reportGameClientError } from "@/lib/report-game-client-error";

type Code = "format" | "size" | "auth" | "network" | "permission" | "server";
class ReceiptError extends Error {
  constructor(readonly code: Code, readonly status = 0) { super("receipt:" + code + ":" + status); }
}
export function receiptMessage(error: unknown, ar: boolean) {
  const code = error instanceof ReceiptError ? error.code : "server";
  const messages: Record<Code, [string,string]> = {
    format: ["الصورة غير قابلة للقراءة. جرّب سكرين شوت بصيغة JPG أو PNG.", "Cannot read this image. Try a JPG or PNG screenshot."],
    size: ["الصورة كبيرة جدًا. جرّب سكرين شوت أو صورة أصغر.", "Image is too large. Try a screenshot or smaller image."],
    auth: ["جلسة الدخول انتهت. سجل دخول تاني من غير ما تدفع مرة تانية.", "Your session expired. Sign in again without paying again."],
    network: ["الاتصال انقطع. جرّب رفع نفس الإيصال تاني من غير دفع.", "Connection interrupted. Retry the same receipt without paying again."],
    permission: ["رفع الإيصال غير مسموح لحسابك حاليًا. تواصل مع الدعم.", "Receipt upload is not permitted for your account. Contact support."],
    server: ["تعذر رفع الإيصال. حاول تاني أو تواصل مع الدعم.", "Could not upload the receipt. Retry or contact support."]
  };
  return messages[code][ar ? 0 : 1];
}
async function prepare(file: File): Promise<Blob> {
  if (!file.size || file.size > 30 * 1024 * 1024) throw new ReceiptError("size");
  if (!file.type.startsWith("image/") && !/\.(jpe?g|png|webp|heic|heif|avif|bmp|gif)$/i.test(file.name)) throw new ReceiptError("format");
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    try { await img.decode(); } catch { throw new ReceiptError("format"); }
    if (!img.naturalWidth || !img.naturalHeight) throw new ReceiptError("format");
    if (/^image\/(jpeg|png|webp)$/.test(file.type) && file.size <= 1024 * 1024) return file;
    const scale = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new ReceiptError("format");
    ctx.fillStyle = "#fff"; ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(img,0,0,canvas.width,canvas.height);
    const result = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve,"image/jpeg",0.92));
    if (!result) throw new ReceiptError("format");
    if (result.size > 8 * 1024 * 1024) throw new ReceiptError("size");
    return result;
  } finally { URL.revokeObjectURL(url); }
}
function send(blob: Blob, path: string, token: string, progress: (n: number) => void) {
  return new Promise<void>((resolve,reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", process.env.NEXT_PUBLIC_SUPABASE_URL + "/storage/v1/object/game-fee-receipts/" + path);
    xhr.setRequestHeader("Authorization", "Bearer " + token);
    xhr.setRequestHeader("apikey", process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
    xhr.setRequestHeader("Content-Type", blob.type);
    xhr.setRequestHeader("x-upsert","false");
    xhr.timeout = 60000;
    xhr.upload.onprogress = e => { if (e.lengthComputable) progress(Math.min(99,Math.round(e.loaded/e.total*100))); };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new ReceiptError(xhr.status === 401 ? "auth" : xhr.status === 403 ? "permission" : xhr.status === 413 ? "size" : "server",xhr.status));
    };
    xhr.onerror = xhr.ontimeout = xhr.onabort = () => reject(new ReceiptError("network"));
    xhr.send(blob);
  });
}
export async function uploadGameReceipt(file: File, progress: (n: number) => void, retry: (n: number) => void) {
  try {
    const blob = await prepare(file);
    const supabase = createClient();
    const {data:{user}} = await supabase.auth.getUser();
    const {data:{session}} = await supabase.auth.getSession();
    if (!user || !session || user.id !== session.user.id) throw new ReceiptError("auth");
    const ext = blob.type === "image/png" ? "png" : blob.type === "image/webp" ? "webp" : "jpg";
    const path = user.id + "/" + crypto.randomUUID() + "." + ext;
    for (let attempt=1; attempt<=3; attempt++) {
      try { progress(0); await send(blob,path,session.access_token,progress); progress(100); return path; }
      catch (err) {
        // An interrupted response may still have stored the object. Check the exact key before retrying.
        if (err instanceof ReceiptError && (err.code === "network" || err.status === 409 || err.status === 400 || err.status >= 500)) {
          const key = path.split("/")[1];
          const {data} = await supabase.storage.from("game-fee-receipts").list(user.id,{search:key,limit:10});
          if (data?.some(item => item.name === key)) { progress(100); return path; }
        }
        if (!(err instanceof ReceiptError) || attempt === 3 || !(err.code === "network" || err.status === 429 || err.status >= 500)) throw err;
        retry(attempt+1); await new Promise(resolve=>setTimeout(resolve,1000*attempt));
      }
    }
    throw new ReceiptError("server");
  } catch (err) {
    const safe = err instanceof ReceiptError ? err : new ReceiptError("server");
    reportGameClientError(safe,"game-payment");
    throw safe;
  }
}
