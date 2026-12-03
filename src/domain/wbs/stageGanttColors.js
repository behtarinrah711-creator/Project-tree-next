export const stageGanttColors = [
  ['خاکستری پیش‌فرض', ''],
  ['آبی آسمانی', '#add8f5'],
  ['لیمویی', '#fff0a3'],
  ['مرجانی', '#f4b2ad'],
  ['یاسی', '#d4c2ed'],
  ['هلویی', '#ffd3aa'],
  ['صورتی', '#f3bedc'],
  ['آبی پریوش', '#b9c3f5'],
  ['کهربایی', '#f4ce79'],
  ['رز', '#e8a4b9'],
  ['آبی یخی', '#cceaf7'],
  ['بنفش روشن', '#c2a8e3'],
  ['شنی', '#e7d4be'],
  ['گلبهی', '#ffd8d5'],
  ['آبی فولادی روشن', '#a8bbd4'],
  ['زرد کره‌ای', '#f9e3b2'],
  ['ارغوانی روشن', '#dfaee3'],
  ['آبی نیلی روشن', '#a8aef0'],
  ['خاکی روشن', '#d8b6a4'],
  ['صورتی صدفی', '#f8dbec'],
];

export function stageGanttColor(value){
  return stageGanttColors.find(([, color])=>color===value)?.[1] || '';
}
