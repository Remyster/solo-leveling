// ============ TEAM / PRET ============
const TEAM_TYPES = {
  koffie:'Koffie', lunch:'Lunch', borrel:'Borrel', uitje:'Uitje',
  feestdagen:'Kerst / feestdagen', verjaardag:'Verjaardag (met instemming)',
  attentie:'Kaartje / cadeautje / attentie', overig:'Ander teammoment'
};
const TEAM_STATUS = {
  moment:{idee:'Idee',afstemmen:'Afstemmen',gepland:'Gepland',afgerond:'Afgerond'},
  afspraak:{nog_te_bevestigen:'Nog te bevestigen',bevestigd:'Bevestigd',vervallen:'Vervallen'},
  notitie:{open:'Open',afgerond:'Afgerond'}
};
const TEAM_CHECKS = {
  voorkeur:'Toestemming / voorkeur discreet gecheckt',
  vrijwillig:'Inclusief en vrijblijvend; geen druk of verplichte bijdrage',
  praktisch:'Praktische zaken afgestemd',
  akkoord:'Eventuele voorafgaande goedkeuring volgens bevestigde afspraak geregeld',
  kosten:'Kostenafhandeling volgens bevestigde afspraak geregeld'
};
const TEAM_START = [
  ['budget','Budget en goedkeuring','[CONTROLEREN] Is er budget? Hoeveel, waarvoor en wie keurt uitgaven vooraf goed?'],
  ['kosten','Declaraties, cadeaus en inzamelingen','[CONTROLEREN] Welke regels gelden voor declaraties, cadeaus en vrijwillige inzamelingen?'],
  ['werktijd','Werktijd en vooraf akkoord','[CONTROLEREN] Wat kan tijdens werktijd en wat vraagt vooraf akkoord?'],
  ['privacy','Privacy en instemming','[CONTROLEREN] Welke privacyafspraken gelden voor verjaardagen, ziekte en persoonlijke gebeurtenissen? Geen medische details registreren.'],
  ['praktisch','Praktische afstemming','[CONTROLEREN] Stem locaties, reserveringen, catering, alcohol, wensen rond eten/toegankelijkheid en communicatiekanalen af. Geen persoonlijke allergie- of medische lijst opslaan.'],
  ['contact','Contactpersoon en vervanger','[CONTROLEREN] Wie is manager/contactpersoon voor toestemming en wie vervangt de Pret-coördinator?']
];
let teamItems = [], teamTasks = [], teamFilter = 'overzicht', teamLoadVersion = 0;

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
function validateTeamItem(item){
  if(!TEAM_STATUS[item.soort] || !Object.hasOwn(TEAM_STATUS[item.soort],item.status)) throw new Error('Ongeldige soort of status');
  teamText(item.onderwerp,'Onderwerp',120,true);
  teamText(item.inhoud,'Neutrale omschrijving / afspraak',2000);
  teamText(item.verantwoordelijke,'Verantwoordelijke',120);
  teamText(item.helpers,'Helpers',200);
  if(!teamDate(item.datum) || !teamDate(item.herzieningsdatum)) throw new Error('Vul een geldige datum in');
  if(item.soort==='moment' && !Object.hasOwn(TEAM_TYPES,item.activiteitstype)) throw new Error('Kies een activiteitstype');
  if(item.soort!=='moment' && item.activiteitstype!==null) throw new Error('Activiteitstype hoort alleen bij momenten');
  if(item.soort!=='afspraak' && item.herzieningsdatum!==null) throw new Error('Herzieningsdatum hoort alleen bij afspraken');
  if(!item.checklist || Object.keys(item.checklist).length!==Object.keys(TEAM_CHECKS).length ||
    Object.keys(TEAM_CHECKS).some(key=>typeof item.checklist[key]!=='boolean')) throw new Error('Ongeldige checklist');
}
function validateTeamTask(payload){
  teamText(payload.titel,'Wat',120,true);
  teamText(payload.notitie,'Neutrale notitie',2000);
  teamText(payload.wie,'Verantwoordelijke',120);
  teamText(payload.waar,'Locatie',200);
}
function teamOptions(values, selected){
  return Object.entries(values).map(([key,label])=>`<option value="${key}" ${selected===key?'selected':''}>${escapeHtml(label)}</option>`).join('');
}
function teamError(error){
  console.error('WerkHub Team',error);
  const message=error.message || 'Onbekende fout';
  return /work_team|team_id|schema cache/i.test(message)
    ? 'Team laden mislukt: '+message+'. Controleer of TEAM-MIGRATIE.sql is uitgevoerd; er wordt niets lokaal als vervanging opgeslagen.'
    : 'Team laden mislukt: '+message;
}
async function loadTeam(){
  const version=++teamLoadVersion;
  const host=document.getElementById('teamList');
  host.innerHTML='<p role="status">Team laden…</p>';
  try{
    const [items,tasks]=await Promise.all([
      sb('work_team?order=created_at.desc'),
      sb('work_tasks?team_id=not.is.null&order=deadline.asc.nullslast')
    ]);
    if(version!==teamLoadVersion) return;
    teamItems=items;teamTasks=tasks;
    renderTeam();
    teamGesprekLaden();
  }catch(error){
    if(version!==teamLoadVersion) return;
    host.innerHTML=`<p class="team-error" role="alert">${escapeHtml(teamError(error))}</p><button class="btn ghost" id="teamRetry">Opnieuw laden</button>`;
    document.getElementById('teamRetry').addEventListener('click',loadTeam);
  }
}
function teamCard(item){
  const pending=item.soort==='afspraak' && item.status==='nog_te_bevestigen';
  return `<div class="card">
    <div class="titel">${escapeHtml(item.onderwerp)}</div>
    <div class="meta"><span class="badge ${pending?'wacht_op':'backlog'}">${pending?'[CONTROLEREN] ':''}${escapeHtml(TEAM_STATUS[item.soort][item.status])}</span>
    ${item.activiteitstype?`<span>${escapeHtml(TEAM_TYPES[item.activiteitstype])}</span>`:''}
    ${item.datum?`<span>${escapeHtml(item.datum)}</span>`:''}
    ${item.verantwoordelijke?`<span>Verantwoordelijke: ${escapeHtml(item.verantwoordelijke)}</span>`:''}
    ${item.helpers?`<span>Helpers: ${escapeHtml(item.helpers)}</span>`:''}
    ${item.herzieningsdatum?`<span>Herzien: ${escapeHtml(item.herzieningsdatum)}</span>`:''}</div>
    <p class="team-text">${escapeHtml(item.inhoud)}</p>
    ${item.soort==='moment'?`<p class="hintje">Checklist: ${Object.keys(TEAM_CHECKS).filter(key=>item.checklist[key]).length}/5 afgestemd. Geen automatische goedkeuring.</p>`:''}
    <div class="team-actions"><button class="btn ghost" data-team-edit="${item.id}">Bekijken / bewerken</button>
    <button class="btn ghost" data-team-action="${item.id}">+ Open actie</button></div>
  </div>`;
}
function teamActionCard(task){
  const item=teamItems.find(row=>row.id===task.team_id);
  return `<div class="card"><div class="titel">${escapeHtml(task.titel)}</div>
    <div class="meta"><span class="badge ${task.status}">${escapeHtml(statusLabels[task.status])}</span>
    ${task.deadline?`<span>${escapeHtml(fmtTaakDatumTijd(task))}</span>`:''}
    ${task.wie?`<span>${escapeHtml(task.wie)}</span>`:''}</div>
    <p class="hintje">${escapeHtml(item?.onderwerp || 'Gekoppeld teamonderwerp')}</p>
    <button class="btn ghost" data-team-task="${task.id}">Bewerken / afronden</button></div>`;
}
function renderTeam(){
  const today=isoDatum(new Date());
  const host=document.getElementById('teamList');
  const missing=TEAM_START.filter(([key])=>!teamItems.some(item=>item.seed_key===key));
  let html=missing.length ? `<div class="team-warning"><b>[CONTROLEREN] Nog te bevestigen</b>
    <ul>${missing.map(([,title,text])=>`<li><b>${escapeHtml(title)}</b>: ${escapeHtml(text)}</li>`).join('')}</ul>
    <p>Bewaar deze ${missing.length} basisvragen om ze te bewerken. Ze worden nooit automatisch bevestigd.</p><button class="btn ghost" id="teamSetup">Basisvragen toevoegen</button><p id="teamSetupError" role="alert"></p></div>`:'';
  function group(title,rows,renderer,empty){
    return `<h3>${title}</h3>${rows.length?rows.map(renderer).join(''):`<p class="empty-state">${empty}</p>`}`;
  }
  if(teamFilter==='overzicht'){
    const moments=teamItems.filter(item=>item.soort==='moment' && item.status!=='afgerond');
    const next=moments.filter(item=>item.datum && item.datum>=today).sort((a,b)=>a.datum.localeCompare(b.datum)).slice(0,3);
    const overdue=moments.filter(item=>item.datum && item.datum<today);
    const review=teamItems.filter(item=>item.soort==='afspraak' && (item.status==='nog_te_bevestigen' ||
      (item.status==='bevestigd' && item.herzieningsdatum && item.herzieningsdatum<=today)));
    html+=group('Eerstvolgende momenten',next,teamCard,'Nog geen aankomend teammoment.');
    if(overdue.length) html+=group('Verstreken, nog niet afgerond',overdue,teamCard,'');
    html+=group('Open acties',teamTasks.filter(task=>task.status!=='klaar'),teamActionCard,'Geen open teamacties.');
    html+=group('[CONTROLEREN] Afspraken te controleren',review,teamCard,'Geen afspraken die nu gecontroleerd moeten worden.');
    html+='<p class="hintje">Momenten zonder datum vind je bij Momenten. Bespreek elk kwartaal vrijwilligheid, inclusie, belasting en afspraken. Noteer de kwartaalcheck als teamactie.</p>';
  }else if(teamFilter==='acties'){
    html+=group('Open acties',teamTasks.filter(task=>task.status!=='klaar'),teamActionCard,'Geen open teamacties.');
    html+=group('Afgeronde acties',teamTasks.filter(task=>task.status==='klaar'),teamActionCard,'Nog geen afgeronde teamacties.');
  }else{
    html+=group({moment:'Momenten & attenties',afspraak:'Afspraken & besluiten',notitie:'Ideeën & neutrale notities'}[teamFilter],
      teamItems.filter(item=>item.soort===teamFilter),teamCard,'Nog niets hier. Gebruik de knop hierboven om iets toe te voegen.');
  }
  host.innerHTML=html;
  const setup=document.getElementById('teamSetup');
  if(setup) setup.addEventListener('click',async()=>{
    setup.disabled=true;
    try{
      const userId=getAuthSession()?.user?.id;
      if(!userId) throw new Error('Log opnieuw in voordat je basisvragen toevoegt');
      const payload=missing.map(([key,onderwerp,inhoud])=>({
        user_id:userId,seed_key:key,soort:'afspraak',onderwerp,inhoud,status:'nog_te_bevestigen'
      }));
      await sb('work_team?on_conflict=user_id,seed_key',{method:'POST',body:JSON.stringify(payload),prefer:'resolution=ignore-duplicates,return=representation'});
      await loadTeam();
    }catch(error){
      document.getElementById('teamSetupError').textContent='Toevoegen mislukt: '+error.message;
      console.error('WerkHub Team basisvragen',error);setup.disabled=false;
    }
  });
  host.querySelectorAll('[data-team-edit]').forEach(button=>button.addEventListener('click',()=>openTeamSheet(button.dataset.teamEdit)));
  host.querySelectorAll('[data-team-action]').forEach(button=>button.addEventListener('click',async()=>{
    try{await openTaskSheet(null,'pwn','',null,button.dataset.teamAction);}
    catch(error){toast('Teamactie openen mislukt: '+error.message);console.error(error);}
  }));
  host.querySelectorAll('[data-team-task]').forEach(button=>button.addEventListener('click',async()=>{
    try{await openTaskSheet(button.dataset.teamTask,'pwn');}
    catch(error){toast('Teamactie openen mislukt: '+error.message);console.error(error);}
  }));
}
function openTeamSheet(id, soort='moment', vul={}){
  const original=id?teamItems.find(item=>item.id===id):null;
  if(id && !original){toast('Teamonderwerp niet gevonden; laad opnieuw');return;}
  const item=original || {
    soort,status:Object.keys(TEAM_STATUS[soort])[0],onderwerp:'',inhoud:'',
    activiteitstype:soort==='moment'?'koffie':null,datum:null,herzieningsdatum:null,
    verantwoordelijke:'',helpers:'',checklist:Object.fromEntries(Object.keys(TEAM_CHECKS).map(key=>[key,false])),
    ...vul
  };
  soort=item.soort;
  openSheet(`<button class="closex" onclick="closeSheet()" aria-label="Sluiten">✕</button>
    <h2>${id?'Bewerken':'Nieuw'}: ${ {moment:'moment / attentie',afspraak:'afspraak / besluit',notitie:'idee / notitie'}[soort]}</h2>
    <p class="team-warning">Alleen neutrale teaminformatie. Geen medische details, geboortedata of privégegevens. Persoonlijke momenten alleen met instemming. Deelname en bijdragen blijven vrijwillig.</p>
    <div class="field"><label for="teamOnderwerp">Onderwerp</label><input id="teamOnderwerp" type="text" maxlength="120" value="${escapeHtml(item.onderwerp)}"></div>
    ${soort==='moment'?`<div class="field"><label for="teamType">Type</label><select id="teamType">${teamOptions(TEAM_TYPES,item.activiteitstype)}</select></div>`:''}
    <div class="field"><label for="teamInhoud">${soort==='afspraak'?'Afspraak / besluit en wie dit bevestigt':'Korte neutrale omschrijving / notitie'}</label><textarea id="teamInhoud" maxlength="2000">${escapeHtml(item.inhoud)}</textarea></div>
    <div class="field"><label for="teamDatum">Datum (optioneel, geen geboortedatum)</label><input id="teamDatum" type="date" value="${item.datum||''}"></div>
    <div class="field"><label for="teamOwner">Organisator / verantwoordelijke (rol of korte naam)</label><input id="teamOwner" type="text" maxlength="120" value="${escapeHtml(item.verantwoordelijke)}"></div>
    <div class="field"><label for="teamHelpers">Helpers / vervanger (optioneel)</label><input id="teamHelpers" type="text" maxlength="200" value="${escapeHtml(item.helpers)}"></div>
    <div class="field"><label for="teamStatus">Status</label><select id="teamStatus">${teamOptions(TEAM_STATUS[soort],item.status)}</select></div>
    ${soort==='afspraak'?`<p class="hintje">Nog te bevestigen = [CONTROLEREN]. Kies Bevestigd pas nadat Remy/team/manager de inhoud heeft bevestigd. Een verlopen herzieningsdatum betekent opnieuw controleren.</p>
      <div class="field"><label for="teamReview">Herzieningsdatum (optioneel)</label><input id="teamReview" type="date" value="${item.herzieningsdatum||''}"></div>`:''}
    ${soort==='moment'?`<div class="checklist">${Object.entries(TEAM_CHECKS).map(([key,label])=>`<label><input type="checkbox" data-team-check="${key}" ${item.checklist[key]?'checked':''}><span>${escapeHtml(label)}</span></label>`).join('')}</div>
      <p class="hintje">Vink alleen af wat echt afgestemd is. Ontbrekende PWN-regels blijven [CONTROLEREN]; een vinkje maakt geen nieuwe regel.</p>`:''}
    <label class="team-warning" style="display:block;margin-top:12px"><input type="checkbox" id="teamPrivacy"> Ik heb gecontroleerd: geen gevoelige details of onnodige persoonsgegevens; persoonlijke momenten zijn afgestemd.</label>
    <p id="teamFormError" class="team-error" role="alert"></p>
    <div class="sheet-actions"><button class="btn primary" id="teamSave">Opslaan</button></div>
    ${id?'<button class="btn ghost" id="teamAddAction" style="width:100%;margin-top:12px">+ Actie bij dit onderwerp</button>':''}`);
  const action=document.getElementById('teamAddAction');
  if(action) action.addEventListener('click',()=>{
    if(!confirm('Niet-opgeslagen wijzigingen in dit onderwerp gaan verloren. Naar een nieuwe actie?')) return;
    openTaskSheet(null,'pwn','',null,id).catch(error=>{toast('Actie openen mislukt: '+error.message);console.error(error);});
  });
  const save=document.getElementById('teamSave');
  const errorBox=document.getElementById('teamFormError');
  const privacy=document.getElementById('teamPrivacy');
  document.getElementById('sheetHost').querySelectorAll('input:not(#teamPrivacy),textarea,select').forEach(input=>{
    input.addEventListener('input',()=>{privacy.checked=false;});
  });
  save.addEventListener('click',async()=>{
    if(save.disabled) return;
    errorBox.textContent='';
    try{
      if(!document.getElementById('teamPrivacy').checked) throw new Error('Controleer en bevestig eerst de privacy en instemming');
      const payload={
        soort,onderwerp:document.getElementById('teamOnderwerp').value.trim(),
        inhoud:document.getElementById('teamInhoud').value.trim(),
        activiteitstype:soort==='moment'?document.getElementById('teamType').value:null,
        datum:document.getElementById('teamDatum').value||null,
        herzieningsdatum:soort==='afspraak'?(document.getElementById('teamReview').value||null):null,
        verantwoordelijke:document.getElementById('teamOwner').value.trim(),
        helpers:document.getElementById('teamHelpers').value.trim(),
        status:document.getElementById('teamStatus').value,
        checklist:soort==='moment'?Object.fromEntries([...document.querySelectorAll('[data-team-check]')].map(input=>[input.dataset.teamCheck,input.checked])):Object.fromEntries(Object.keys(TEAM_CHECKS).map(key=>[key,false]))
      };
      validateTeamItem(payload);
      if(payload.status==='bevestigd' && (!original || original.status!=='bevestigd' || original.inhoud!==payload.inhoud || original.onderwerp!==payload.onderwerp)){
        if(!confirm('Is deze exacte afspraak daadwerkelijk bevestigd door Remy/team/manager? WerkHub bepaalt geen PWN-regels.')) return;
      }
      save.disabled=true;
      const rows=await sb(id?`work_team?id=eq.${id}`:'work_team',{method:id?'PATCH':'POST',body:JSON.stringify(payload)});
      if(!Array.isArray(rows) || rows.length!==1) throw new Error('Geen wijziging opgeslagen; controleer toegang en laad opnieuw');
      if(save.isConnected) closeSheet();
      toast('Teamonderwerp opgeslagen');await loadTeam();
    }catch(error){
      errorBox.textContent='Opslaan mislukt: '+error.message;
      console.error('WerkHub Team opslaan',error);
    }finally{save.disabled=false;}
  });
}
document.getElementById('teamNieuwMoment').addEventListener('click',()=>openTeamSheet(null,'moment'));
document.getElementById('teamNieuweAfspraak').addEventListener('click',()=>openTeamSheet(null,'afspraak'));
document.getElementById('teamNieuweNotitie').addEventListener('click',()=>openTeamSheet(null,'notitie'));
document.getElementById('teamFilters').addEventListener('click',event=>{
  const button=event.target.closest('[data-team-filter]');
  if(!button) return;
  teamFilter=button.dataset.teamFilter;
  document.querySelectorAll('[data-team-filter]').forEach(input=>input.classList.toggle('sel',input===button));
  loadTeam();
});


// ============ TEAM: OPEN VELD MET REACTIE (v46) ============
// Remy typt wat hij gedaan heeft of wil doen. Haiku reageert kort met opties en stelt
// hooguit 3 dingen voor om vast te leggen. Niets gaat er vanzelf in: een voorstel opent
// het gewone formulier (met de privacycheck), pas Opslaan zet het in Team.
let teamGesprek = [];

function teamPraatContext(){
  const vandaag=isoDatum(new Date());
  const open=teamItems.filter(i=>i.status!=='afgerond' && i.status!=='vervallen').slice(0,25)
    .map(i=>`- [${i.id}] ${i.soort}: ${i.onderwerp}${i.datum?` (${i.datum})`:''} · ${TEAM_STATUS[i.soort]?.[i.status]||i.status}`);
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
- Privacy: geen medische details, diagnoses of geboortedata vastleggen of vragen. Persoonlijke momenten (verjaardag, ziekte) alleen met instemming van die collega; zeg dat er hooguit bij als het speelt.
- Budget, werktijd en goedkeuring bepaal jij niet: als het ertoe doet, zeg "even checken bij je leidinggevende".

Stel daarnaast hooguit 3 dingen voor om vast te leggen, alleen als het echt iets toevoegt:
- "moment": een teammoment of attentie (activiteitstype: koffie, lunch, borrel, uitje, feestdagen, verjaardag, attentie, overig), met datum als die bekend is.
- "afspraak": een afspraak of besluit dat bevestigd moet worden.
- "notitie": een idee of neutrale notitie.
- "actie": een concrete taak, ALLEEN gekoppeld aan een bestaand onderwerp uit OPEN IN TEAM (koppel_id = het id tussen [ ]). Is er geen passend onderwerp, stel dan een moment of notitie voor.
Bestaat iets al in OPEN IN TEAM, stel het dan niet opnieuw voor.

Antwoord UITSLUITEND met geldige JSON:
{"antwoord":"je reactie aan Remy","voorstellen":[{"soort":"moment|afspraak|notitie|actie","onderwerp":"max 8 woorden","inhoud":"korte neutrale omschrijving","datum":"YYYY-MM-DD of leeg","activiteitstype":"alleen bij moment","koppel_id":"alleen bij actie"}]}`;

function teamVoorstelOpschonen(v){
  const soort=['moment','afspraak','notitie','actie'].includes(v?.soort)?v.soort:null;
  if(!soort) return null;
  const datum=/^\d{4}-\d{2}-\d{2}$/.test(v.datum||'') && teamDate(v.datum) ? v.datum : null;
  const uit={soort,onderwerp:String(v.onderwerp||'').trim().slice(0,120),inhoud:String(v.inhoud||'').trim().slice(0,2000),datum};
  if(!uit.onderwerp) return null;
  if(soort==='moment') uit.activiteitstype=Object.hasOwn(TEAM_TYPES,v.activiteitstype)?v.activiteitstype:'overig';
  if(soort==='actie'){
    if(!teamItems.some(i=>i.id===v.koppel_id)) return {...uit,soort:'notitie'};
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
  // Nieuwste bovenaan, zodat de reactie meteen onder het invoerveld staat.
  host.innerHTML=[...teamGesprek].reverse().slice(0,8).map(r=>`
    <div class="team-bericht ik"><span class="wanneer">Jij · ${escapeHtml(wanneer(r.created_at))}</span>${escapeHtml(r.vraag)}</div>
    <div class="team-bericht ai"><span class="tekst">${escapeHtml(r.antwoord||'(geen reactie)')}</span>${(r.voorstellen||[]).map((v,i)=>`<div class="team-voorstel"><span>${({moment:'📅',afspraak:'🤝',notitie:'💡',actie:'✅'})[v.soort]||'•'} <b>${escapeHtml(v.onderwerp)}</b>${v.datum?` · ${escapeHtml(v.datum)}`:''}</span><button class="btn ghost" data-team-voorstel="${r.id}:${i}">➕ Zet erin</button></div>`).join('')}</div>`).join('');
  host.querySelectorAll('[data-team-voorstel]').forEach(b=>b.addEventListener('click',()=>{
    const [rid,idx]=b.dataset.teamVoorstel.split(':');
    const v=teamGesprek.find(r=>r.id===rid)?.voorstellen?.[Number(idx)];
    if(v) teamVoorstelOpenen(v);
  }));
}

async function teamVoorstelOpenen(v){
  try{
    if(v.soort==='actie' && teamItems.some(i=>i.id===v.koppel_id)){
      await openTaskSheet(null,'pwn',v.onderwerp,null,v.koppel_id);
      const dl=document.getElementById('fDeadline');
      if(dl && v.datum) dl.value=v.datum;
      return;
    }
    const soort=v.soort==='actie'?'notitie':v.soort;
    openTeamSheet(null,soort,{onderwerp:v.onderwerp,inhoud:v.inhoud,datum:v.datum||null,
      ...(soort==='moment'?{activiteitstype:v.activiteitstype||'overig'}:{})});
  }catch(error){toast('Openen mislukt: '+error.message);console.error(error);}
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
