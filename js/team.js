// ============ TEAM / PRET (v50: compact) ============
// Eén invoerregel bovenaan, alles daaronder als korte regels die openklappen.
// Geen formulieren, geen vinkjes vooraf, geen "weet je het zeker": wat je typt wordt
// meteen bewaard, en weghalen kan ongedaan gemaakt worden.
const TEAM_TYPES = {
  koffie:'Koffie', lunch:'Lunch', borrel:'Borrel', uitje:'Uitje',
  feestdagen:'Kerst / feestdagen', verjaardag:'Verjaardag', attentie:'Attentie', overig:'Ander teammoment'
};
const TEAM_STATUS = {
  moment:{idee:'Idee',afstemmen:'Afstemmen',gepland:'Gepland',afgerond:'Afgerond'},
  afspraak:{nog_te_bevestigen:'Open',bevestigd:'Klaar',vervallen:'Vervallen'},
  notitie:{open:'Open',afgerond:'Klaar'},
  vraag:{open:'Open',afgerond:'Beantwoord'},
  idee:{open:'Open',afgerond:'Klaar'}
};
// Volgorde = volgorde van de knoppen. 'afspraak' is alleen voor oude rijen.
const TEAM_SOORT = {
  vraag:{emoji:'❓',naam:'Vraag',veld:'Antwoord (vul in als je het weet)'},
  idee:{emoji:'💡',naam:'Idee',veld:'Uitwerking, wie, wat nodig'},
  notitie:{emoji:'📝',naam:'Notitie',veld:'Notitie'},
  moment:{emoji:'📅',naam:'Moment',veld:'Wat, waar, wie helpt'},
  afspraak:{emoji:'🤝',naam:'Afspraak',veld:'Afspraak'}
};
const TEAM_CHECK_LEEG = {voorkeur:false,vrijwillig:false,praktisch:false,akkoord:false,kosten:false};
// Vragen die Remy aan zijn leidinggevende gaat stellen; het antwoord vult hij later in.
const TEAM_START = [
  ['budget','Is er budget voor teamdingen? Hoeveel, en wie keurt het goed?'],
  ['kosten','Hoe gaan declaraties, cadeaus en inzamelingen?'],
  ['werktijd','Wat mag onder werktijd, en wat moet eerst akkoord?'],
  ['privacy','Wat doen we met verjaardagen, ziekte en persoonlijke dingen?'],
  ['praktisch','Hoe regelen we locatie, reservering, eten en uitnodigen?'],
  ['contact','Wie is mijn contactpersoon, en wie vervangt mij?']
];
const TEAM_SEED_KEY = 'werkhubTeamSeedV2';
let teamItems = [], teamTasks = [], teamFilter = 'alles', teamLoadVersion = 0;
let teamNieuwSoort = (()=>{ try{ const s=localStorage.getItem('werkhubTeamSoort'); return TEAM_SOORT[s] && s!=='afspraak' ? s : 'vraag'; }catch(e){ return 'vraag'; } })();
const teamOpen = new Set();
const teamTimers = {};

const teamIsKlaar = i => ['afgerond','bevestigd','vervallen'].includes(i.status);
function teamDate(value){
  if(!value) return true;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date=new Date(value+'T12:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0,10)===value;
}
function teamText(value, label, max, required=false){
  if(typeof value!=='string' || value.length>max || (required && !value.trim())){
    throw new Error(label+': '+(required ? 'verplicht, ' : '')+'maximaal '+max+' tekens');
  }
}
function validateTeamTask(payload){
  teamText(payload.titel,'Wat',120,true);
  teamText(payload.notitie,'Notitie',2000);
  teamText(payload.wie,'Wie',120);
  teamText(payload.waar,'Waar',200);
}
function teamError(error){
  console.error('WerkHub Team',error);
  const message=error.message || 'Onbekende fout';
  return /work_team|team_id|schema cache/i.test(message)
    ? 'Team laden mislukt: '+message+'. Controleer of TEAM-MIGRATIE.sql en TEAM-COMPACT-MIGRATIE.sql zijn uitgevoerd.'
    : 'Team laden mislukt: '+message;
}
// Status en velden die horen bij een (nieuwe) soort, met behoud van "klaar of niet".
function teamVeldenVoorSoort(item, soort, klaar=teamIsKlaar(item)){
  const status = {
    moment: klaar ? 'afgerond' : (item.soort==='moment' && !teamIsKlaar(item) ? item.status : (item.datum ? 'gepland' : 'idee')),
    afspraak: klaar ? 'bevestigd' : 'nog_te_bevestigen'
  }[soort] || (klaar ? 'afgerond' : 'open');
  return {
    soort, status,
    activiteitstype: soort==='moment' ? (item.activiteitstype || 'overig') : null,
    herzieningsdatum: soort==='afspraak' ? (item.herzieningsdatum || null) : null,
    seed_key: ['vraag','afspraak'].includes(soort) ? (item.seed_key || null) : null
  };
}
function teamOnderwerpUit(tekst){
  const t=tekst.replace(/\s+/g,' ').trim();
  if(t.length<=120) return {onderwerp:t, inhoud:''};
  const kort=t.slice(0,117).replace(/\s+\S*$/,'');
  return {onderwerp:(kort||t.slice(0,117))+'…', inhoud:tekst.trim().slice(0,2000)};
}

async function loadTeam(){
  const version=++teamLoadVersion;
  const host=document.getElementById('teamList');
  if(!teamItems.length) host.innerHTML='<p role="status" class="hintje">Team laden…</p>';
  try{
    const [items,tasks]=await Promise.all([
      sb('work_team?order=created_at.desc'),
      sb('work_tasks?team_id=not.is.null&order=deadline.asc.nullslast')
    ]);
    if(version!==teamLoadVersion) return;
    teamItems=items;teamTasks=tasks;
    renderTeam();
    teamGesprekLaden();
    teamBasisvragenErin();
  }catch(error){
    if(version!==teamLoadVersion) return;
    host.innerHTML=`<p class="team-error" role="alert">${escapeHtml(teamError(error))}</p><button class="btn ghost" id="teamRetry">Opnieuw laden</button>`;
    document.getElementById('teamRetry').addEventListener('click',loadTeam);
  }
}
// De 6 basisvragen staan er één keer vanzelf in. Haal je er een weg, dan komt hij niet terug.
async function teamBasisvragenErin(){
  try{ if(localStorage.getItem(TEAM_SEED_KEY)) return; }catch(e){ return; }
  const missing=TEAM_START.filter(([key])=>!teamItems.some(i=>i.seed_key===key));
  if(!missing.length){ try{ localStorage.setItem(TEAM_SEED_KEY,'1'); }catch(e){} return; }
  const userId=getAuthSession()?.user?.id;
  if(!userId) return;
  try{
    await sb('work_team?on_conflict=user_id,seed_key',{method:'POST',
      body:JSON.stringify(missing.map(([key,onderwerp])=>({user_id:userId,seed_key:key,soort:'vraag',onderwerp,inhoud:'',status:'open'}))),
      prefer:'resolution=ignore-duplicates,return=representation'});
    try{ localStorage.setItem(TEAM_SEED_KEY,'1'); }catch(e){}
    const items=await sb('work_team?order=created_at.desc');
    teamItems=items; renderTeam();
  }catch(error){ console.error('WerkHub Team basisvragen',error); }
}

function teamSorteer(rijen){
  // Met datum eerst (dichtstbijzijnde bovenaan), daarna nieuwste eerst.
  return [...rijen].sort((a,b)=>{
    if(a.datum && b.datum) return a.datum.localeCompare(b.datum);
    if(a.datum) return -1; if(b.datum) return 1;
    return String(b.created_at).localeCompare(String(a.created_at));
  });
}
function teamDatumKort(iso){
  return new Date(iso+'T12:00:00').toLocaleDateString('nl-NL',{weekday:'short',day:'numeric',month:'short'});
}
function teamRij(item){
  const s=TEAM_SOORT[item.soort]||TEAM_SOORT.notitie;
  const klaar=teamIsKlaar(item), open=teamOpen.has(item.id);
  const vandaag=isoDatum(new Date());
  const acties=teamTasks.filter(t=>t.team_id===item.id && t.status!=='klaar').length;
  const sub = item.soort==='vraag' && !item.inhoud.trim() ? '<span class="tm-leeg">nog geen antwoord</span>'
    : item.inhoud.trim() ? `<span class="tm-sub">${escapeHtml(item.inhoud.trim().split('\n')[0].slice(0,90))}</span>` : '';
  return `<div class="tm-rij${klaar?' klaar':''}${open?' open':''}" data-tm="${item.id}">
    <div class="tm-kop">
      <button type="button" class="tm-vink" data-tm-vink="${item.id}" aria-label="${klaar?'Weer open zetten':'Klaar'}" title="${klaar?'Weer open':'Klaar'}">${klaar?'✓':''}</button>
      <button type="button" class="tm-titel" data-tm-open="${item.id}" aria-expanded="${open}">
        <span class="tm-emoji">${s.emoji}</span>
        <span class="tm-tekst"><b>${escapeHtml(item.onderwerp)}</b>${sub}</span>
        ${item.datum?`<span class="tm-datum${item.datum<vandaag&&!klaar?' laat':''}">${escapeHtml(teamDatumKort(item.datum))}</span>`:''}
        ${acties?`<span class="tm-datum">✅ ${acties}</span>`:''}
      </button>
    </div>
    ${open?teamRijOpen(item):''}
  </div>`;
}
function teamRijOpen(item){
  const s=TEAM_SOORT[item.soort]||TEAM_SOORT.notitie;
  const soorten=Object.entries(TEAM_SOORT).filter(([k])=>k!=='afspraak' || item.soort==='afspraak');
  return `<div class="tm-body">
    <input type="text" class="tm-in" data-tm-veld="onderwerp" maxlength="120" value="${escapeHtml(item.onderwerp)}" aria-label="Onderwerp">
    <textarea class="tm-in" data-tm-veld="inhoud" maxlength="2000" placeholder="${escapeHtml(s.veld)}…" aria-label="${escapeHtml(s.veld)}">${escapeHtml(item.inhoud)}</textarea>
    <div class="tm-soorten" role="group" aria-label="Soort">${soorten.map(([k,v])=>`<button type="button" data-tm-soort="${k}" class="${k===item.soort?'sel':''}">${v.emoji} ${v.naam}</button>`).join('')}</div>
    <div class="tm-onder">
      <label class="tm-dat">📅 <input type="date" data-tm-veld="datum" value="${item.datum||''}" aria-label="Datum (optioneel)"></label>
      ${item.soort==='moment'?`<select data-tm-veld="activiteitstype" aria-label="Soort moment">${Object.entries(TEAM_TYPES).map(([k,v])=>`<option value="${k}" ${item.activiteitstype===k?'selected':''}>${escapeHtml(v)}</option>`).join('')}</select>`:''}
      <span class="tm-bewaard" aria-live="polite"></span>
    </div>
    ${teamTasks.filter(t=>t.team_id===item.id).map(t=>`<button type="button" class="tm-actie" data-team-task="${t.id}">${t.status==='klaar'?'✓':'✅'} ${escapeHtml(t.titel)}${t.deadline?` · ${escapeHtml(fmtTaakDatumTijd(t))}`:''}</button>`).join('')}
    <div class="tm-knoppen">
      <button type="button" class="btn ghost" data-team-action="${item.id}">+ Actie met datum</button>
      <button type="button" class="btn ghost" data-tm-weg="${item.id}" aria-label="Weghalen">🗑</button>
    </div>
  </div>`;
}
function teamActieRij(t){
  const item=teamItems.find(i=>i.id===t.team_id);
  return `<button type="button" class="tm-actie" data-team-task="${t.id}">${t.status==='klaar'?'✓':'✅'} <b>${escapeHtml(t.titel)}</b>${t.deadline?` · ${escapeHtml(fmtTaakDatumTijd(t))}`:''}${item?` <small>${escapeHtml(item.onderwerp)}</small>`:''}</button>`;
}
function renderTeam(){
  const host=document.getElementById('teamList');
  const telling=k=> k==='alles' ? teamItems.filter(i=>!teamIsKlaar(i)).length
    : k==='acties' ? teamTasks.filter(t=>t.status!=='klaar').length
    : teamItems.filter(i=>i.soort===k && !teamIsKlaar(i)).length;
  document.querySelectorAll('[data-team-filter]').forEach(b=>{
    b.classList.toggle('sel',b.dataset.teamFilter===teamFilter);
    const n=telling(b.dataset.teamFilter);
    b.querySelector('.n')?.replaceChildren(n?String(n):'');
  });
  let html='';
  if(teamFilter==='acties'){
    const open=teamTasks.filter(t=>t.status!=='klaar'), klaar=teamTasks.filter(t=>t.status==='klaar');
    html=open.length?open.map(teamActieRij).join(''):'<p class="hintje">Geen open acties. Open een vraag of idee en tik "+ Actie met datum".</p>';
    if(klaar.length) html+=`<details class="tm-klaar"><summary>✓ Klaar (${klaar.length})</summary>${klaar.map(teamActieRij).join('')}</details>`;
  }else{
    const rijen=teamItems.filter(i=>teamFilter==='alles' || i.soort===teamFilter || (teamFilter==='notitie' && i.soort==='afspraak'));
    const open=teamSorteer(rijen.filter(i=>!teamIsKlaar(i))), klaar=rijen.filter(teamIsKlaar);
    if(teamFilter==='alles'){
      const acties=teamTasks.filter(t=>t.status!=='klaar');
      if(acties.length) html+=`<div class="tm-acties-kop">✅ Acties</div>${acties.slice(0,3).map(teamActieRij).join('')}${acties.length>3?`<button type="button" class="tm-meer" data-team-ga="acties">nog ${acties.length-3} acties →</button>`:''}`;
    }
    html+=open.length?open.map(teamRij).join(''):'<p class="hintje">Niets open. Typ hierboven wat je kwijt wilt.</p>';
    if(klaar.length) html+=`<details class="tm-klaar"${klaar.some(i=>teamOpen.has(i.id))?' open':''}><summary>✓ Klaar (${klaar.length})</summary>${klaar.map(teamRij).join('')}</details>`;
  }
  host.innerHTML=html;
}

// ---- Opslaan (autosave per regel) ----
async function teamBewaar(id, velden, rij){
  const item=teamItems.find(i=>i.id===id);
  if(!item) return;
  const label=rij?.querySelector('.tm-bewaard');
  if('onderwerp' in velden){ velden.onderwerp=velden.onderwerp.trim(); if(!velden.onderwerp){ if(label) label.textContent='Onderwerp mag niet leeg'; return; } }
  if('datum' in velden && !teamDate(velden.datum||'')){ if(label) label.textContent='Ongeldige datum'; return; }
  if(label) label.textContent='bewaren…';
  try{
    const rows=await sb(`work_team?id=eq.${id}`,{method:'PATCH',body:JSON.stringify({...velden,updated_at:new Date().toISOString()})});
    if(!Array.isArray(rows) || rows.length!==1) throw new Error('niets bewaard, laad opnieuw');
    Object.assign(item,rows[0]);
    if(label && label.isConnected) label.textContent='✓ bewaard';
  }catch(error){
    console.error('WerkHub Team bewaren',error);
    if(label && label.isConnected) label.textContent='⚠️ Bewaren mislukt: '+error.message;
    else toast('Bewaren mislukt: '+error.message);
  }
}
function teamBewaarStraks(id, veld, waarde, rij){
  const key=id+':'+veld;
  clearTimeout(teamTimers[key]);
  const label=rij.querySelector('.tm-bewaard'); if(label) label.textContent='…';
  teamTimers[key]=setTimeout(()=>{ delete teamTimers[key]; teamBewaar(id,{[veld]:waarde},rij); },700);
}
function teamBewaarNu(){
  // Bij dichtklappen of wegtikken: wat nog in de wacht staat meteen bewaren.
  Object.keys(teamTimers).forEach(key=>{
    clearTimeout(teamTimers[key]); delete teamTimers[key];
    const [id,veld]=key.split(':');
    const rij=document.querySelector(`.tm-rij[data-tm="${id}"]`);
    const el=rij?.querySelector(`[data-tm-veld="${veld}"]`);
    if(el) teamBewaar(id,{[veld]:veld==='datum'?(el.value||null):el.value},rij);
  });
}

async function teamNieuw(tekst, soort){
  const {onderwerp,inhoud}=teamOnderwerpUit(tekst);
  if(!onderwerp) return null;
  const leeg={datum:null};
  const payload={onderwerp,inhoud,...teamVeldenVoorSoort(leeg,soort,false),checklist:{...TEAM_CHECK_LEEG}};
  delete payload.seed_key;
  const rows=await sb('work_team',{method:'POST',body:JSON.stringify(payload)});
  if(!Array.isArray(rows) || rows.length!==1) throw new Error('niets bewaard, controleer toegang');
  teamItems.unshift(rows[0]);
  return rows[0];
}

async function teamWeg(id){
  const item=teamItems.find(i=>i.id===id);
  if(!item) return;
  if(teamTasks.some(t=>t.team_id===id)){ toast('Er hangen acties aan; haal die eerst weg of zet ze op klaar'); return; }
  try{
    const rows=await sb(`work_team?id=eq.${id}`,{method:'DELETE'});
    if(!Array.isArray(rows) || rows.length!==1) throw new Error('niets weggehaald, laad opnieuw');
    teamItems=teamItems.filter(i=>i.id!==id); teamOpen.delete(id); renderTeam();
    toastActie(`🗑 Weg: ${item.onderwerp.slice(0,40)}`,'Ongedaan',async()=>{
      const terug={...item}; delete terug.updated_at;
      const r=await sb('work_team',{method:'POST',body:JSON.stringify(terug)});
      if(Array.isArray(r) && r[0]){ teamItems.unshift(r[0]); renderTeam(); }
    });
  }catch(error){ toast('Weghalen mislukt: '+error.message); }
}

// ---- Klikken en typen in de lijst (één set listeners op de host) ----
(function teamLijstKoppelen(){
  const host=document.getElementById('teamList');
  host.addEventListener('click',async e=>{
    const b=e.target.closest('button'); if(!b) return;
    if(b.dataset.tmOpen){
      const id=b.dataset.tmOpen;
      teamBewaarNu();
      // Eén tegelijk open: zo blijft de lijst kort.
      const wasOpen=teamOpen.has(id);
      teamOpen.clear();
      if(!wasOpen) teamOpen.add(id);
      renderTeam();
      if(teamOpen.has(id)){
        const rij=host.querySelector(`.tm-rij[data-tm="${id}"]`);
        const it=teamItems.find(i=>i.id===id);
        const veld=rij?.querySelector('textarea');
        if(veld && it && !it.inhoud) veld.focus({preventScroll:true});
      }
    }else if(b.dataset.tmVink){
      const id=b.dataset.tmVink, item=teamItems.find(i=>i.id===id); if(!item) return;
      teamBewaarNu();
      const velden=teamVeldenVoorSoort(item,item.soort,!teamIsKlaar(item));
      const oud=item.status;
      item.status=velden.status; renderTeam();
      try{
        await teamBewaar(id,{status:velden.status});
        if(teamIsKlaar(item)) toastActie(`✓ ${item.onderwerp.slice(0,40)}`,'Ongedaan',async()=>{ item.status=oud; renderTeam(); await teamBewaar(id,{status:oud}); renderTeam(); });
      }finally{ renderTeam(); }
    }else if(b.dataset.tmSoort){
      const rij=b.closest('.tm-rij'), id=rij.dataset.tm, item=teamItems.find(i=>i.id===id);
      if(!item || item.soort===b.dataset.tmSoort) return;
      teamBewaarNu();
      await teamBewaar(id,teamVeldenVoorSoort(item,b.dataset.tmSoort),rij);
      renderTeam();
    }else if(b.dataset.tmWeg){
      teamWeg(b.dataset.tmWeg);
    }else if(b.dataset.teamAction){
      teamBewaarNu();
      try{ await openTaskSheet(null,'pwn','',null,b.dataset.teamAction); }
      catch(error){ toast('Actie openen mislukt: '+error.message); console.error(error); }
    }else if(b.dataset.teamTask){
      try{ await openTaskSheet(b.dataset.teamTask,'pwn'); }
      catch(error){ toast('Actie openen mislukt: '+error.message); console.error(error); }
    }else if(b.dataset.teamGa){
      teamFilter=b.dataset.teamGa; renderTeam();
    }
  });
  host.addEventListener('input',e=>{
    const el=e.target.closest('[data-tm-veld]'); if(!el) return;
    const rij=el.closest('.tm-rij'), veld=el.dataset.tmVeld;
    if(veld==='datum' || veld==='activiteitstype'){
      teamBewaar(rij.dataset.tm,{[veld]:el.value||null},rij);
      return;
    }
    teamBewaarStraks(rij.dataset.tm,veld,el.value,rij);
  });
  host.addEventListener('focusout',e=>{ if(e.target.matches?.('[data-tm-veld]')) teamBewaarNu(); });
  window.addEventListener('pagehide',teamBewaarNu);
  document.addEventListener('visibilitychange',()=>{ if(document.hidden) teamBewaarNu(); });
})();

// ---- Snel toevoegen ----
function teamSoortKiezen(soort){
  teamNieuwSoort=soort;
  try{ localStorage.setItem('werkhubTeamSoort',soort); }catch(e){}
  document.querySelectorAll('[data-team-nieuw]').forEach(b=>b.classList.toggle('sel',b.dataset.teamNieuw===soort));
  const veld=document.getElementById('teamSnelTekst');
  veld.placeholder={vraag:'Welke vraag wil je stellen?',idee:'Wat is je idee?',notitie:'Wat wil je onthouden?',moment:'Welk moment? (koffie, lunch, uitje…)'}[soort];
}
document.querySelectorAll('[data-team-nieuw]').forEach(b=>b.addEventListener('click',()=>{ teamSoortKiezen(b.dataset.teamNieuw); document.getElementById('teamSnelTekst').focus(); }));
teamSoortKiezen(teamNieuwSoort);
document.getElementById('teamSnelForm').addEventListener('submit',async e=>{
  e.preventDefault();
  const veld=document.getElementById('teamSnelTekst'), knop=document.getElementById('teamSnelBtn');
  const tekst=veld.value.trim();
  if(!tekst){ veld.focus(); return; }
  if(knop.disabled) return;
  knop.disabled=true;
  try{
    const item=await teamNieuw(tekst,teamNieuwSoort);
    veld.value='';
    if(teamFilter!=='alles' && teamFilter!==item.soort) teamFilter='alles';
    renderTeam();
    const rij=document.querySelector(`.tm-rij[data-tm="${item.id}"]`);
    rij?.classList.add('nieuw');
    toast(`${TEAM_SOORT[item.soort].emoji} Erin gezet`);
  }catch(error){
    toast('Toevoegen mislukt: '+error.message+'. Je tekst staat er nog.');
    console.error('WerkHub Team toevoegen',error);
  }finally{ knop.disabled=false; veld.focus(); }
});
document.getElementById('teamFilters').addEventListener('click',event=>{
  const button=event.target.closest('[data-team-filter]');
  if(!button) return;
  teamBewaarNu();
  teamFilter=button.dataset.teamFilter;
  renderTeam();
});


// ============ TEAM: SPARREN MET AI (v46, compact in v50) ============
// Remy typt wat er speelt. Haiku reageert kort met opties en stelt hooguit 3 dingen voor.
// "Zet erin" zet het meteen in de lijst; een actie opent het taakformulier (die heeft een datum nodig).
let teamGesprek = [];

function teamPraatContext(){
  const vandaag=isoDatum(new Date());
  const open=teamItems.filter(i=>!teamIsKlaar(i)).slice(0,25)
    .map(i=>`- [${i.id}] ${i.soort}: ${i.onderwerp}${i.datum?` (${i.datum})`:''}${i.inhoud?` — ${i.inhoud.slice(0,120)}`:''}`);
  const acties=teamTasks.filter(t=>t.status!=='klaar').slice(0,15)
    .map(t=>`- actie: ${t.titel}${t.deadline?` (${t.deadline})`:''}`);
  return `Vandaag is ${vandaag} (${new Date().toLocaleDateString('nl-NL',{weekday:'long'})}).\nOPEN IN TEAM:\n${open.join('\n')||'(niets)'}\nOPEN ACTIES:\n${acties.join('\n')||'(geen)'}`;
}

const TEAM_PRAAT_SYSTEEM = `Je bent de sparringpartner van Remy, monteur bij drinkwaterbedrijf PWN en Pret-coördinator van zijn team: hij organiseert koffie, lunches, borrels, uitjes, feestdagen en attenties. Remy heeft ADHD: geef hem dus korte, concrete stappen, geen lappen tekst.

Remy vertelt wat hij gedaan heeft, wil doen of wat er speelt. Reageer als een maat:
- Heeft hij iets gedaan: erken het kort, en zeg wat logisch de volgende stap is.
- Vraagt hij hoe hij iets aanpakt: geef een kort stappenplan (max 5 stappen) dat hij morgen kan doen: wie aanspreken, wat regelen, wanneer.
- Wil hij iets of twijfelt hij: geef 2 of 3 concrete opties ("probeer dit, of dit"), met per optie één regel waarom.
- Max ~150 woorden. Spreektaal, Nederlands, geen opsommingen van regels of beleid.
- Geen medische details of geboortedata vragen of vastleggen. Persoonlijke momenten alleen als die collega dat wil; zeg dat er hooguit kort bij als het speelt.
- Budget, werktijd en goedkeuring bepaal jij niet: als het ertoe doet, stel het voor als vraag aan zijn leidinggevende.

Stel daarnaast hooguit 3 dingen voor om vast te leggen, alleen als het echt iets toevoegt:
- "vraag": iets wat Remy moet navragen (bij leidinggevende of team).
- "idee": een idee om uit te werken.
- "moment": een teammoment of attentie (activiteitstype: koffie, lunch, borrel, uitje, feestdagen, verjaardag, attentie, overig), met datum als die bekend is.
- "notitie": iets om te onthouden.
- "actie": een concrete taak met datum, ALLEEN gekoppeld aan een bestaand onderwerp uit OPEN IN TEAM (koppel_id = het id tussen [ ]). Is er geen passend onderwerp, stel dan een idee of moment voor.
Bestaat iets al in OPEN IN TEAM, stel het dan niet opnieuw voor.

Antwoord UITSLUITEND met geldige JSON:
{"antwoord":"je reactie aan Remy","voorstellen":[{"soort":"vraag|idee|moment|notitie|actie","onderwerp":"max 12 woorden","inhoud":"korte omschrijving","datum":"YYYY-MM-DD of leeg","activiteitstype":"alleen bij moment","koppel_id":"alleen bij actie"}]}`;

function teamVoorstelOpschonen(v){
  let soort=['vraag','idee','moment','notitie','actie','afspraak'].includes(v?.soort)?v.soort:null;
  if(!soort) return null;
  if(soort==='afspraak') soort='vraag';
  const datum=/^\d{4}-\d{2}-\d{2}$/.test(v.datum||'') && teamDate(v.datum) ? v.datum : null;
  const uit={soort,onderwerp:String(v.onderwerp||'').trim().slice(0,120),inhoud:String(v.inhoud||'').trim().slice(0,2000),datum};
  if(!uit.onderwerp) return null;
  if(soort==='moment') uit.activiteitstype=Object.hasOwn(TEAM_TYPES,v.activiteitstype)?v.activiteitstype:'overig';
  if(soort==='actie'){
    if(!teamItems.some(i=>i.id===v.koppel_id)) return {...uit,soort:'idee'};
    uit.koppel_id=v.koppel_id;
  }
  return uit;
}

async function teamGesprekLaden(){
  try{
    teamGesprek=(await sb('work_team_gesprek?order=created_at.desc&limit=20')||[]).reverse();
  }catch(error){
    console.error('WerkHub Team gesprek',error);
    const st=document.getElementById('teamPraatStatus');
    if(st && /work_team_gesprek|schema cache/i.test(error.message)) st.textContent='Gesprek laden mislukt: de tabel work_team_gesprek ontbreekt nog.';
  }
  teamGesprekTonen();
}

function teamGesprekTonen(){
  const host=document.getElementById('teamGesprek');
  if(!host) return;
  const wanneer=d=>new Date(d).toLocaleString('nl-NL',{weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
  const emoji=s=>({moment:'📅',afspraak:'❓',vraag:'❓',idee:'💡',notitie:'📝',actie:'✅'})[s]||'•';
  // Nieuwste bovenaan; oudere rondes ingeklapt achter "eerder".
  const rondes=[...teamGesprek].reverse().slice(0,8);
  const ronde=r=>`
    <div class="team-bericht ik"><span class="wanneer">Jij · ${escapeHtml(wanneer(r.created_at))}</span>${escapeHtml(r.vraag)}</div>
    <div class="team-bericht ai"><span class="tekst">${escapeHtml(r.antwoord||'(geen reactie)')}</span>${(r.voorstellen||[]).map((v,i)=>`<div class="team-voorstel"><span>${emoji(v.soort)} <b>${escapeHtml(v.onderwerp)}</b>${v.datum?` · ${escapeHtml(v.datum)}`:''}</span><button class="btn ghost" data-team-voorstel="${r.id}:${i}">➕ Zet erin</button></div>`).join('')}</div>`;
  host.innerHTML=rondes.length ? ronde(rondes[0]) + (rondes.length>1?`<details class="tm-klaar"><summary>Eerder (${rondes.length-1})</summary>${rondes.slice(1).map(ronde).join('')}</details>`:'') : '';
  host.querySelectorAll('[data-team-voorstel]').forEach(b=>b.addEventListener('click',async()=>{
    const [rid,idx]=b.dataset.teamVoorstel.split(':');
    const v=teamGesprek.find(r=>r.id===rid)?.voorstellen?.[Number(idx)];
    if(!v) return;
    b.disabled=true;
    const gelukt=await teamVoorstelOpenen(v);
    b.textContent=gelukt?'✓ Erin':'➕ Zet erin'; b.disabled=!!gelukt;
  }));
}

async function teamVoorstelOpenen(v){
  try{
    if(v.soort==='actie' && teamItems.some(i=>i.id===v.koppel_id)){
      await openTaskSheet(null,'pwn',v.onderwerp,null,v.koppel_id);
      const dl=document.getElementById('fDeadline');
      if(dl && v.datum){ dl.value=v.datum; dl.dispatchEvent(new Event('input',{bubbles:true})); }
      return false;
    }
    const soort=['vraag','idee','moment','notitie'].includes(v.soort)?v.soort:'idee';
    const item=await teamNieuw(v.onderwerp,soort);
    const extra={};
    if(v.inhoud) extra.inhoud=v.inhoud;
    if(v.datum) extra.datum=v.datum;
    if(soort==='moment' && v.activiteitstype) extra.activiteitstype=v.activiteitstype;
    if(v.datum && soort==='moment') extra.status='gepland';
    if(Object.keys(extra).length) await teamBewaar(item.id,extra);
    renderTeam();
    toast(`${TEAM_SOORT[soort].emoji} Erin gezet`);
    return true;
  }catch(error){ toast('Erin zetten mislukt: '+error.message); console.error(error); return false; }
}

async function teamPraat(){
  const veld=document.getElementById('teamPraatTekst');
  const knop=document.getElementById('teamPraatGo');
  const st=document.getElementById('teamPraatStatus');
  const vraag=veld.value.trim();
  if(!vraag){veld.focus();return;}
  if(knop.disabled) return;
  knop.disabled=true; st.textContent='Even denken…';
  try{
    // De laatste paar rondes gaan mee, zodat "doe optie 2" ook begrepen wordt.
    const eerder=teamGesprek.slice(-4).flatMap(r=>[
      {role:'user',content:r.vraag},
      {role:'assistant',content:JSON.stringify({antwoord:r.antwoord,voorstellen:r.voorstellen||[]})}]);
    const data=await aiMessages({
      model:AI_MODEL,max_tokens:2000,output_config:AI_OPTS,
      system:TEAM_PRAAT_SYSTEEM+'\n\n'+teamPraatContext(),
      messages:[...eerder,{role:'user',content:vraag.slice(0,4000)}]
    });
    const raw=aiTekst(data);
    let j={};
    try{ j=JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0]||'{}'); }catch(_){ j={antwoord:raw}; }
    const antwoord=String(j.antwoord||raw||'').trim().slice(0,8000);
    if(!antwoord) throw new Error('lege reactie van de AI');
    const voorstellen=(Array.isArray(j.voorstellen)?j.voorstellen:[]).map(teamVoorstelOpschonen).filter(Boolean).slice(0,3);
    let rij={id:crypto.randomUUID(),vraag,antwoord,voorstellen,created_at:new Date().toISOString()};
    try{
      const rows=await sb('work_team_gesprek',{method:'POST',body:JSON.stringify({vraag,antwoord,voorstellen})});
      if(Array.isArray(rows) && rows[0]) rij=rows[0];
      st.textContent='';
    }catch(error){
      console.error('WerkHub Team gesprek opslaan',error);
      st.textContent='Reactie staat hieronder, maar bewaren mislukte: '+error.message;
    }
    teamGesprek.push(rij);
    veld.value='';
    teamGesprekTonen();
  }catch(error){
    console.error('WerkHub Team praat',error);
    st.textContent='Reageren mislukt: '+error.message+'. Je tekst staat er nog.';
  }finally{knop.disabled=false;}
}

document.getElementById('teamPraatGo').addEventListener('click',teamPraat);
document.getElementById('teamPraatTekst').addEventListener('keydown',e=>{
  if(e.key==='Enter' && (e.ctrlKey||e.metaKey)){e.preventDefault();teamPraat();}
});
document.getElementById('teamPraatSpraak').addEventListener('click',()=>{
  const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
  const veld=document.getElementById('teamPraatTekst');
  if(!SR){toast('Inspreken kan hier niet; gebruik de microfoon op je toetsenbord');veld.focus();return;}
  const rec=new SR(); rec.lang='nl-NL';
  rec.onresult=ev=>{const t=ev.results[0][0].transcript; veld.value=(veld.value.trim()?veld.value.trim()+' ':'')+t;};
  rec.onerror=()=>veld.focus();
  rec.start();
});
