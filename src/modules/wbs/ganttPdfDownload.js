const sizes = { A4:[297,210], A3:[420,297] };
export const isGanttRoll=paper=>['A1','A0','custom'].includes(paper);
export function paperDimensions(paper,orientation,rollWidth=59.4){
  if(isGanttRoll(paper))return [paper==='A1'?594:paper==='A0'?841:rollWidth*10,null];
  const [width,height]=sizes[paper] || sizes.A3;
  return orientation==='portrait'?[height,width]:[width,height];
}

export const ganttPaperMargin = 8;
const pt = mm => (mm*72/25.4).toFixed(3);

export function ganttPdfBlob(images,paper,orientation,rollWidth){
  const [width,fixedHeight]=paperDimensions(paper,orientation,rollWidth);
  const roll=isGanttRoll(paper);
  const sheets=roll?[images]:images.map(image=>[image]);
  const encoder=new TextEncoder();
  const chunks=[];
  const offsets=[0];
  let length=0;
  function append(value){
    const bytes=typeof value==='string'?encoder.encode(value):value;
    chunks.push(bytes);
    length+=bytes.byteLength;
  }
  function object(id,...parts){
    offsets[id]=length;
    append(`${id} 0 obj\n`);
    parts.forEach(append);
    append('\nendobj\n');
  }
  append(roll?'%PDF-1.6\n':'%PDF-1.4\n');
  object(1,'<< /Type /Catalog /Pages 2 0 R >>');
  object(2,`<< /Type /Pages /Count ${sheets.length} /Kids [${sheets.map((_,i)=>`${3+i*3} 0 R`).join(' ')}] >>`);
  sheets.forEach((tiles,index)=>{
    const page=3+index*3;
    const aspect=tiles.reduce((sum,t)=>sum+t.pixelHeight/t.pixelWidth,0);
    const imageWidth=roll?width-2*ganttPaperMargin:Math.min(width-2*ganttPaperMargin,(fixedHeight-2*ganttPaperMargin)/aspect);
    const height=fixedHeight??(imageWidth*aspect+2*ganttPaperMargin);
    // Keep PDF coordinates within 14,400 units even for rolls longer than 5.08 m.
    const unit=Math.max(1,Math.ceil(height/5080));
    const coord=mm=>pt(mm/unit);
    const resources=tiles.map((_,i)=>`/Chart${i} ${page+1+i} 0 R`).join(' ');
    const contents=page+1+tiles.length;
    object(page,`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${coord(width)} ${coord(height)}] ${unit>1?'/UserUnit '+unit:''} /Resources << /XObject << ${resources} >> >> /Contents ${contents} 0 R >>`);
    let y=height-ganttPaperMargin;
    let stream='';
    tiles.forEach(({bytes,pixelWidth,pixelHeight},i)=>{
      const h=imageWidth*pixelHeight/pixelWidth;
      y-=h;
      object(page+1+i,`<< /Type /XObject /Subtype /Image /Width ${pixelWidth} /Height ${pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.length} >>\nstream\n`,bytes,'\nendstream');
      stream+=`q ${coord(imageWidth)} 0 0 ${coord(h)} ${coord(width-ganttPaperMargin-imageWidth)} ${coord(y)} cm /Chart${i} Do Q\n`;
    });
    object(contents,`<< /Length ${stream.length} >>\nstream\n${stream}endstream`);
  });
  const xref=length;
  append(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  offsets.slice(1).forEach(offset=>append(`${String(offset).padStart(10,'0')} 00000 n \n`));
  append(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(chunks,{type:'application/pdf'});
}

function showGanttPdfPreview(documentRef,windowRef,images,settings){
  const {paper,orientation,title}=settings;
  const dialog=documentRef.createElement('dialog');
  dialog.className='gantt-pdf-preview';
  dialog.dir='rtl';
  dialog.setAttribute('aria-label','پیش‌نمایش PDF گانت');
  const pdfUrl=windowRef.URL.createObjectURL(ganttPdfBlob(images,paper,orientation,settings.rollWidth));
  const urls=[pdfUrl];
  const header=documentRef.createElement('header');
  const heading=documentRef.createElement('h2');
  heading.textContent='پیش‌نمایش PDF گانت';
  const close=documentRef.createElement('button');
  close.type='button';
  close.textContent='بازگشت';
  close.onclick=()=>dialog.close();
  const save=documentRef.createElement('a');
  save.href=pdfUrl;
  save.download=`${title || 'نمودار گانت'}.pdf`;
  save.textContent='ذخیرهٔ PDF';
  header.append(heading,close,save);
  const pages=documentRef.createElement('div');
  pages.className='gantt-pdf-preview-pages';
  pages.dataset.paper=paper;
  const roll=isGanttRoll(paper);
  const rollPage=roll?documentRef.createElement('div'):null;
  if(roll){
    rollPage.className='gantt-pdf-preview-page';
    rollPage.classList.add('gantt-roll-preview');
    pages.append(rollPage);
  }
  pages.dataset.orientation=roll||orientation==='portrait'?'portrait':'landscape';
  const number=new Intl.NumberFormat('fa-IR');
  images.forEach(({bytes},index)=>{
    const page=documentRef.createElement('div');
    page.className='gantt-pdf-preview-page';
    const image=documentRef.createElement('img');
    const url=windowRef.URL.createObjectURL(new Blob([bytes],{type:'image/jpeg'}));
    urls.push(url);
    image.src=url;
    image.alt=`صفحهٔ ${number.format(index+1)} از ${number.format(images.length)}`;
    if(roll){
      image.alt='بخش '+number.format(index+1)+' از پلات';
      rollPage.append(image);
      return;
    }
    page.append(image);
    pages.append(page);
  });
  dialog.append(header,pages);
  const cleanup=()=>{
    dialog.remove();
    urls.forEach(url=>windowRef.URL.revokeObjectURL(url));
  };
  dialog.addEventListener('close',cleanup,{once:true});
  documentRef.body.append(dialog);
  try {
    dialog.showModal();
  } catch(error) {
    cleanup();
    throw error;
  }
}

function paintGanttTitles(page,canvas,windowRef,offset=0,scale=canvas.height/page.getBoundingClientRect().height){
  const context=canvas.getContext('2d');
  if(!context)return;
  const bounds=page.getBoundingClientRect();
  context.save();
  // html2canvas leaves its capture offset on the context. Title positions use page coordinates.
  context.setTransform(canvas.width/bounds.width,0,0,scale,0,-offset*scale);
  context.textAlign='right';
  context.textBaseline='middle';
  const graphemes=new Intl.Segmenter('fa',{granularity:'grapheme'});
  for(const label of page.querySelectorAll('.gantt-print-title')){
    const style=windowRef.getComputedStyle(label);
    context.font=`${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    context.direction='rtl';
    const width=label.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight);
    if(width<=0)continue;
    let title=label.textContent;
    if(context.measureText(title).width>width){
      const chars=Array.from(graphemes.segment(title),part=>part.segment);
      let low=0,high=chars.length;
      while(low<high){
        const middle=Math.ceil((low+high)/2);
        if(context.measureText(chars.slice(0,middle).join('')+'…').width<=width)low=middle;
        else high=middle-1;
      }
      title=chars.slice(0,low).join('').trimEnd()+'…';
    }
    const box=label.getBoundingClientRect();
    context.fillStyle=style.color;
    context.fillText(title,box.right-bounds.left-parseFloat(style.paddingRight),box.top-bounds.top+box.height/2);
  }
  context.restore();
}

// Crop the SVG in the capture clone too, so very tall charts do not require
// decoding a single giant bitmap. Keep the original row coordinate system.
function cropRollSvg(page,y,height){
  const svg=page.querySelector('.gantt-print-chart-body svg');
  if(!svg)return;
  const box=svg.getBoundingClientRect();
  const top=box.top-page.getBoundingClientRect().top;
  const from=Math.max(0,y-top);
  const to=Math.min(box.height,y+height-top);
  // Keep the label coordinate space unchanged with intrinsic SVG spacers.
  const spacer=size=>{
    const gap=svg.ownerDocument.createElementNS(svg.namespaceURI,'svg');
    gap.setAttribute('height',String(size));
    gap.setAttribute('width','1');
    return gap;
  };
  if(to<=from){svg.replaceWith(spacer(box.height));return;}
  if(from>0)svg.before(spacer(from));
  if(to<box.height)svg.after(spacer(box.height-to));
  const width=svg.viewBox.baseVal.width;
  svg.setAttribute('viewBox',`0 ${from} ${width} ${to-from}`);
  svg.setAttribute('height',String(to-from));
  svg.removeAttribute('style');
}

export async function downloadGanttPdf({documentRef,windowRef,html,styles,settings}){
  const pdfSettings={...settings};
  const capture=documentRef.createElement('div');
  const [width]=paperDimensions(pdfSettings.paper,pdfSettings.orientation,pdfSettings.rollWidth);
  capture.className='gantt-pdf-capture';
  capture.innerHTML=`<style>.gantt-pdf-capture{position:fixed;left:-10000px;top:0;width:${width-2*ganttPaperMargin}mm;background:#fff}${styles}</style>${html}`;
  documentRef.body.append(capture);
  try{
    await documentRef.fonts?.ready;
    const range=documentRef.createRange();
    let nameWidth=0;
    for(const cell of capture.querySelectorAll('.gantt-print-names > div')){
      range.selectNodeContents(cell);
      const style=windowRef.getComputedStyle(cell);
      const padding=parseFloat(style.paddingLeft)+parseFloat(style.paddingRight);
      nameWidth=Math.max(nameWidth,range.getBoundingClientRect().width+padding);
    }
    capture.querySelector('style').textContent+=`.gantt-pdf-capture{--gantt-label-width:${Math.ceil(nameWidth)+2}px}`;
    const pages=[...capture.querySelectorAll('.gantt-print')];
    if(!pages.length)throw new Error('The Gantt export has no pages');
    const signature=capture.querySelector('.signature');
    if(signature)pages.at(-1).append(signature);
    const images=[];
    for(const page of pages){
      const bounds=page.getBoundingClientRect();
      const roll=isGanttRoll(pdfSettings.paper);
      const fullHeight=Math.ceil(bounds.height);
      const scale=roll?Math.min(2,7600/Math.ceil(bounds.width)):2;
      // Bound the capture canvas on mobile. PDF tiles share a single continuous page.
      const step=roll?Math.max(1,Math.floor(12000000/(Math.ceil(bounds.width)*scale*scale))):fullHeight;
      for(let y=0;y<fullHeight;y+=step){
        const height=Math.min(step,fullHeight-y);
        const canvas=await windowRef.html2canvas(page,{scale,y,height,
          onclone:roll && step<fullHeight?(_doc,clone)=>cropRollSvg(clone,y,height):undefined,
          backgroundColor:'#fff',useCORS:true,logging:false,windowWidth:Math.ceil(bounds.width)});
        paintGanttTitles(page,canvas,windowRef,y,scale);
        const jpg=windowRef.atob(canvas.toDataURL('image/jpeg',.94).split(',')[1]);
        images.push({bytes:Uint8Array.from(jpg,char=>char.charCodeAt(0)),pixelWidth:canvas.width,pixelHeight:canvas.height});
        canvas.width=canvas.height=0;
      }
    }
    showGanttPdfPreview(documentRef,windowRef,images,pdfSettings);
  } finally {
    capture.remove();
  }
}
