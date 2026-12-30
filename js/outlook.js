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
    outlookStand = s && typeof s.aan === 'boolean' ? {aan:s.aan, blokken:Array.isArray(s.blokken) ? s.blokken : []} : null;
    outlookOntbreekt = false;
  }catch(error){
    if(!/could not find|does not exist|schema cache/i.test(error.message)) return outlookStand; // traag of offline: oude stand houden
    outlookStand = null; outlookOntbreekt = true;
  }
  try{ localStorage.setItem(OUTLOOK_KEY, outlookStand?.aan ? '1' : '0'); }catch(e){ /* alleen gemak */ }
  return outlookStand;
}
const outlookAan = ()=> !!outlookStand?.aan;
const outlookNieuw = ()=> outlookAan() ? {outlook_blok:true, outlook_naam:'Bezet'} : {};
const outlookMoment = t => t.deadline && t.begin_tijd ? new Date(`${t.deadline}T${t.begin_tijd.slice(0,5)}:00`).getTime() : 0;
const outlookBlok = t => outlookStand?.blokken.find(b=>b.taak === t.id && new Date(b.voor).getTime() === outlookMoment(t));
const outlookVerstuurd = id => !!outlookStand?.blokken.some(b=>b.taak === id && b.status === 'sent');

// Staat er nog een blok in je agenda op het oude, nog komende moment?
const outlookOud = t => outlookBlok(t)?.status === 'sent' && outlookMoment(t) > Date.now() ? '. Haal het oude blok zelf weg in Outlook' : '';

function outlookTekst(t){
  if(!t.id || !outlookAan() || !t.outlook_blok) return '';
  const b = outlookBlok(t);
  if(b?.status === 'sent') return '✅ Verstuurd vanaf je Gmail';
  if(b?.status === 'failed') return b.fout === 'outlook_onzeker'
    ? '⚠️ Niet zeker of de mail verstuurd is. Kijk in Outlook of het blok er staat.'
    : '⚠️ Mislukt. Zet het blok zelf in Outlook.';
  if(outlookStand.oud || !outlookMoment(t) || outlookMoment(t) <= Date.now()) return '';
  return b?.fout ? '⏳ Versturen lukte nog niet, wordt opnieuw geprobeerd' : '⏳ Wacht op versturen';
}
const outlookMislukt = t => outlookAan() && t.outlook_blok && outlookBlok(t)?.status === 'failed';

function outlookRegel(t){
  const status = outlookTekst(t);
  return (status ? `<p class="hintje" role="status">${escapeHtml(status)}</p>` : '')
    + (t.id && outlookVerstuurd(t.id) ? '<p class="hintje">Verzet? Haal het oude blok zelf weg in Outlook. Zet je hem terug op een tijd die al verstuurd was, dan komt er geen nieuw blok.</p>' : '');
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
  };
  ['fDeadline','fBeginTijd'].forEach(x=>el(x).addEventListener('input', teken));
  [vink, naam].forEach(x=>x.addEventListener('change', teken)); eigen.addEventListener('input', teken);
  // De snelknoppen (Vandaag, Morgen) vullen de datum zonder input-event.
  el('fDeadline').closest('.field')?.addEventListener('click', ()=>setTimeout(teken, 0));
  teken();
  return ()=>({outlook_blok:vink.checked, outlook_naam:(naam.value === 'eigen' ? eigen.value.replace(/[|\s]+/g,' ').trim() : naam.value) || 'Bezet'});
}

// Seintje aan de server. Lukt het niet, dan pakt de klok op de server het op.
let outlookTimer = null;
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

// ---- Instellingen: de hoofdschakelaar ----
async function openOutlookInstelling(){
  openSheet(`<button class="closex" onclick="closeSheet()" aria-label="Sluiten">✕</button><h2>📤 Blokken in Outlook</h2>
    <p class="hintje">Een nieuwe taak met datum en begintijd wordt vanzelf een blok in je werkagenda. Bestaande taken blijven uit, tot je ze zelf aanvinkt.</p>
    <label class="outlook-vink"><input type="checkbox" id="fOutlookAan" disabled> Blokken versturen</label>
    <p class="hintje" id="outlookStatus" role="status">Laden…</p>`);
  const vink = document.getElementById('fOutlookAan'), status = document.getElementById('outlookStatus');
  const stand = await laadOutlook(true);
  if(!vink.isConnected) return;
  if(!stand){ status.textContent = 'Dit staat nog niet klaar op de server.'; return; }
  vink.checked = stand.aan; vink.disabled = false;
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
