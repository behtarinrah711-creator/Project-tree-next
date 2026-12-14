export function timelineGrip(label){
  const grip = document.createElement('button');
  grip.type = 'button';
  grip.className = 'wbs-grip wbs-gantt-grip';
  grip.textContent = '⠿';
  grip.setAttribute('aria-label','جابه‌جایی '+label);
  return grip;
}
