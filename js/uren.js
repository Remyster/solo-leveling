// ============ GEDEELDE DATUMHULPJES ============
// Het Uren-tabblad is op 18 december 2026 weggehaald (Remy gebruikte het niet). De uren die al
// in work_load staan blijven gewoon in de database en in de backup; alleen het scherm is weg.
// Wat hier overblijft zijn hulpjes die de rest van WerkHub gebruikt.
function fmtUren(n){
  return Number(n||0).toFixed(2).replace(/0+$/,'').replace(/\.$/,'').replace('.', ',');
}
function isoDatum(d){
  return new Date(d.getTime() - d.getTimezoneOffset()*60000).toISOString().slice(0,10);
}
function weekBereik(d = new Date()){
  const start = new Date(d); start.setHours(0,0,0,0);
  start.setDate(start.getDate() - (start.getDay()+6)%7);   // maandag
  const eind = new Date(start); eind.setDate(eind.getDate()+6);
  return [start, eind];
}
function isoWeek(d){
  const date = new Date(d.getTime());
  date.setHours(0,0,0,0);
  date.setDate(date.getDate() + 3 - (date.getDay()+6)%7);
  const week1 = new Date(date.getFullYear(),0,4);
  return date.getFullYear()+'-'+(1 + Math.round(((date-week1)/86400000 - 3 + (week1.getDay()+6)%7)/7));
}
