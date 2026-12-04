// ============ MAIL INLEZEN (v48) ============
// Een mail uit Outlook (.msg, klassiek Outlook) of webmail / nieuw Outlook (.eml) wordt in de
// browser uitgelezen: onderwerp, afzender, datum en tekst. Het bestand zelf gaat nergens heen;
// alleen de tekst komt in de taak (en die staat achter de login, niet in een openbare map).

const MAIL_MAX_TEKST = 3000;

async function leesMail(file){
  const naam = (file.name || '').toLowerCase();
  const buf = new Uint8Array(await file.arrayBuffer());
  const isCfb = buf.length > 8 && buf[0]===0xD0 && buf[1]===0xCF && buf[2]===0x11 && buf[3]===0xE0;
  if(isCfb || naam.endsWith('.msg')) return leesMsg(buf);
  // Echte latin1 (byte = teken). TextDecoder('latin1') is in browsers windows-1252 en
  // verminkt dan bytes 0x80-0x9F, zoals een deel van een UTF-8 €-teken.
  let ruw = '';
  for(let i=0; i<buf.length; i+=0x8000) ruw += String.fromCharCode.apply(null, buf.subarray(i, i+0x8000));
  return leesEml(ruw);
}

function mailTekstOpschonen(t){
  return String(t||'').replace(/\r\n?/g,'\n').replace(/[ \t]+\n/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
}
function htmlNaarTekst(html){
  const doc = new DOMParser().parseFromString(String(html||''), 'text/html');
  doc.querySelectorAll('script,style,head').forEach(e=>e.remove());
  doc.querySelectorAll('br').forEach(e=>e.replaceWith('\n'));
  doc.querySelectorAll('p,div,tr,li,h1,h2,h3,h4').forEach(e=>e.append('\n'));
  return doc.body ? doc.body.textContent : '';
}
function decodeerBytes(bytes, charset){
  try{ return new TextDecoder((charset||'utf-8').toLowerCase()).decode(bytes); }
  catch(_){ return new TextDecoder('utf-8').decode(bytes); }
}
const latin1Bytes = s => Uint8Array.from(s, c => c.charCodeAt(0) & 0xFF);

// ---------- .eml (RFC 822 / MIME) ----------
function emlHeaders(blok){
  const h = {};
  blok.replace(/\r\n?/g,'\n').replace(/\n[ \t]+/g,' ').split('\n').forEach(regel=>{
    const i = regel.indexOf(':');
    if(i > 0){ const k = regel.slice(0,i).trim().toLowerCase(); if(!(k in h)) h[k] = regel.slice(i+1).trim(); }
  });
  return h;
}
// =?utf-8?B?...?= en =?iso-8859-1?Q?...?=
function emlWoorden(s){
  return String(s||'').replace(/\?=\s+=\?/g,'?==?').replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g,(_,cs,enc,txt)=>{
    try{
      const bytes = enc.toUpperCase()==='B'
        ? latin1Bytes(atob(txt))
        : latin1Bytes(txt.replace(/_/g,' ').replace(/=([0-9A-Fa-f]{2})/g,(_,x)=>String.fromCharCode(parseInt(x,16))));
      return decodeerBytes(bytes, cs);
    }catch(_){ return txt; }
  });
}
function emlParam(waarde, naam){
  const m = String(waarde||'').match(new RegExp(naam+'\\s*=\\s*("([^"]*)"|[^;\\s]+)','i'));
  return m ? (m[2] ?? m[1]) : '';
}
function emlDeelDecoderen(headers, body){
  const enc = (headers['content-transfer-encoding']||'').toLowerCase();
  const cs = emlParam(headers['content-type'],'charset') || 'utf-8';
  let bytes;
  if(enc==='base64'){ try{ bytes = latin1Bytes(atob(body.replace(/[^A-Za-z0-9+/=]/g,''))); }catch(_){ bytes = latin1Bytes(body); } }
  else if(enc==='quoted-printable'){
    bytes = latin1Bytes(body.replace(/=\r?\n/g,'').replace(/=([0-9A-Fa-f]{2})/g,(_,x)=>String.fromCharCode(parseInt(x,16))));
  }else bytes = latin1Bytes(body);
  return decodeerBytes(bytes, cs);
}
// Zoekt text/plain, anders text/html, ook in geneste multiparts. Bijlagen worden overgeslagen.
function emlZoekTekst(headers, body, diepte=0){
  const type = (headers['content-type']||'text/plain').toLowerCase();
  if(/attachment/i.test(headers['content-disposition']||'')) return null;
  if(type.startsWith('multipart/') && diepte < 6){
    const grens = emlParam(headers['content-type'],'boundary');
    if(!grens) return null;
    const delen = body.split('--'+grens).slice(1).filter(d=>!d.startsWith('--'));
    let html = null;
    for(const deel of delen){
      const d = deel.replace(/^\r?\n/,'');
      const scheid = d.search(/\r?\n\r?\n/);
      if(scheid < 0) continue;
      const r = emlZoekTekst(emlHeaders(d.slice(0,scheid)), d.slice(scheid).replace(/^\r?\n\r?\n/,''), diepte+1);
      if(r && r.soort==='plain') return r;
      if(r && !html) html = r;
    }
    return html;
  }
  if(type.startsWith('text/plain')) return {soort:'plain', tekst: emlDeelDecoderen(headers, body)};
  if(type.startsWith('text/html')) return {soort:'html', tekst: htmlNaarTekst(emlDeelDecoderen(headers, body))};
  return null;
}
function leesEml(ruw){
  const scheid = ruw.search(/\r?\n\r?\n/);
  if(scheid < 0) throw new Error('Dit lijkt geen mailbestand');
  const headers = emlHeaders(ruw.slice(0,scheid));
  if(!headers.from && !headers.subject) throw new Error('Dit lijkt geen mailbestand (geen afzender of onderwerp)');
  const body = ruw.slice(scheid).replace(/^\r?\n\r?\n/,'');
  const van = emlWoorden(headers.from||'');
  const m = van.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>/);
  const datum = headers.date ? new Date(headers.date) : null;
  const gevonden = emlZoekTekst(headers, body);
  return {
    onderwerp: emlWoorden(headers.subject||'').trim(),
    van: (m ? (m[1].trim() || m[2]) : van).trim(),
    vanMail: m ? m[2].trim() : (van.includes('@') ? van.trim() : ''),
    datum: datum && !isNaN(datum) ? datum : null,
    tekst: mailTekstOpschonen(gevonden ? gevonden.tekst : '')
  };
}

// ---------- .msg (Outlook, OLE/CFB-container) ----------
function leesCfb(buf){
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const u32 = o => dv.getUint32(o, true);
  const secSize = 1 << dv.getUint16(0x1E, true);
  const miniSize = 1 << dv.getUint16(0x20, true);
  const miniCutoff = u32(0x38);
  const sectorOffset = s => (s + 1) * secSize;
  const EIND = 0xFFFFFFFA;
  // FAT-sectoren uit de DIFAT (109 in de header, daarna een keten van DIFAT-sectoren)
  const fatSectoren = [];
  for(let i=0;i<109;i++){ const s=u32(0x4C+i*4); if(s < EIND) fatSectoren.push(s); }
  let difat = u32(0x44), n = u32(0x48);
  const per = secSize/4 - 1;
  for(let k=0; k<n && difat < EIND && k<1000; k++){
    const o = sectorOffset(difat);
    for(let i=0;i<per;i++){ const s=u32(o+i*4); if(s < EIND) fatSectoren.push(s); }
    difat = u32(o+per*4);
  }
  const fat = [];
  fatSectoren.forEach(s=>{ const o=sectorOffset(s); for(let i=0;i<secSize/4;i++) fat.push(u32(o+i*4)); });
  const keten = (start, tabel) => { const uit=[]; let s=start; const gezien=new Set();
    while(s < EIND && !gezien.has(s) && s < tabel.length){ gezien.add(s); uit.push(s); s = tabel[s]; } return uit; };
  const leesKeten = (start, grootte) => {
    const uit = new Uint8Array(grootte); let p = 0;
    for(const s of keten(start, fat)){ if(p>=grootte) break; const o=sectorOffset(s); const stuk=buf.subarray(o, Math.min(o+secSize, buf.length)).subarray(0, grootte-p); uit.set(stuk,p); p+=stuk.length; }
    return uit;
  };
  // Directory
  const dirKeten = keten(u32(0x30), fat);
  const entries = [];
  dirKeten.forEach(s=>{ const o=sectorOffset(s); for(let i=0;i<secSize/128;i++){ const e=o+i*128; if(e+128>buf.length) break;
    const len = dv.getUint16(e+0x40, true);
    const naam = len>2 ? new TextDecoder('utf-16le').decode(buf.subarray(e, e+len-2)) : '';
    entries.push({naam, type:buf[e+0x42], links:u32(e+0x44), rechts:u32(e+0x48), kind:u32(e+0x4C), start:u32(e+0x74), grootte:u32(e+0x78)});
  }});
  const root = entries[0];
  if(!root || root.type !== 5) throw new Error('Kan dit Outlook-bestand niet lezen');
  const miniFat = []; const mfStart = u32(0x3C);
  if(mfStart < EIND){ for(const s of keten(mfStart, fat)){ const o=sectorOffset(s); for(let i=0;i<secSize/4;i++) miniFat.push(u32(o+i*4)); } }
  const miniStream = root.start < EIND ? leesKeten(root.start, root.grootte) : new Uint8Array(0);
  const leesStream = e => {
    if(e.grootte < miniCutoff){
      const uit = new Uint8Array(e.grootte); let p=0;
      for(const s of keten(e.start, miniFat)){ if(p>=e.grootte) break; const stuk=miniStream.subarray(s*miniSize, s*miniSize+miniSize).subarray(0, e.grootte-p); uit.set(stuk,p); p+=stuk.length; }
      return uit;
    }
    return leesKeten(e.start, e.grootte);
  };
  // Alleen de directe kinderen van de root: daar staan de eigenschappen van de mail zelf.
  const kinderen = new Map(); const stapel=[root.kind]; const gezien=new Set();
  while(stapel.length){ const i=stapel.pop(); if(i>=entries.length || i===0xFFFFFFFF || gezien.has(i)) continue; gezien.add(i);
    const e=entries[i]; if(e.type===2) kinderen.set(e.naam.toLowerCase(), e); stapel.push(e.links, e.rechts); }
  return { stream: naam => { const e=kinderen.get(naam.toLowerCase()); return e ? leesStream(e) : null; } };
}
function leesMsg(buf){
  const cfb = leesCfb(buf);
  const prop = id => {
    const u = cfb.stream(`__substg1.0_${id}001F`);
    if(u) return new TextDecoder('utf-16le').decode(u).replace(/\0+$/,'');
    const a = cfb.stream(`__substg1.0_${id}001E`);
    if(a) return decodeerBytes(a, 'windows-1252').replace(/\0+$/,'');
    return '';
  };
  let tekst = prop('1000');
  if(!tekst){ const h = cfb.stream('__substg1.0_10130102'); if(h) tekst = htmlNaarTekst(decodeerBytes(h,'utf-8')); }
  // Datum uit de vaste eigenschappen: 32 bytes kop, dan blokjes van 16 (tag, vlaggen, waarde).
  let datum = null;
  const props = cfb.stream('__properties_version1.0');
  if(props && props.length > 32){
    const dv = new DataView(props.buffer, props.byteOffset, props.byteLength);
    const tijden = {};
    for(let o=32; o+16<=props.length; o+=16){
      const tag = dv.getUint32(o, true);
      if((tag & 0xFFFF) === 0x0040){
        const ft = dv.getUint32(o+8, true) + dv.getUint32(o+12, true) * 4294967296;
        if(ft > 0) tijden[tag >>> 16] = new Date(ft/10000 - 11644473600000);
      }
    }
    datum = tijden[0x0E06] || tijden[0x0039] || tijden[0x3007] || null;
  }
  const vanMail = prop('5D01') || prop('0C1F') || prop('0065');
  const onderwerp = prop('0037');
  if(!onderwerp && !tekst) throw new Error('Geen mail gevonden in dit Outlook-bestand');
  return {
    onderwerp: onderwerp.trim(),
    van: (prop('0C1A') || prop('0042') || vanMail).trim(),
    vanMail: /@/.test(vanMail) ? vanMail.trim() : '',
    datum, tekst: mailTekstOpschonen(tekst)
  };
}

// ---------- Originele mail privé bewaren (v49) ----------
// Map werkhub-mail is NIET openbaar: alleen Remy's ingelogde account mag erin (RLS op
// storage.objects). Er bestaat dus geen link die iemand anders kan openen; openen gaat
// altijd met het login-token van dit moment.
const MAIL_BUCKET = 'werkhub-mail';
const MAIL_MAX_BYTES = 25 * 1024 * 1024;

function mailToken(){
  const token = getAccessToken();
  if(!token) throw new Error('Log opnieuw in om de mail te bewaren');
  return token;
}
async function mailBewaar(file, m){
  if(file.size > MAIL_MAX_BYTES) throw new Error('Mail is groter dan 25 MB');
  const ext = /\.msg$/i.test(file.name) ? 'msg' : 'eml';
  const pad = `${new Date().toISOString().slice(0,7)}/${crypto.randomUUID()}.${ext}`;
  const res = await fetch(`${SB_URL}/storage/v1/object/${MAIL_BUCKET}/${pad}`, {
    method:'POST',
    headers:{ apikey: SB_KEY, Authorization: `Bearer ${mailToken()}`, 'Content-Type':'application/octet-stream' },
    body: file
  });
  if(!res.ok) throw new Error('Mail bewaren mislukt (' + res.status + ')');
  return { pad, naam: String(file.name||`mail.${ext}`).slice(0,150),
    onderwerp: String(m?.onderwerp||'').slice(0,200), van: String(m?.van||'').slice(0,120),
    datum: m?.datum ? m.datum.toISOString() : null };
}
async function mailOpenen(pad, naam){
  if(!/^[0-9]{4}-[0-9]{2}\/[0-9a-f-]{36}\.(msg|eml)$/.test(pad)) throw new Error('Ongeldige mail');
  const res = await fetch(`${SB_URL}/storage/v1/object/authenticated/${MAIL_BUCKET}/${pad}`, {
    headers:{ apikey: SB_KEY, Authorization: `Bearer ${mailToken()}` }
  });
  if(!res.ok) throw new Error('Mail ophalen mislukt (' + res.status + ')');
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url; a.download = String(naam||pad.split('/').pop()).replace(/[\\/:*?"<>|]/g,'_');
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url), 30000);
}

// Kort blok voor in de notitie van een taak.
function mailNotitieBlok(m){
  const wanneer = m.datum ? m.datum.toLocaleString('nl-NL',{weekday:'short',day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}) : '';
  let tekst = m.tekst || '';
  if(tekst.length > MAIL_MAX_TEKST) tekst = tekst.slice(0, MAIL_MAX_TEKST).trimEnd() + '\n… (ingekort)';
  return [`📧 Mail van ${m.van || 'onbekend'}${m.vanMail && m.vanMail!==m.van ? ` <${m.vanMail}>` : ''}${wanneer ? ` · ${wanneer}` : ''}`,
    m.onderwerp ? `Onderwerp: ${m.onderwerp}` : '', '', tekst].filter((r,i)=>r || i===2).join('\n').trim();
}
