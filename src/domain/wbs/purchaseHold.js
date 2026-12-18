export const purchaseReasons=[
  'عدم تأمین وجه','عدم شارژ تنخواه','تأخیر در پرداخت','عدم تأیید مالی','عدم تأیید کارفرما',
  'دستور توقف کارفرما','عدم تصمیم‌گیری در انتخاب کالا','نقص یا تغییر مشخصات فنی','تغییر نقشه',
  'عدم موجودی کالا','تأخیر تأمین‌کننده','تغییر قیمت','عدم تأیید کیفیت','مشکل حمل‌ونقل',
  'آماده نبودن محل تحویل','محدودیت قانونی','شرایط جوی','حادثه یا خطر ایمنی','قطعی زیرساخت','سایر'
];
export const purchaseParties=['نامشخص','کارفرما','مدیر پروژه','سرپرست کارگاه','پیمانکار','مسئول خرید','تأمین‌کننده','حمل‌کننده','طراح یا مشاور','عوامل خارج از اختیار','سایر'];
export const purchaseReviews={pending:'در انتظار بررسی',eligible:'مجاز',ineligible:'غیرمجاز'};
export function validPurchaseReasons(list){
  return Array.isArray(list) && list.length>0 && list.length<=100 && new Set(list).size===list.length &&
    list.every(text=>typeof text==='string' && text.trim()===text && text.length>0 && text.length<=100);
}
export function reasonsForPurchase(settings){
  const list=settings?.purchaseRules?.holdReasons;
  return validPurchaseReasons(list)?list:purchaseReasons;
}
