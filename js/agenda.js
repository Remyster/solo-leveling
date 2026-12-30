// ============ AGENDA (via edge function werkhub-agenda, geen Google-iframe/cookies) ============
// Eén bron voor het scherm Vandaag, voor "Verder kijken" en voor het inplannen van een taak.
const AGENDA_DAGEN = 90;
let agendaBron = null, agendaBezig = null;
// items = je afspraken zonder WerkHub-taken (die toont de app zelf al), alles = precies wat er in Google staat.

// Geeft altijd een bron terug, ook als het misgaat: {items, fouten, tot, afgekaptVanaf, fout, nietIngesteld, om}
async function haalAgenda(force=false){
  if(!force && agendaBron && !agendaBron.fout && Date.now() - agendaBron.om < 5*60*1000) return agendaBron;
  if(agendaBezig) return agendaBezig;
  agendaBezig = (async ()=>{
    const bron = {items:[], alles:[], fouten:[], tot:null, afgekaptVanaf:null, fout:'', nietIngesteld:false, om:Date.now()};
    try{
      if(!(await requireAuth())) throw new Error('Log in om je agenda te zien.');
      const res = await fetch(`${SB_URL}/functions/v1/werkhub-agenda?taken=1&days=${AGENDA_DAGEN}`, {
        cache:'no-store', headers:{ 'apikey': SB_KEY, 'Authorization': `Bearer ${getAccessToken()}` }
      });
      const data = await res.json().catch(()=>({}));
      if(res.status === 503){ bron.nietIngesteld = true; bron.fout = 'Agenda nog niet ingesteld.'; }
      else if(!res.ok || !Array.isArray(data.items)) throw new Error(data.error || `HTTP ${res.status}`);
      else {
        bron.alles = data.items;
        bron.items = data.items.filter(a=>!a.taak);
        bron.fouten = Array.isArray(data.errors) ? data.errors : [];
        // Een oudere serverversie stuurt geen 'tot' mee en kijkt maar 31 dagen vooruit.
        bron.tot = data.tot ? new Date(data.tot) : new Date(Date.now() + 30*864e5);
        const vol = data.afgekapt || (data.tot === undefined && data.items.length >= 300);
        if(vol && data.items.length) bron.afgekaptVanaf = agendaStartdag(data.items[data.items.length-1]);
      }
    }catch(error){ bron.fout = error.message || String(error); }
    agendaBron = bron;
    return bron;
  })();
  try{ return await agendaBezig; } finally { agendaBezig = null; }
}

const agendaStartdag = a => a.allDay ? String(a.start).slice(0,10) : isoDatum(new Date(a.start));
const agendaKlok = d => d.toLocaleTimeString('nl-NL', {hour:'2-digit', minute:'2-digit'});

// Alle afspraken op één dag. Een vakantie of nachtdienst telt op elke dag mee die hij raakt.
function agendaOpDag(items, datum){
  const dagStart = new Date(`${datum}T00:00:00`);
  const dagEind = new Date(dagStart); dagEind.setDate(dagEind.getDate()+1);
  const uit = [];
  for(const a of items){
    const basis = {titel:a.title || 'afspraak', sub:[a.location, a.calendar].filter(Boolean).join(' · ')};
    if(a.allDay){
      const s = String(a.start).slice(0,10), e = String(a.end || a.start).slice(0,10); // einddag telt niet mee
      if(datum === s || (s < datum && datum < e)) uit.push({...basis, van:null, tot:null, label:'hele dag', begin:''});
      continue;
    }
    const s = new Date(a.start), e = new Date(a.end || a.start);
    if(!(s < dagEind && (e > dagStart || s >= dagStart))) continue;
    const eerder = s < dagStart, later = e > dagEind;
    const van = eerder ? 0 : s.getHours()*60 + s.getMinutes();
    const tot = (later || e.getTime() === dagEind.getTime()) ? 1440 : e.getHours()*60 + e.getMinutes();
    uit.push({...basis, van, tot, begin: eerder ? '00:00' : agendaKlok(s),
      label: eerder && (later || tot === 1440) ? 'hele dag' : eerder ? `tot ${agendaKlok(e)}` : later ? `vanaf ${agendaKlok(s)}` : `${agendaKlok(s)}–${agendaKlok(e)}`,
      nu: s <= Date.now() && e > Date.now()});
  }
  return uit.sort((x,y)=>(x.begin||'').localeCompare(y.begin||''));
}

// Is de agenda voor deze dag echt helemaal bekend? Leeg = ja, anders een eerlijke zin.
function agendaTwijfel(bron, datum){
  if(!bron || bron.nietIngesteld) return 'Je agenda is niet gekoppeld; ik kijk alleen naar je taken.';
  if(bron.fout) return 'Je agenda kon niet geladen worden; ik kijk alleen naar je taken.';
  const dagEind = new Date(`${datum}T00:00:00`); dagEind.setDate(dagEind.getDate()+1);
  if(bron.tot && dagEind > bron.tot) return `Zo ver kan ik niet in je agenda kijken (tot ${fmtKorteDatum(isoDatum(new Date(bron.tot.getTime()-864e5)))}). Kijk zelf even in Google.`;
  if(bron.afgekaptVanaf && datum >= bron.afgekaptVanaf) return 'Niet alle afspraken zijn geladen. Kijk zelf even in Google.';
  if(bron.fouten.length) return 'Eén van je agenda\'s kon niet geladen worden; dit is dus misschien niet alles.';
  return '';
}

function agendaDagHtml(bron, datum, kop, items = agendaOpDag(bron.items, datum)){
  return `<div class="agenda-dag"><div class="agenda-kop">${escapeHtml(kop)}</div>${items.length
    ? items.map(i=>`<div class="agenda-item${i.nu ? ' nu' : ''}"><span class="agenda-tijd">${escapeHtml(i.label)}</span><span>${escapeHtml(i.titel)}${i.sub ? `<small>${escapeHtml(i.sub)}</small>` : ''}</span></div>`).join('')
    : '<p class="agenda-leeg">Geen afspraken.</p>'}</div>`;
}

// Vandaag: alleen vandaag en morgen.
async function loadAgenda(force=false){
  const lijst = document.getElementById('agendaLijst');
  const status = document.getElementById('agendaStatus');
  if(!lijst) return;
  const bron = await haalAgenda(force);
  if(bron.nietIngesteld){
    lijst.innerHTML = '<p class="agenda-leeg">Agenda nog niet ingesteld: zet je geheime iCal-adres in Supabase als secret <b>AGENDA_ICS_URLS</b>.</p>';
    status.textContent = ''; return;
  }
  if(bron.fout){
    lijst.innerHTML = '<p class="agenda-leeg">Je agenda kon niet geladen worden.</p>';
    status.textContent = bron.fout; return;
  }
  lijst.innerHTML = agendaDagHtml(bron, plusDagen(0), 'Vandaag') + agendaDagHtml(bron, plusDagen(1), 'Morgen');
  status.textContent = `Bijgewerkt ${agendaKlok(new Date(bron.om))}` + (bron.fouten.length ? ` · let op: ${bron.fouten.join('; ')}` : '');
}

// Verder kijken: vanaf overmorgen, steeds twee weken erbij. Lege dagen slaan we over.
async function openAgendaVerder(){
  openSheet(`<button class="closex" onclick="closeSheet()" aria-label="Sluiten">✕</button><h2>📅 Verder kijken</h2>
    <div class="field"><label for="agSpring">Ga naar een dag</label><input type="date" id="agSpring" min="${plusDagen(0)}"></div>
    <div id="agDag"></div><div id="agVerder"><p class="agenda-leeg">Laden…</p></div>`);
  const bron = await haalAgenda();
  const host = document.getElementById('agVerder'), dagHost = document.getElementById('agDag');
  if(!host) return;
  document.getElementById('agSpring').addEventListener('change', e=>{
    const d = e.target.value;
    if(!d){ dagHost.innerHTML = ''; return; }
    const twijfel = agendaTwijfel(bron, d);
    const leeg = !agendaOpDag(bron.alles, d).length;
    dagHost.innerHTML = `<div class="ag-gekozen">${leeg && twijfel ? `<div class="agenda-kop">${escapeHtml(datumLang(d))}</div>` : agendaDagHtml(bron, d, datumLang(d), agendaOpDag(bron.alles, d))}${twijfel ? `<p class="pc-laden">${escapeHtml(twijfel)}</p>` : ''}</div>`;
  });
  if(bron.fout){ host.innerHTML = `<p class="agenda-leeg">Agenda laden mislukt: ${escapeHtml(bron.fout)}</p>`; return; }
  let tot = 1;
  const meer = ()=>{
    tot = Math.min(tot + 14, AGENDA_DAGEN - 1);
    let html = '', grens = '';
    for(let n=2; n<=tot; n++){
      const d = plusDagen(n), twijfel = agendaTwijfel(bron, d);
      const items = agendaOpDag(bron.alles, d);
      if(items.length) html += agendaDagHtml(bron, d, datumLang(d), items);
      if(twijfel) grens = twijfel;
    }
    host.innerHTML = (html || '<p class="agenda-leeg">Geen afspraken in deze periode.</p>')
      + `<p class="pc-laden">Tot en met ${escapeHtml(datumLang(plusDagen(tot)))}. ${escapeHtml(grens)}</p>`
      + (tot < AGENDA_DAGEN - 1 ? '<button type="button" class="ag-meer" id="agMeer">Nog 2 weken</button>' : '');
    document.getElementById('agMeer')?.addEventListener('click', meer);
  };
  meer();
}
