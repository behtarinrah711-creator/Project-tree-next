// Daily attachments live on reports, stop attachments on execution events.
export function stopPhotoReports(work){
  return (work?.executionHistory||[]).filter(event=>event && !event.trashed &&
    ['execution_obstacle','planned_pause'].includes(event.type) && Array.isArray(event.photos) && event.photos.length);
}

export function hasReportPhoto(work,id){
  const attached=record=>record && !record.trashed && Array.isArray(record.photos) &&
    record.photos.some(photo=>photo && !photo.trashed && photo.id && String(photo.id)===id);
  return (work.executionReports||[]).some(attached) || stopPhotoReports(work).some(attached);
}
