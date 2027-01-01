"use client";
/* eslint-disable @next/next/no-img-element -- Product photos use administrator-provided storage URLs. */
import { matchesAdminSearch } from "@/lib/admin-record-search";
import { useEffect, useRef, useState } from 'react';
import { useRouter,useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ExternalLink, Pencil, Plus, ReceiptText, Shirt, Trash2 } from 'lucide-react';
import {useCloudflareApplication,applicationRequest} from "@/lib/cloudflare/application-client";
import { createClient } from '@/lib/supabase/client';
import { useI18n } from '@/lib/i18n';
import { formatMoney } from '@/lib/constants';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { productGenderLabel } from '@/lib/shop';
import type { ShopProduct, ShopOrder } from '@/lib/shop';
import { ShopProductForm, blankProduct } from './shop-product-form';
import styles from './shop.module.css';

function productImages(entry: ShopProduct) {
    return [...new Set((entry.variants ?? []).flatMap(variant => variant.images ?? []))];
}

export function ShopAdmin() {
    const { lang } = useI18n();
    const ar = lang === 'ar';
    const native=useCloudflareApplication();
    const cache = useQueryClient();
    const params = useSearchParams();
    const [shopQuery,setShopQuery]=useState("");
    const router=useRouter();
    const tab=params.get("tab")==="orders"?"orders":"products";
    const setTab=(next:"orders"|"products")=>router.replace(next==="orders"?"/admin/shop?tab=orders":"/admin/shop",{scroll:false});
    const [product, setProduct] = useState<ShopProduct | null>(null);
    const editor = useRef<HTMLElement>(null);
    const editingId = product?.id;
    useEffect(() => { if (editingId) editor.current?.scrollIntoView({ block: 'start' }); }, [editingId]);
    const [busy, setBusy] = useState(false);
    const [preview, setPreview] = useState<string | null>(null);
    const [previewPdf,setPreviewPdf]=useState(false);
    const [notes,setNotes]=useState<Record<string,{reference?:string;note?:string}>>({});
    const api=<T,>(action:string,payload:Record<string,unknown>={})=>applicationRequest<T>('/api/cloudflare/shop',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action,...payload})});
    const catalog = useQuery({ queryKey: ['shop-admin-products'], queryFn: async () => {
        if(native)return (await api<{products:ShopProduct[]}>('admin-products')).products;
        const { data, error } = await createClient().from('shop_products').select('*,variants:shop_variants(*)').is('deleted_at', null).order('created_at', { ascending: false });
        if (error)
            throw error;
        return data as ShopProduct[];
    } });
    const cardOrders = useQuery({ queryKey: ['shop-admin-card-orders'], refetchInterval: 15000, queryFn: async () => {
        if(native)return (await api<{orders:{id:string;target_id:string}[]}>('card-orders')).orders;
        const { data, error } = await createClient().from('kashier_orders').select('id,target_id').eq('kind', 'shop').order('created_at', { ascending: false }).limit(200);
        if (error)
            throw error;
        return data as { id: string; target_id: string }[];
    } });
    const orders = useQuery({ queryKey: ['shop-admin-orders'], refetchInterval: 15000, queryFn: async () => {
        if(native)return (await api<{orders:ShopOrder[]}>('admin-orders')).orders;
        const { data, error } = await createClient().from('shop_orders').select('*').order('created_at', { ascending: false }).limit(200);
        if (error)
            throw error;
        return data as ShopOrder[];
    } });
    async function deleteProduct(entry: ShopProduct) {
        if (busy || !window.confirm(ar ? `حذف «${entry.name_ar || entry.name}» من المتجر؟ ستبقى الطلبات السابقة محفوظة.` : `Delete “${entry.name}” from the shop? Existing orders will be preserved.`)) return;
        setBusy(true);
        try {
            if(native)await api('delete-product',{productId:entry.id});else{const {error}=await createClient().rpc('delete_shop_product',{p_product:entry.id});if(error)throw error;}
            if (product?.id === entry.id) { setProduct(null); }
            await Promise.all(['shop-admin-products', 'shop-products', 'shop-featured'].map(key => cache.invalidateQueries({ queryKey: [key] })));
            toast.success(ar ? 'تم حذف المنتج' : 'Product deleted');
        } catch (error) { toast.error((error as Error).message); }
        finally { setBusy(false); }
    }
    async function review(order: ShopOrder, action: string) {
        if (busy)
            return;
        setBusy(true);
        try {
            if(native)await api('review',{orderId:order.id,operation:action,paymentReference:notes[order.id]?.reference,note:notes[order.id]?.note,expectedTotalPiastres:Math.round(Number(order.total)*100)});else{const {error}=await createClient().rpc('review_shop_order',{p_order:order.id,p_action:action});if(error)throw error;}
            await Promise.all([cache.invalidateQueries({ queryKey: ['shop-admin-orders'] }), cache.invalidateQueries({ queryKey: ['shop-admin-products'] })]);
        }
        catch (e) {
            toast.error((e as { message?: string }).message ?? 'Could not review order');
        }
        finally {
            setBusy(false);
        }
    }
    async function reviewCard(order: ShopOrder, approve: boolean) {
        const card = cardOrders.data?.find(entry => entry.target_id === order.id);
        if (!card)
            return;
        const message = approve
            ? text('Verify receipt of funds in Kashier before approving. This does not charge the card.', 'تأكد من وصول المبلغ في كاشير قبل الاعتماد. لن يتم خصم مبلغ جديد.')
            : text('Reject this record? This does not refund the card. Arrange any refund manually.', 'رفض السجل؟ هذا لا يعيد المبلغ للبطاقة. نفّذ الاسترداد يدويًا.');
        if (!window.confirm(message))
            return;
        setBusy(true);
        try {
            const response = await fetch('/api/platform-admin/card-payments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'review', orderId: card.id, approve }) });
            const result = await response.json();
            if (!response.ok)
                throw Error(result.error ?? 'Could not review payment');
            await cache.invalidateQueries({ queryKey: ['shop-admin-orders'] });
            await cache.invalidateQueries({ queryKey: ['shop-admin-products'] });
        }
        catch (e) {
            toast.error((e as Error).message);
        }
        finally {
            setBusy(false);
        }
    }
    async function receipt(order: ShopOrder) {
        if (!order.receipt_url)
            return;
        setBusy(true);
        try {
            if(native){setPreviewPdf(order.receipt_content_type==="application/pdf");setPreview(order.receipt_url);return;}
            const { data, error } = await createClient().storage.from('game-fee-receipts').createSignedUrl(order.receipt_url, 600);
            if (error)
                throw error;
            setPreview(data.signedUrl);
        }
        catch (e) {
            toast.error((e as Error).message);
        }
        finally {
            setBusy(false);
        }
    }
    const text = (en: string, arabic: string) => ar ? arabic : en;
    const statusLabel = (status: string) => {
        const labels: Record<string, [string, string]> = {
            awaiting_payment: ['Awaiting payment', 'في انتظار الدفع'],
            pending_review: ['Payment review', 'مراجعة الدفع'],
            paid: ['Paid', 'مدفوع'],
            fulfilled: ['Fulfilled', 'تم التسليم'],
            rejected: ['Rejected', 'مرفوض'],
            expired: ['Expired', 'منتهي'],
            review_required: ['Review required', 'يحتاج مراجعة'],
        };
        const label = labels[status];
        return label ? text(label[0], label[1]) : status.replaceAll('_', ' ');
    };
    const paymentLabel = (method: string | null) => method === 'instapay'
        ? 'InstaPay'
        : method === 'e_wallet'
            ? text('E-wallet', 'محفظة إلكترونية')
            : method === 'kashier'
                ? text('Card · Kashier', 'بطاقة · كاشير')
                : text('No payment method', 'بدون طريقة دفع');
    const productsShown = catalog.data?.filter(p=>matchesAdminSearch(shopQuery,[p.name,p.name_ar,p.id]));
    const ordersShown = orders.data?.filter(o=>matchesAdminSearch(shopQuery,[o.product_name,o.id,o.customer_name,o.status,o.phone],[o.phone]));
    return <div className={styles.admin}>
        <header className={styles.heading}>
            <div><h1>{text('Playza Shop management', 'إدارة متجر بلايزا')}</h1><p>{text('Products, color photos, sizes, stock and customer orders. Delivery is EGP 90.', 'المنتجات وصور الألوان والمقاسات والمخزون والطلبات. التوصيل ٩٠ جنيه.')}</p></div>
            <div className="flex gap-2"><Button variant={tab === 'products' ? 'default' : 'outline'} aria-pressed={tab==='products'} onClick={() => {setShopQuery("");setTab('products')}}>{text('Products', 'المنتجات')}</Button><Button variant={tab === 'orders' ? 'default' : 'outline'} aria-pressed={tab==='orders'} onClick={() => {setShopQuery("");setTab('orders')}}>{text('Orders', 'الطلبات')}</Button></div>
        </header>
        <input className="sa-search" type="search" aria-label={text("Search shop","بحث المتجر")} value={shopQuery} onChange={e=>setShopQuery(e.target.value)} placeholder={tab==="products"?text("Product name or ID","اسم المنتج أو رقمه"):text("Customer, phone, product or order","العميل أو الموبايل أو المنتج أو رقم الطلب")} />
        {shopQuery && (tab==="products"?productsShown:ordersShown)?.length===0 && <p role="status">{text("No results","لا توجد نتائج")}</p>}
        {tab === 'products' ? <>
            <div className="flex flex-wrap gap-3">
                <Button onClick={() => { setProduct(blankProduct()); }}><Plus />{text('New product', 'منتج جديد')}</Button>
                <Button variant="outline" onClick={() => catalog.refetch()}>{text('Refresh catalog', 'تحديث المنتجات')}</Button>
            </div>
            {catalog.isError && <p role="alert">{text('Could not load catalog. Make sure the latest shop migrations are applied.', 'تعذر تحميل المنتجات. تأكد من تطبيق تحديث قاعدة البيانات.')}</p>}
            {catalog.isPending && <p role="status">{text('Loading products…', 'جاري تحميل المنتجات…')}</p>}
            <div className={styles.adminCatalog}>
                {productsShown?.map(entry => {
                    const images = productImages(entry);
                    const active = (entry.variants ?? []).filter(variant => variant.active);
                    const colors = new Set(active.map(variant => variant.color)).size;
                    const sizes = [...new Set(active.map(variant => variant.size))];
                    const stock = active.reduce((sum, variant) => sum + (Number(variant.stock) || 0), 0);
                    return <article key={entry.id} className={styles.adminProduct}>
                        {images.length ? <div className={styles.adminGallery} aria-label={text('Product photos', 'صور المنتج')}>
                            {images.map((src, index) => <img key={src} src={src} alt={`${ar ? entry.name_ar || entry.name : entry.name} ${index + 1}`} loading="lazy" />)}
                        </div> : <div className={styles.adminPlaceholder}><Shirt size={40}/></div>}
                        <div className="grid min-w-0 gap-3 p-4">
                            <div className={styles.row}><h2 className="font-bold">{ar ? entry.name_ar || entry.name : entry.name}</h2><span className="rounded-full bg-accent px-2 py-1 text-xs text-accent-foreground">{entry.published ? text('Published','منشور') : text('Draft','مسودة')}</span></div>
                            <p className="font-semibold text-secondary">{formatMoney(Number(entry.price), lang)} · {productGenderLabel(entry.gender, lang)}</p>
                            <dl className={styles.adminFacts}>
                                <div><dt>{text('Colors', 'الألوان')}</dt><dd>{colors}</dd></div>
                                <div><dt>{text('Active variants', 'الاختيارات النشطة')}</dt><dd>{active.length}</dd></div>
                                <div><dt>{text('In stock', 'المخزون')}</dt><dd>{stock}</dd></div>
                                <div><dt>{text('Sizes', 'المقاسات')}</dt><dd>{sizes.length ? sizes.join(' · ') : '—'}</dd></div>
                            </dl>
                            <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={busy} onClick={() => { setProduct({ ...entry }); }}><Pencil size={15}/>{text('Edit','تعديل')}</Button><Button size="sm" variant="outline" disabled={busy} onClick={() => void deleteProduct(entry)}><Trash2 size={15}/>{text('Delete','حذف')}</Button></div>
                        </div>
                    </article>;
                })}
            </div>
            {!catalog.isPending && !catalog.isError && !catalog.data?.length && <p className={styles.muted}>{text('No products yet. Add your first product.', 'لا توجد منتجات بعد. أضف أول منتج.')}</p>}
            {product && <section ref={editor} className="grid scroll-mt-20 gap-3" aria-label={text('Product editor','تعديل المنتج')}><div className={styles.row}><h2 className="font-bold">{product.name || text('New product','منتج جديد')}</h2><Button variant="ghost" onClick={() => { setProduct(null); }}>{text('Close editor','إغلاق المحرر')}</Button></div><ShopProductForm key={product.id} product={product} onSaved={() => setProduct(null)}/></section>}
        </> : <div className="space-y-4">
            {orders.isError && <p role="alert">{text('Could not load orders.', 'تعذر تحميل الطلبات.')}</p>}
            {!orders.isPending && !orders.data?.length && <p>{text('No orders yet.', 'لا توجد طلبات بعد.')}</p>}
            {ordersShown?.map(order => <article className={styles.order} key={order.id}>
                <div className={styles.orderTop}>
                    {order.product_image ? <img src={order.product_image} alt={`${order.product_name} — ${order.color}`} className={styles.orderPhoto} loading="lazy"/> : <div className={styles.orderPhotoPlaceholder}><Shirt size={28}/></div>}
                    <div className={styles.orderSummary}>
                        <div className={styles.row}><h2 className="font-bold">{order.product_name}</h2><strong className="text-secondary">{formatMoney(Number(order.total), lang)}</strong></div>
                        <p className={styles.muted}>{order.color} · {order.size} · {text('Qty', 'الكمية')} {order.quantity}</p>
                        <div className={styles.orderTags}>
                            <span className={styles.orderStatus} data-status={order.status}>{statusLabel(order.status)}</span>
                            <span className={styles.orderChip}>{order.member_id ? text('Member', 'عضو') : text('Guest', 'زائر')}</span>
                            <span className={styles.orderChip}>{paymentLabel(order.pay_method)}</span>
                        </div>
                    </div>
                </div>
                <div className={styles.orderDetails}>
                    <section>
                        <h3>{text('Product', 'المنتج')}</h3>
                        <div className={styles.orderField}><span>{text('Color / size', 'اللون / المقاس')}</span><strong>{order.color} / {order.size}</strong></div>
                        <div className={styles.orderField}><span>{text('Quantity', 'الكمية')}</span><strong>{order.quantity}</strong></div>
                        <div className={styles.orderField}><span>{text('Unit price', 'سعر الوحدة')}</span><strong>{formatMoney(Number(order.unit_price), lang)}</strong></div>
                    </section>
                    <section>
                        <h3>{text('Buyer', 'المشتري')}</h3>
                        <div className={styles.orderField}><span>{text('Name', 'الاسم')}</span><strong>{order.customer_name}</strong></div>
                        <div className={styles.orderField}><span>{text('Phone', 'الهاتف')}</span><strong dir="ltr">{order.phone}</strong></div>
                        <div className={styles.orderField}><span>{text('Payment', 'الدفع')}</span><strong>{paymentLabel(order.pay_method)}</strong></div>
                    </section>
                    <section>
                        <h3>{text('Shipping', 'الشحن')}</h3>
                        <div className={styles.orderField}><span>{text('Method', 'الطريقة')}</span><strong>{order.fulfillment === 'delivery' ? text('Delivery within Egypt', 'توصيل داخل مصر') : text('Collection · Fifth Settlement', 'استلام · التجمع الخامس')}</strong></div>
                        <div className={styles.orderField}><span>{text('Fee', 'الرسوم')}</span><strong>{formatMoney(Number(order.delivery_fee), lang)}</strong></div>
                        <div className={styles.orderField}><span>{text('Address', 'العنوان')}</span><strong>{order.address || (order.fulfillment === 'delivery' ? text('Not provided', 'غير متوفر') : text('Collection point', 'نقطة الاستلام'))}</strong></div>
                    </section>
                </div>
                <div className={styles.orderTotals}>
                    <span>{text('Product subtotal', 'قيمة المنتجات')}: {formatMoney(Number(order.unit_price) * order.quantity, lang)}</span>
                    <span>{text('Delivery', 'التوصيل')}: {formatMoney(Number(order.delivery_fee), lang)}</span>
                    <strong>{text('Total', 'الإجمالي')}: {formatMoney(Number(order.total), lang)}</strong>
                </div>
                <div className={styles.orderActions}>
                    {native&&order.receipt_unverified&&<p className="text-xs text-warning-ink">{text('Archived receipt needs reconciliation before review.','الإيصال القديم يحتاج تحقق قبل المراجعة.')}</p>}{order.receipt_url && <Button variant="outline" className="gap-2" disabled={busy} onClick={() => void receipt(order)}><ReceiptText size={16}/>{text('View receipt', 'عرض الإيصال')}</Button>}
                    {order.status === 'pending_review' && <>{native&&<div className="grid gap-2"><input className="rounded border bg-background p-2 text-sm" placeholder={text('Verified transfer reference','رقم التحويل المؤكد')} value={notes[order.id]?.reference??''} onChange={e=>setNotes(n=>({...n,[order.id]:{...n[order.id],reference:e.target.value}}))}/><input className="rounded border bg-background p-2 text-sm" placeholder={text('Reason if rejected','سبب الرفض')} value={notes[order.id]?.note??''} onChange={e=>setNotes(n=>({...n,[order.id]:{...n[order.id],note:e.target.value}}))}/></div>}<Button disabled={busy||(native&&(!notes[order.id]?.reference?.trim()||!order.receipt_url))} onClick={() => void review(order, 'approve')}>{text('Approve payment', 'اعتماد الدفع')}</Button><Button variant="outline" disabled={busy||(native&&(!notes[order.id]?.note?.trim()||!order.receipt_url))} onClick={() => void review(order, 'reject')}>{text('Reject', 'رفض')}</Button></>}
                    {!native && order.pay_method === 'kashier' && cardOrders.data?.some(card => card.target_id === order.id) && order.status !== 'fulfilled' && <><Button disabled={busy} variant="outline" onClick={() => void reviewCard(order, true)}>{text('Review card · approve', 'مراجعة البطاقة · اعتماد')}</Button><Button disabled={busy} variant="outline" onClick={() => void reviewCard(order, false)}>{text('Review card · reject', 'مراجعة البطاقة · رفض')}</Button></>}
                    {order.status === 'paid' && <Button disabled={busy} onClick={() => void review(order, 'fulfill')}>{text('Mark delivered / collected', 'تأكيد التسليم / الاستلام')}</Button>}
                    {order.status === 'review_required' && <p className={styles.muted}>{text('Review the collected charge and arrange fulfillment or a manual refund.', 'راجع المبلغ المحصل ونسّق التسليم أو الاسترداد اليدوي.')}</p>}
                </div>
                <div className={styles.orderMeta}><span>{text('Order placed', 'تاريخ الطلب')}: {new Date(order.created_at).toLocaleDateString(ar ? 'ar-EG' : 'en-GB', { year: 'numeric', month: 'short', day: 'numeric' })}</span><span className="break-all font-mono">{order.id}</span></div>
            </article>)}
        </div>}
        <Dialog open={!!preview} onOpenChange={open => { if (!open)
            setPreview(null); }}>
            <DialogContent className="min-w-0 rounded-2xl sm:max-w-2xl">
                <DialogTitle>{text('Payment receipt', 'إيصال الدفع')}</DialogTitle>
                <DialogDescription>{text('Check the transfer before approving.', 'راجع التحويل قبل الاعتماد.')}</DialogDescription>
                {preview && (native&&previewPdf?<p className="text-sm text-muted-foreground">{text('Open or download the verified PDF receipt below.','افتح أو حمّل إيصال PDF المتحقق منه بالزر أدناه.')}</p>:preview.split('?')[0].toLowerCase().endsWith('.pdf') ? <iframe title="Receipt" src={preview} className="h-[55dvh] w-full"/> : <img src={preview} alt="Payment receipt" className="mx-auto max-h-[60dvh] max-w-full object-contain"/>)}
                {preview && <div className="flex justify-end"><Button asChild variant="outline" size="sm"><a href={preview} target="_blank" rel="noopener noreferrer"><ExternalLink size={15}/>{text('Open full-size receipt', 'افتح الإيصال بحجمه الكامل')}</a></Button></div>}
            </DialogContent>
        </Dialog>
    </div>;
}
