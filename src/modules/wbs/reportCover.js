import {stopPhotoReports} from '../../domain/reportPhotoSources.js';

export function cardPhotoEntries(work,reports,dayOf,today,projectId){
  const stops=stopPhotoReports(work).filter(event=>event.day && event.day<=today)
    .map(event=>({photos:event.photos,reportDay:event.day,createdAt:event.at}));
  // Resolve incomplete file references in the current project's report folder.
  const sources=[...reports,...stops].map(report=>({
    ...report,photos:Array.isArray(report.photos)?report.photos.map(photo=>{
      if(!photo?.id)return photo;
      return {...photo,category:'reports',projectId,recordId:photo.recordId||work.id};
    }):[],
  }));
  return coverPhotos(sources,dayOf);
}

// Report uploads use mime. Older records can use type, mimeType or inline image data.
export function coverPhotos(reports,dayOf){
  return reports.flatMap(report=>{
    if(!report || report.trashed || !Array.isArray(report.photos))return [];
    return report.photos.slice().reverse().filter(photo=>{
      if(typeof photo==='string')return /^data:image\/(?:jpe?g|png|webp|gif);base64,/i.test(photo);
      if(!photo || photo.trashed)return false;
      return (photo.category==='reports' && photo.id) || photo.hasThumbnail || [photo.mime,photo.mimeType,photo.type].some(type=>/^image\//i.test(type))
        || /\.(png|jpe?g|webp|gif)$/i.test(photo.name||'');
    }).map(photo=>({
      photo,day:dayOf(report),
      at:new Date(photo.uploadedAt||photo.createdAt||report.createdAt||0).getTime()||0,
    }));
  }).sort((a,b)=>b.at-a.at);
}

export async function loadCoverPhoto(entries,fetchFile,image,onFailure){
  let failure;
  for(const entry of entries){
    for(const thumbnail of entry.photo.hasThumbnail?[true,false]:[false]){
      if(!image.isConnected)return null;
      let url;
      try{
        const blob=await fetchFile(entry.photo,thumbnail);
        if(!image.isConnected)return null;
        url=URL.createObjectURL(blob);
        const loaded=await new Promise(resolve=>{
          image.onload=()=>resolve(true);
          image.onerror=()=>resolve(false);
          image.src=url;
        });
        if(loaded)return entry;
        failure='عکس خوانده نشد';
      }catch(error){
        if(error?.name==='AbortError')return null;
        failure=error?.message;
        // A missing thumbnail or inaccessible file need not hide earlier reports.
      }finally{
        image.onload=image.onerror=null;
        if(url)URL.revokeObjectURL(url);
      }
    }
  }
  if(failure)onFailure?.(failure);
  return null;
}
