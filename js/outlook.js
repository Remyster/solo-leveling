// ============ OUTLOOK (v57): een taak met begintijd wordt een blok in je werkagenda ============
// De server mailt via een Google-script; Power Automate maakt er het blok van. Deze app geeft alleen
// een seintje. Is de database nog niet bijgewerkt of staat de schakelaar uit, dan is hier niets van te zien.
const OUTLOOK_NAMEN = ['Bezet','Monstername','Meting','Overleg','Onderhoud'];
const OUTLOOK_WACHT = 35000; // langer dan de Ongedaan-balk (20 s) en de 30 s van de database
// Niets in de app wacht hierop: we tonen de laatst bekende stand en verversen die als er antwoord is.
const OUTLOOK_KEY = 'werkhubOutlookAan';
let outlookStand = null;      // {aan, blokken, oud}, of null zolang het niet bestaat of onbekend is
try{ if(localStorage.getItem(OUTLOOK_KEY) === '1') outlookStand = {aan:true, blokken:[], oud:true}; }catch(e){ /* alleen gemak */ }
let outlookOntbreekt = false; // database nog niet bijgewerkt: dan pas bij opnieuw openen weer vragen

async function laadOutlook(toch){
  if(outlookOntbreekt && !toch) return null;
  try{
    const s = await sb('rpc/work_outlook_stand', {method:'POST', body:'{}', signal:AbortSignal.timeout(4000)});
    outlookStand = s && typeof s.aan === 'boolean' ? {aan:s.aan, blokken:Array.isArray(s.blokken) ? s.blokken : [], weg:Array.isArray(s.weg) ? s.weg : [], weggehaald:Array.isArray(s.weggehaald) ? s.weggehaald : []} : null;
    outlookOntbreekt = false;
  }catch(error){
    if(!/could not find|does not exist|schema cache/i.test(error.message)) return outlookStand; // traag of offline: oude stand houden
    outlookStand = null; outlookOntbreekt = true;
  }
  try{ localStorage.setItem(OUTLOOK_KEY, outlookStand?.aan ? '1' : '0'); }catch(e){ /* alleen gemak */ }
  outlookAlarm();
  return outlookStand;
}
const outlookAan = ()=> !!outlookStand?.aan;
const outlookNieuw = ()=> outlookAan() ? {outlook_blok:true, outlook_naam:'Bezet'} : {};
const outlookMoment = t => t.deadline && t.begin_tijd ? new Date(`${t.deadline}T${t.begin_tijd.slice(0,5)}:00`).getTime() : 0;
const outlookBlok = t => outlookStand?.blokken.find(b=>b.taak === t.id && new Date(b.voor).getTime() === outlookMoment(t));
const outlookVerstuurd = id => !!outlookStand?.blokken.some(b=>b.taak === id && b.status === 'sent');

// Staat er nog een blok in je agenda op het oude, nog komende moment?
const outlookOud = t => outlookBlok(t)?.status === 'sent' && outlookMoment(t) > Date.now() ? '. Het oude blok in Outlook wordt weggehaald' : '';

function outlookTekst(t){
  if(!t.id || !outlookAan() || !t.outlook_blok) return '';
  const b = outlookBlok(t);
  if(b?.status === 'sent') return '📤 Verstuurd naar Outlook';
  if(b?.status === 'failed') return b.fout === 'outlook_onzeker'
    ? '⚠️ Niet zeker of de mail verstuurd is. Kijk in Outlook of het blok er staat.'
    : '⚠️ Versturen lukt nog niet. Ik probeer het elke 3 uur opnieuw.';
  if(outlookStand.oud || !outlookMoment(t) || outlookMoment(t) <= Date.now()) return '';
  return b?.fout ? '⏳ Versturen lukte nog niet, wordt opnieuw geprobeerd' : '⏳ Wacht op versturen';
}
const outlookMislukt = t => outlookAan() && t.outlook_blok && outlookBlok(t)?.status === 'failed';

function outlookRegel(t){
  const status = outlookTekst(t);
  return (status ? `<p class="hintje" role="status">${escapeHtml(status)}</p>` : '')
    + (t.id && outlookAan() && t.outlook_blok && outlookBlok(t)?.id && outlookMoment(t) > Date.now() && ['sent','failed'].includes(outlookBlok(t).status)
      ? `<p class="hintje">Verzet je de taak of gooi je hem weg, dan haalt WerkHub dit blok weg. Staat het blok niet in Outlook?</p>
         <button type="button" class="ag-meer" onclick="outlookOpnieuw('${escapeHtml(outlookBlok(t).id)}', this)">Opnieuw sturen</button>` : '')
    + outlookLater(t);
}
// Vaste taak: de server zet ook de komende 4 weken klaar (VAST-MIGRATIE.sql).
function outlookLater(t){
  if(!t.id || !outlookAan() || !t.outlook_blok || !isVasteTaak(t)) return '';
  const later = outlookStand.blokken.filter(b=>b.taak === t.id && new Date(b.voor).getTime() > Math.max(Date.now(), outlookMoment(t))).sort((a,b)=>new Date(a.voor) - new Date(b.voor));
  const stand = {sent:'📤 Verstuurd', failed:'⚠️ Lukt nog niet'};
  return later.length ? `<details class="outlook-oud"><summary>Ook in Outlook: ${later.length} ${later.length === 1 ? 'latere keer' : 'latere keren'}</summary>
    ${later.map(b=>`<p class="hintje">${escapeHtml(datumLang(isoDatum(new Date(b.voor))))}: ${stand[b.status] || '⏳ Wacht op versturen'}</p>${stand[b.status] && b.id
      ? `<button type="button" class="ag-meer" onclick="outlookOpnieuw('${escapeHtml(b.id)}', this)">Staat er niet? Opnieuw sturen</button>` : ''}`).join('')}</details>` : '';
}
function outlookVeld(t, isNieuw){
  if(!outlookAan()) return '';
  const naam = t.outlook_naam || 'Bezet', eigen = !OUTLOOK_NAMEN.includes(naam);
  return `<div class="field outlook" id="outlookVeld">
    <label class="outlook-vink"><input type="checkbox" id="fOutlook" ${isNieuw || t.outlook_blok ? 'checked' : ''}> Blokkeer in Outlook</label>
    <div id="outlookKeuze">
      <select id="fOutlookNaam" aria-label="Naam van het blok">${OUTLOOK_NAMEN.map(n=>`<option ${n===naam?'selected':''}>${n}</option>`).join('')}<option value="eigen" ${eigen?'selected':''}>Zelf typen…</option></select>
      <input type="text" id="fOutlookEigen" maxlength="60" aria-label="Eigen naam van het blok" placeholder="Naam van het blok" value="${eigen ? escapeHtml(naam) : ''}">
      <p class="hintje" id="outlookUitleg"></p>
    </div>
    <div id="outlookStandRegel">${outlookRegel(t)}</div>
  </div>`;
}
// Zet het veld in het taakscherm en ververst het zodra de server antwoordt.
function koppelOutlookVeld(t, isNieuw){
  const plek = document.getElementById('outlookPlek');
  let waarden = koppelOutlook(t);
  laadOutlook().then(()=>{
    if(!plek.isConnected) return;
    const regel = document.getElementById('outlookStandRegel');
    if(!outlookAan()){ plek.innerHTML = ''; waarden = ()=>({}); }
    else if(regel) regel.innerHTML = outlookRegel(t);
    else { plek.innerHTML = outlookVeld(t, isNieuw); waarden = koppelOutlook(t); }
  });
  return ()=>waarden();
}
function koppelOutlook(t){
  const vink = document.getElementById('fOutlook');
  if(!vink) return ()=>({});
  const el = x => document.getElementById(x), naam = el('fOutlookNaam'), eigen = el('fOutlookEigen'), uitleg = el('outlookUitleg');
  const teken = ()=>{
    const kan = !!(el('fDeadline').value && el('fBeginTijd').value);
    vink.disabled = !kan;
    el('outlookKeuze').classList.toggle('hidden', kan && !vink.checked);
    naam.disabled = !kan; eigen.classList.toggle('hidden', naam.value !== 'eigen');
    const kaal = !!t.team_id || naam.value === 'Bezet' || (naam.value === 'eigen' && /^(bezet)?$/i.test(eigen.value.trim()));
    uitleg.textContent = !kan ? 'Vul een datum en begintijd in, dan kan dit aan.'
      : t.team_id ? 'Teamtaak: in Outlook staat alleen "Bezet".'
      : kaal ? 'In Outlook staat alleen "Bezet", zonder details.'
      : 'Titel, locatie en notitie gaan mee via je Gmail. Tekst van een toegevoegde mail niet.';
    if(kan && el('fHerhaling')?.value !== 'eenmalig') uitleg.textContent += el('fHerhaling')?.value === 'dagelijks' ? ' Ook de komende week komt erin.' : ' Ook de komende 4 weken komen erin.';
  };
  ['fDeadline','fBeginTijd'].forEach(x=>el(x).addEventListener('input', teken));
  [vink, naam, el('fHerhaling')].forEach(x=>x?.addEventListener('change', teken)); eigen.addEventListener('input', teken);
  // De snelknoppen (Vandaag, Morgen) vullen de datum zonder input-event.
  el('fDeadline').closest('.field')?.addEventListener('click', ()=>setTimeout(teken, 0));
  teken();
  return ()=>({outlook_blok:vink.checked, outlook_naam:(naam.value === 'eigen' ? eigen.value.replace(/[|\s]+/g,' ').trim() : naam.value) || 'Bezet'});
}

// Seintje aan de server. Lukt het niet, dan pakt de klok op de server het op.
let outlookTimer = null, merkTimer = null;
// Na elke wijziging: de server ziet dan meteen welk blok niet meer klopt en haalt het zo weg.
function outlookMerk(){
  if(!outlookAan() || !(outlookStand.oud || outlookStand.blokken.length)) return;
  clearTimeout(merkTimer);
  merkTimer = setTimeout(()=>reminderApi('outlook', {}).catch(error=>console.warn('Outlook-seintje', error.message)), 3000);
}
async function outlookOpnieuw(blok, knop){
  knop.disabled = true; knop.textContent = 'Versturen…';
  try{ await reminderApi('outlook-opnieuw', {blok}); knop.textContent = '📤 Wordt opnieuw verstuurd'; }
  catch(error){ knop.disabled = false; knop.textContent = /block_not_available/.test(error.message) ? 'Kan niet: je taak of een andere taak gebruikt dit blok' : 'Lukte niet. Nog een keer'; console.warn('Opnieuw sturen', error.message); }
  await laadOutlook();
}
// Een oud blok dat niet weg wil: dat moet je weten, anders lijkt je werkagenda voller dan hij is.
function outlookAlarm(){
  const knop = document.getElementById('outlookAlarm'); if(!knop) return;
  const n = outlookAan() ? (outlookStand.weg || []).length : 0;
  knop.classList.toggle('hidden', !n);
  knop.textContent = n ? `⚠️ ${n} ${n === 1 ? 'oud blok staat' : 'oude blokken staan'} misschien nog in Outlook. Tik voor uitleg.` : '';
}
function outlookWegHtml(){
  const oud = outlookStand?.aan && outlookStand.weggehaald || [];
  return (outlookStand?.aan && outlookStand.weg || []).map(b=>`<div class="outlook-weg"><p class="hintje">⚠️ Kijk in Outlook of <b>${escapeHtml(b.naam)}</b> op ${escapeHtml(datumLang(b.begin.slice(0,10)))} om ${escapeHtml(b.begin.slice(11))} weg is.${/script_oud/.test(b.fout || '') ? ' Het Google-script is nog de oude versie: plak eerst de nieuwe.' : ''}</p>
    <button type="button" class="ag-meer" onclick="outlookOpnieuw('${escapeHtml(b.id)}', this)">Nog een keer weghalen</button></div>`).join('')
    + (oud.length ? `<details class="outlook-oud"><summary>Weggehaald uit Outlook (${oud.length})</summary>
      <p class="hintje">Outlook mist soms een mail. Staat een van deze blokken na een kwartier nog in je werkagenda? Laat hem dan nog een keer weghalen.</p>
      ${oud.map(b=>`<p class="hintje"><b>${escapeHtml(b.naam)}</b>, ${escapeHtml(datumLang(b.begin.slice(0,10)))} om ${escapeHtml(b.begin.slice(11))}</p>
      <button type="button" class="ag-meer" onclick="outlookOpnieuw('${escapeHtml(b.id)}', this)">Nog een keer weghalen</button>`).join('')}</details>` : '');
}
async function outlookSein(taakId){
  if(!outlookAan()) return;
  try{ await reminderApi('outlook', taakId ? {taak:taakId} : {}); }
  catch(error){ console.warn('Outlook-seintje', error.message); }
  await laadOutlook();
  outlookTeken();
}
function outlookTeken(){
  if(document.getElementById('tab-taken') && !document.getElementById('tab-taken').classList.contains('hidden')) tekenTaken();
}
function outlookStraks(){ if(!outlookAan()) return; clearTimeout(outlookTimer); outlookTimer = setTimeout(()=>outlookSein(), OUTLOOK_WACHT); }

// ---- Google-agenda (v59) ----
// De server vergelijkt je taken met Google en werkt bij wat anders is. Hier alleen een seintje na een
// wijziging; mis je dat (app dicht), dan pakt de klok op de server het binnen een kwartier op.
const AGENDA_KEY = 'werkhubAgendaAan';
let agendaTimer = null, agendaGezien = 0;
function agendaStraks(){
  if(localStorage.getItem(AGENDA_KEY) !== '1') return;
  clearTimeout(agendaTimer);
  agendaTimer = setTimeout(()=>reminderApi('agenda', {}).catch(error=>console.warn('Agenda-seintje', error.message)), 3000);
}
async function laadAgendaStand(){
  try{
    const s = await sb('rpc/work_agenda_stand', {method:'POST', body:'{}', signal:AbortSignal.timeout(6000)});
    if(typeof s?.aan !== 'boolean') return null;
    localStorage.setItem(AGENDA_KEY, s.aan ? '1' : '0');
    agendaGezien = Date.now(); agendaAlarm(s);
    return s;
  }catch(error){ return null; }
}
// Bij Taken: hooguit eens per minuut kijken. Loopt je agenda achter, dan zie je dat meteen.
function kijkAgendaStand(){ if(Date.now() - agendaGezien > 60000){ agendaGezien = Date.now(); laadAgendaStand(); } }
function agendaAlarm(s){
  const knop = document.getElementById('agendaAlarm'); if(!knop) return;
  const mis = s.aan ? s.mislukt : 0;
  knop.classList.toggle('hidden', !mis);
  knop.textContent = mis ? `⚠️ ${mis} ${mis === 1 ? 'taak staat' : 'taken staan'} niet goed in je Google-agenda. Tik voor uitleg.` : '';
}
const AGENDA_FOUT = {
  agenda_niet_gevonden:'Ik vind je agenda niet. Heet hij anders dan "Werk"? Zet de naam dan in het Google-script bij AGENDA.',
  agenda_naam_dubbel:'Je hebt twee agenda\'s met dezelfde naam. Geef er een een andere naam.',
  agenda_toestemming:'Google heeft nog toestemming nodig: voer in het script "toestemming" uit.',
  agenda_script_oud:'Het Google-script is nog de oude versie. Plak de nieuwe en zet een nieuwe versie live.',
  agenda_sleutel_onjuist:'De sleutel in Supabase en in het Google-script zijn niet gelijk.',
  agenda_geen_antwoord:'Google gaf geen antwoord. Probeer het zo nog eens.'
};
const agendaFout = tekst => AGENDA_FOUT[Object.keys(AGENDA_FOUT).find(k=>String(tekst).includes(k))] || (/missing_OUTLOOK/.test(tekst) ? 'Het adres of de sleutel van het Google-script ontbreekt in Supabase.' : 'Lukte niet: ' + tekst);
function agendaStandTekst(s){
  if(!s.aan) return 'Staat uit.';
  return ['Staat aan.', s.staat ? `${s.staat} ${s.staat === 1 ? 'taak' : 'taken'} in je agenda.` : '', s.wacht ? `${s.wacht} onderweg.` : '',
    s.mislukt ? `⚠️ ${s.mislukt} mislukt. ${agendaFout(s.fout || '')} Ik probeer het elke 3 uur opnieuw. Sneller: zet uit en weer aan.` : ''].filter(Boolean).join(' ');
}
async function koppelAgendaInstelling(){
  const vink = document.getElementById('fAgendaAan'), status = document.getElementById('agendaKoppelStatus');
  const stand = await laadAgendaStand();
  if(!vink.isConnected) return;
  if(!stand){ status.textContent = 'Kon niet laden, of dit staat nog niet klaar op de server.'; return; }
  vink.checked = stand.aan; vink.disabled = false; status.textContent = agendaStandTekst(stand);
  vink.addEventListener('change', async ()=>{
    const wil = vink.checked;
    vink.disabled = true; status.textContent = wil ? 'Koppeling met Google controleren…' : 'Uitzetten…';
    try{
      await reminderApi('agenda-aan', {aan:wil});
      localStorage.setItem(AGENDA_KEY, wil ? '1' : '0');
      if(wil){ status.textContent = 'Staat aan. Je taken worden erin gezet…'; await reminderApi('agenda', {}); }
      const nu = await laadAgendaStand();
      status.textContent = nu ? agendaStandTekst(nu) : wil ? 'Staat aan.' : 'Staat uit.';
    }catch(error){
      const nu = await laadAgendaStand();
      vink.checked = nu ? nu.aan : !wil;
      status.textContent = agendaFout(error.message);
    }finally{ vink.disabled = false; }
  });
}

// ---- Instellingen: de hoofdschakelaar ----
async function openOutlookInstelling(){
  openSheet(`<button class="closex" onclick="closeSheet()" aria-label="Sluiten">✕</button><h2>📤 Outlook en Google-agenda</h2>
    <p class="hintje">Een nieuwe taak met datum en begintijd wordt vanzelf een blok in je werkagenda. Bestaande taken blijven uit, tot je ze zelf aanvinkt. Verzet je een taak of gooi je hem weg, dan haalt WerkHub het oude blok weg. Dat duurt een paar minuten.</p>
    <label class="outlook-vink"><input type="checkbox" id="fOutlookAan" disabled> Blokken versturen</label>
    <p class="hintje" id="outlookStatus" role="status">Laden…</p>
    <div id="outlookWeg"></div>
    <h3 class="koppel-kop">📅 Google-agenda</h3>
    <p class="hintje">Werktaken met datum en begintijd staan vanzelf in je Google-agenda, met titel en locatie. Verzet je een taak, vink je hem vooraf af of gooi je hem weg, dan gaat je agenda mee. Verander titel, tijd en locatie in WerkHub en niet in Google; wat je zelf in de beschrijving typt blijft staan.</p>
    <label class="outlook-vink"><input type="checkbox" id="fAgendaAan" disabled> Taken in Google-agenda</label>
    <p class="hintje" id="agendaKoppelStatus" role="status">Laden…</p>`);
  koppelAgendaInstelling();
  const vink = document.getElementById('fOutlookAan'), status = document.getElementById('outlookStatus');
  const stand = await laadOutlook(true);
  if(!vink.isConnected) return;
  if(!stand){ status.textContent = 'Dit staat nog niet klaar op de server.'; return; }
  vink.checked = stand.aan; vink.disabled = false;
  document.getElementById('outlookWeg').innerHTML = outlookWegHtml();
  const zeg = ()=>{ status.textContent = vink.checked ? 'Staat aan.' : 'Staat uit. Er gaat niets naar Outlook.'; };
  zeg();
  vink.addEventListener('change', async ()=>{
    const wil = vink.checked;
    vink.disabled = true; status.textContent = wil ? 'Koppeling met Google controleren…' : 'Uitzetten…';
    try{ await reminderApi('outlook-aan', {aan:wil}); await laadOutlook(); zeg(); }
    catch(error){
      vink.checked = !wil;
      status.textContent = /missing_OUTLOOK/.test(error.message) ? 'Nog niet ingesteld: het adres of de sleutel van het Google-script ontbreekt in Supabase.'
        : /sleutel_onjuist/.test(error.message) ? 'De sleutel in Supabase en in het Google-script zijn niet gelijk.'
        : /script_niet_ingesteld/.test(error.message) ? 'In het Google-script ontbreekt SLEUTEL of ONTVANGER.'
        : 'Lukte niet: ' + error.message;
    }finally{ vink.disabled = false; }
  });
}
