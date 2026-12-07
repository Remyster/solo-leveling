// Datum en tijd kiezen zonder typen (v41): tikken op een datum- of tijdveld opent altijd het
// kalender-/klokvenster (showPicker), plus snelknoppen onder Deadline en Begintijd.
function snelDatumKnoppen(id){
  const opties = [['Vandaag',0],['Morgen',1],['Overmorgen',2],['Volgende week',7]];
  return `<div class="snelkies" data-voor="${id}">${opties.map(([l,d])=>`<button type="button" data-dagen="${d}">${l}</button>`).join('')}<button type="button" data-leeg="1">✕</button></div>`;
}
function snelTijdKnoppen(id){
  return `<div class="snelkies" data-voor="${id}">${['07:00','09:00','11:00','13:00','15:00'].map(t=>`<button type="button" data-tijd="${t}">${t}</button>`).join('')}<button type="button" data-leeg="1">✕</button></div>`;
}
document.addEventListener('click', e=>{
  const veld = e.target.closest?.('input[type=date], input[type=time], input[type=datetime-local]');
  if(veld && typeof veld.showPicker === 'function'){ try{ veld.showPicker(); }catch(err){ /* sommige browsers alleen bij echte tik */ } }
  const knop = e.target.closest?.('.snelkies button');
  if(!knop) return;
  const doel = document.getElementById(knop.parentElement.dataset.voor);
  if(!doel) return;
  if(knop.dataset.leeg) doel.value = '';
  else if(knop.dataset.tijd) doel.value = knop.dataset.tijd;
  else { const d = new Date(); d.setDate(d.getDate() + Number(knop.dataset.dagen)); doel.value = isoDatum(d); }
  doel.dispatchEvent(new Event('input', {bubbles:true}));
  doel.dispatchEvent(new Event('change', {bubbles:true}));
  knop.parentElement.querySelectorAll('button').forEach(b=>b.classList.toggle('sel', b===knop && !knop.dataset.leeg));
});
// ============ PROJECTEN TAB (alleen PWN) ============
const statusLabels = {backlog:'Nog beginnen', bezig:'Mee bezig', wacht_op:'Wacht op iemand of iets', klaar:'Klaar'};
const statusUitleg = {
  backlog:'Nog niets aan gedaan.',
  bezig:'Je bent begonnen, ook voorbereiden of bestellen telt.',
  wacht_op:'Je kunt niet verder: wacht op levering, reactie of iemand anders.',
  klaar:'Afgerond.'
};
const herhalingLabels = {eenmalig:'Eenmalig', dagelijks:'Elke dag', wekelijks:'Elke week', tweewekelijks:'Elke 2 weken', maandelijks:'Elke maand'};

function isVasteTaak(t){ return !!t.herhaling && t.herhaling !== 'eenmalig'; }

function volgendeDeadline(deadline, herhaling){
  if(!deadline) return null;
  const d = new Date(`${deadline}T12:00:00`);
  if(herhaling==='dagelijks') d.setDate(d.getDate()+1);
  else if(herhaling==='wekelijks') d.setDate(d.getDate()+7);
  else if(herhaling==='tweewekelijks') d.setDate(d.getDate()+14);
  else if(herhaling==='maandelijks') d.setMonth(d.getMonth()+1);
  else return deadline;
  return isoDatum(d);
}

function takenSectieOpen(key, standaard=false){
  try{
    const waarde = JSON.parse(localStorage.getItem('werkhubTaakSecties')||'{}')[key];
    return waarde === undefined ? standaard : waarde === true;
  }catch(e){ return standaard; }
}

// Eisenhower-matrix: urgent+belangrijk = Doen, belangrijk = Gepland (zonder datum: Plannen),
// geen van beide = Rest. Taken: urgent of belangrijk (zonder keuze: deadline binnen 2 dagen = urgent).
// Delegeren bestaat niet meer (v37): Remy doet zulke taken meteen. Oude subtaken met prioriteit
// 'delegeren' staan daarom bij 🔥 Doen (zie oudeDelegeerTaak). Subtaken: leeg (= Rest). Vaste taken (herhaling) krijgen een eigen bak.
const prioLabels = {urgent:'🔥 Doen', belangrijk:'📌 Gepland', delegeren:'🔥 Doen', rest:'🧩 Rest'};
const oudeDelegeerTaak = t => t.taaktype==='subtaak' && t.prioriteit==='delegeren' && !subtaakGepland(t);
const vandaagOfEerder = t => !!t.deadline && t.deadline <= isoDatum(new Date());

// Een subtaak met belangrijk_vanaf schuift op die dag vanzelf door naar Belangrijk.
// Bewust een eigen kolom en niet deadline: de herinneringen kijken naar
// deadline, en een subtaak hoort geen bericht te sturen.
function subtaakNuBelangrijk(t){
  return t.taaktype==='subtaak' && !!t.belangrijk_vanaf && t.belangrijk_vanaf <= isoDatum(new Date());
}
// Zodra een subtaak een "Wordt belangrijk op"-datum heeft, is hij gepland: hij gaat meteen uit
// Subtaken/Doen en staat onder 📌 Gepland op die datum (v43, Remy: "moet ook echt uit subtaken").
function subtaakGepland(t){
  return t.taaktype==='subtaak' && !!t.belangrijk_vanaf;
}
function fmtKorteDatum(iso){
  return new Date(`${iso}T12:00:00`).toLocaleDateString('nl-NL',{day:'numeric',month:'short'});
}
function prioVan(t){
  // v52: alleen wat je zelf bij Doen zet staat bij Doen. Een geplande taak schuift niet meer
  // vanzelf naar Doen als zijn datum dichtbij komt (Remy: "bij Doen moet niet alles van Gepland komen").
  return t.prioriteit === 'urgent' ? 'urgent' : 'belangrijk';
}
let takenOpId = {};

// ---- Vaste taken: ritme houden of verschuiven ----
// ritme_datum = de oorspronkelijke ritmedag als je een keer "alleen deze keer" uitstelde.
// Voorbeeld: LWS meten wo 11 nov, één dag uitgesteld -> deadline do 12, ritme_datum wo 11.
// Na afvinken gaat hij dan weer naar wo 18, niet naar do 19.
const plusDagen = n => { const d = new Date(); d.setDate(d.getDate()+n); return isoDatum(d); };
const ritmeDag = t => t.ritme_datum || t.deadline || isoDatum(new Date());
function volgendeInRitme(t){
  const vandaag = isoDatum(new Date());
  let d = volgendeDeadline(ritmeDag(t), t.herhaling);
  for(let i=0; i<400 && d <= vandaag; i++) d = volgendeDeadline(d, t.herhaling);
  return d;
}
const volgendeVanafVandaag = t => volgendeDeadline(isoDatum(new Date()), t.herhaling);
const weekdag = iso => new Date(`${iso}T12:00:00`).toLocaleDateString('nl-NL',{weekday:'long'});
const datumLang = iso => new Date(`${iso}T12:00:00`).toLocaleDateString('nl-NL',{weekday:'short', day:'numeric', month:'short'});

// Kleine keuze in een sheet: geeft de gekozen waarde terug, of null bij annuleren.
function kiesVast(titel, uitleg, opties){
  return new Promise(resolve=>{
    openSheet(`
      <button class="closex" onclick="closeSheet()">✕</button>
      <h2>${escapeHtml(titel)}</h2>
      <p class="hintje">${escapeHtml(uitleg)}</p>
      <div class="vast-keuze">${opties.map((o,i)=>`<button class="btn ${i===0?'primary':'ghost'}" data-k="${i}"><b>${escapeHtml(o.label)}</b><small>${escapeHtml(o.sub)}</small></button>`).join('')}</div>`);
    const host = document.getElementById('sheetHost');
    let klaar = false;
    host.querySelectorAll('.vast-keuze button').forEach(b=>b.addEventListener('click', ()=>{ klaar = true; const o = opties[Number(b.dataset.k)]; closeSheet(); resolve(o.waarde); }));
    // Sluiten met ✕ of buiten de sheet = niets doen.
    const kijk = new MutationObserver(()=>{ if(!host.querySelector('.vast-keuze')){ kijk.disconnect(); if(!klaar) resolve(null); } });
    kijk.observe(host, {childList:true, subtree:true});
  });
}

async function patchTaak(id, body){
  await sb(`work_tasks?id=eq.${id}`, {method:'PATCH', body: JSON.stringify({...body, updated_at:new Date().toISOString()})});
}
function terugdraaien(t){
  return async ()=>{
    await patchTaak(t.id, {status:t.status, deadline:t.deadline||null, ritme_datum:t.ritme_datum||null});
    loadProjecten(); if(typeof loadDumpSubtaken==='function') loadDumpSubtaken();
  };
}

// Vaste taak afvinken. Op de geplande dag: gewoon door in het ritme. Op een andere dag: vragen.
async function vasteTaakGedaan(t){
  const inRitme = volgendeInRitme(t), vanafVandaag = volgendeVanafVandaag(t);
  let volgende = inRitme;
  if(isoDatum(new Date()) !== ritmeDag(t) && inRitme !== vanafVandaag){
    volgende = await kiesVast('Gedaan! Wanneer de volgende keer?', `${t.titel} stond voor ${datumLang(ritmeDag(t))}.`, [
      {label:`🔁 In het ritme: ${datumLang(inRitme)}`, sub:'Het vaste ritme blijft zoals het was.', waarde:inRitme},
      {label:`📅 Vanaf vandaag: ${datumLang(vanafVandaag)}`, sub:'Het ritme schuift mee met vandaag.', waarde:vanafVandaag}
    ]);
    if(!volgende) return false;
  }
  await patchTaak(t.id, {deadline:volgende, ritme_datum:null, status:'backlog'});
  toastActie(`✓ Gedaan, volgende keer ${datumLang(volgende)}`, 'Ongedaan', terugdraaien(t));
  return true;
}

// Vaste taak die vandaag (of te laat) op de lijst staat: +1 dag, +2 dagen of overslaan.
async function verzetVast(id, wat, knop){
  const t = takenOpId[id];
  if(!t) return;
  try{
    if(wat === 'overslaan'){
      const nieuw = volgendeInRitme(t);
      await patchTaak(id, {deadline:nieuw, ritme_datum:null});
      toastActie(`⏭ Overgeslagen, volgende keer ${datumLang(nieuw)}`, 'Ongedaan', terugdraaien(t));
    } else {
      const nieuw = plusDagen(Number(wat));
      let eenmalig = true;
      if(t.herhaling !== 'dagelijks'){
        const daarna = volgendeInRitme({...t, deadline:nieuw, ritme_datum:ritmeDag(t)});
        const keuze = await kiesVast(`${t.titel} naar ${datumLang(nieuw)}`, 'Is dit alleen deze keer, of voortaan?', [
          {label:'Alleen deze keer', sub:`Volgende keer weer in het ritme: ${datumLang(daarna)}.`, waarde:'eenmalig'},
          {label:'Vanaf nu', sub:`Het ritme schuift mee: voortaan op ${weekdag(nieuw)}.`, waarde:'vast'}
        ]);
        if(!keuze) return;
        eenmalig = keuze === 'eenmalig';
      }
      await patchTaak(id, {deadline:nieuw, ritme_datum: eenmalig ? ritmeDag(t) : null});
      toastActie(`⏩ ${eenmalig ? 'Deze keer' : 'Voortaan'} ${datumLang(nieuw)}`, 'Ongedaan', terugdraaien(t));
    }
    loadProjecten();
  }catch(error){
    toast('Verzetten mislukt: ' + (error.message||error));
  }
}

// Vinkje = klaar en weg. Vaste taken schuiven door naar de volgende keer.
async function vinkAf(id, knop){
  const t = takenOpId[id];
  if(!t) return;
  const kaart = knop.closest('.bak-taak, .card');
  try{
    if(isVasteTaak(t)){
      if(await vasteTaakGedaan(t)) { kaart.classList.add('weg'); setTimeout(loadProjecten, 260); }
      return;
    }
    kaart.classList.add('weg');
    await patchTaak(id, {status:'klaar'});
    toastActie(`✓ Klaar: ${t.titel}`, 'Ongedaan', terugdraaien(t));
    setTimeout(()=>{ loadProjecten(); if(typeof loadDumpSubtaken==='function') loadDumpSubtaken(); }, 260);
  }catch(error){
    kaart.classList.remove('weg');
    toast('Afvinken mislukt: '+error.message);
  }
}
function onthoudTakenSectie(key, open){
  try{
    const state = JSON.parse(localStorage.getItem('werkhubTaakSecties')||'{}');
    state[key] = open;
    localStorage.setItem('werkhubTaakSecties', JSON.stringify(state));
  }catch(e){}
}

// Sorteert op deadline (datum) en daarbinnen op begintijd. Taken zonder deadline/tijd
// komen achteraan — werkt ook als begin_tijd/eind_tijd nog niet in de database bestaan
// (sb() geeft dan gewoon 'undefined' terug, die behandelen we als "geen tijd").
function sortTakenOpDeadlineEnTijd(taken){
  return [...taken].sort((a,b)=>{
    const ad = a.deadline || '9999-99-99', bd = b.deadline || '9999-99-99';
    if(ad !== bd) return ad < bd ? -1 : 1;
    const at = a.begin_tijd || '99:99', bt = b.begin_tijd || '99:99';
    if(at !== bt) return at < bt ? -1 : 1;
    return 0;
  });
}

async function loadProjecten(){
  const host = document.getElementById('projLists');
  host.innerHTML = '<div class="empty-state">Laden…</div>';
  const tasksRaw = await sb(`work_tasks?project=eq.pwn&order=deadline.asc.nullslast`);
  const day = new URL(location.href).searchParams.get('datum');
  const filteredDay = /^\d{4}-\d{2}-\d{2}$/.test(day || '') ? day : null;
  const tasks = sortTakenOpDeadlineEnTijd(filteredDay ? tasksRaw.filter(t=>t.deadline===filteredDay) : tasksRaw);
  host.innerHTML = `<div class="pwn-actions"><button class="btn primary" onclick="openTaskSheet(null,'pwn')">+ Nieuwe taak</button><button class="btn ghost" onclick="openTaskSheet(null,'pwn','',null,null,'subtaak')">+ Subtaak</button><button class="btn ghost" onclick="openTaskSheet(null,'pwn','',null,null,'taak',true)">📧 Taak uit mail</button></div>`;
  if(filteredDay){
    host.innerHTML += `<div class="card">Taken op ${escapeHtml(filteredDay)} <button class="btn ghost" id="clearTaskDay">Alle taken tonen</button></div>`;
    document.getElementById('clearTaskDay').addEventListener('click', ()=>{
      const url = new URL(location.href); url.searchParams.delete('datum');
      history.replaceState(null,'',url); loadProjecten();
    });
  }
  if(!tasks.some(t=>t.status!=='klaar')){ host.innerHTML += '<div class="empty-state">Alles klaar. Lekker bezig!</div>'; return; }
  takenOpId = Object.fromEntries(tasks.map(t=>[t.id, t]));
  const open = tasks.filter(t=>t.status!=='klaar');
  const gewoneTaken = open.filter(t=>t.taaktype!=='subtaak' && t.status!=='wacht_op');
  const secties = [
    // Een vaste taak staat in Vaste taken, en op de dag zelf (of te laat) ook bovenaan bij Doen.
    {key:'urgent', titel:'🔥 Doen', uitleg:'Urgent én belangrijk: nu, anders gaat het mis.', items:[...gewoneTaken.filter(t=>!isVasteTaak(t) && prioVan(t)==='urgent'), ...gewoneTaken.filter(t=>isVasteTaak(t) && vandaagOfEerder(t)), ...open.filter(t=>oudeDelegeerTaak(t) && t.status!=='wacht_op')], standaard:true},
    {key:'belangrijk', titel:'📌 Gepland', uitleg:'Belangrijk, niet urgent: staat in je agenda. Zonder datum staat hij onder Plannen.', items:[...gewoneTaken.filter(t=>!isVasteTaak(t) && prioVan(t)==='belangrijk'), ...open.filter(t=>subtaakGepland(t) && t.status!=='wacht_op')], standaard:true},
    {key:'vast', titel:'🔁 Vaste taken', uitleg:'Komen elke dag/week/maand vanzelf terug. Vinkje = deze keer gedaan.', items:gewoneTaken.filter(t=>isVasteTaak(t) && !vandaagOfEerder(t)), standaard:false},
    {key:'subtaken', titel:'🧩 Rest', uitleg:'Niet urgent, niet belangrijk: tussendoor, als je tijd over hebt.', items:open.filter(t=>t.taaktype==='subtaak' && t.prioriteit!=='delegeren' && !subtaakGepland(t) && t.status!=='wacht_op'), standaard:true},
    {key:'wacht_op', titel:'⏳ Wacht op iemand', uitleg:statusUitleg.wacht_op, items:open.filter(t=>t.status==='wacht_op'), standaard:false}
  ];
  host.insertAdjacentHTML('beforeend', `<div class="bakken">${secties.map(bakHtml).join('')}</div>`);
  host.querySelectorAll('[data-bak-meer]').forEach(b=>b.addEventListener('click', ()=>{
    onthoudTakenSectie('bak_'+b.dataset.bakMeer, !takenSectieOpen('bak_'+b.dataset.bakMeer));
    loadProjecten();
  }));
}

// Een bak = een vierkante tegel met korte regels. Lange bakken tonen er 5, de rest achter "+N meer".
const BAK_MAX = 5;
function bakHtml(s){
  let rijen = s.items;
  let plannenVanaf = -1;
  if(s.key === 'belangrijk'){
    const metDatum = s.items.filter(t=>t.deadline || t.belangrijk_vanaf).sort((a,b)=>String(a.deadline||a.belangrijk_vanaf).localeCompare(String(b.deadline||b.belangrijk_vanaf)));
    const zonder = s.items.filter(t=>!t.deadline && !t.belangrijk_vanaf);
    rijen = [...metDatum, ...zonder];
    plannenVanaf = zonder.length ? metDatum.length : -1;
  }
  const alles = takenSectieOpen('bak_'+s.key);
  const zichtbaar = alles ? rijen : rijen.slice(0, BAK_MAX);
  const html = zichtbaar.map((t,i)=>(i===plannenVanaf ? '<div class="bak-sub">🗓️ nog geen datum</div>' : '') + bakTaak(t)).join('');
  return `<section class="bak prio-${s.key}${rijen.length ? '' : ' leeg'}" data-sectie="${s.key}" title="${escapeHtml(s.uitleg)}">
    <h3><span>${escapeHtml(s.titel)}</span><span class="telling">${rijen.length}</span></h3>
    <div class="bak-lijst">${html || '<div class="bak-niets">leeg</div>'}</div>
    ${rijen.length > BAK_MAX ? `<button type="button" class="bak-meer" data-bak-meer="${s.key}">${alles ? 'minder' : `+${rijen.length - BAK_MAX} meer`}</button>` : ''}
  </section>`;
}
function datumKortRelatief(iso){
  const vandaag = isoDatum(new Date()), morgen = plusDagen(1);
  if(iso === vandaag) return 'vandaag';
  if(iso === morgen) return 'morgen';
  if(iso < vandaag) return 'te laat: ' + fmtKorteDatum(iso);
  return new Date(`${iso}T12:00:00`).toLocaleDateString('nl-NL',{weekday:'short', day:'numeric', month:'short'});
}
function bakTaak(t){
  const meta = [];
  if(t.deadline) meta.push(`📅 ${datumKortRelatief(t.deadline)}${t.begin_tijd ? ' '+t.begin_tijd.slice(0,5) : ''}`);
  else if(t.taaktype==='subtaak' && t.belangrijk_vanaf) meta.push(`⏰ ${datumKortRelatief(t.belangrijk_vanaf)}`);
  if(isVasteTaak(t)) meta.push(`🔁 ${herhalingLabels[t.herhaling] || ''}`);
  if(t.status==='wacht_op' && t.wie) meta.push(`⏳ ${t.wie}`);
  if(Array.isArray(t.mails) && t.mails.length) meta.push('📧');
  const laat = t.deadline && t.deadline < isoDatum(new Date());
  return `<div class="bak-taak${laat ? ' laat' : ''}" onclick="openTaskSheet('${t.id}','${t.project}')">
    <button class="vinkje" type="button" aria-label="Klaar" title="Klaar" onclick="event.stopPropagation(); vinkAf('${t.id}', this)"></button>
    <div class="bt-tekst"><span class="bt-titel">${escapeHtml(t.titel)}</span>${meta.length ? `<span class="bt-meta">${escapeHtml(meta.join(' · '))}</span>` : ''}</div>
    ${isVasteTaak(t) && vandaagOfEerder(t) ? `<button type="button" class="bt-verzet" aria-label="Verzetten of overslaan" title="Verzetten / overslaan" onclick="event.stopPropagation(); verzetKies('${t.id}', this)">⏩</button>` : ''}
  </div>`;
}
async function verzetKies(id, knop){
  const t = takenOpId[id];
  if(!t) return;
  const wat = await kiesVast(t.titel, 'Vandaag lukt niet?', [
    {label:'+1 dag', sub:`Naar ${datumLang(plusDagen(1))}.`, waarde:'1'},
    {label:'+2 dagen', sub:`Naar ${datumLang(plusDagen(2))}.`, waarde:'2'},
    {label:'⏭ Overslaan', sub:`Deze keer niet, volgende keer ${datumLang(volgendeInRitme(t))}.`, waarde:'overslaan'}
  ]);
  if(wat) verzetVast(id, wat, knop);
}

// ---- Inplannen: laat zien wat er die dag al staat (v50) ----
// Taken (ook vaste taken die die dag terugkomen), teammomenten en de agenda.
let planBron = {taken:null, team:null, agenda:null, tijd:0, agendaFout:false};
async function planBronLaden(){
  if(planBron.taken && Date.now() - planBron.tijd < 60*1000) return planBron;
  const [taken, team] = await Promise.all([
    sb('work_tasks?status=neq.klaar&select=id,titel,deadline,begin_tijd,eind_tijd,herhaling,belangrijk_vanaf,taaktype,team_id').catch(()=>[]),
    sb('work_team?datum=not.is.null&select=id,onderwerp,datum,status,soort').catch(()=>[])
  ]);
  planBron.taken = taken || []; planBron.team = team || []; planBron.tijd = Date.now();
  if(!planBron.agenda){
    try{
      const res = await fetch(`${SB_URL}/functions/v1/werkhub-agenda?days=60`, {cache:'no-store', headers:{'apikey':SB_KEY,'Authorization':`Bearer ${getAccessToken()}`}});
      const data = await res.json().catch(()=>({}));
      if(res.ok && Array.isArray(data.items)){ planBron.agenda = data.items; planBron.agendaFout = false; }
      else planBron.agendaFout = res.status !== 503;
    }catch(e){ planBron.agendaFout = true; }
  }
  return planBron;
}
function valtOpDag(t, datum){
  if(t.taaktype==='subtaak') return t.belangrijk_vanaf === datum;
  if(!t.deadline) return false;
  if(t.deadline === datum) return true;
  if(!isVasteTaak(t) || t.deadline > datum) return false;
  let d = t.deadline;
  for(let i=0; i<800 && d < datum; i++) d = volgendeDeadline(d, t.herhaling);
  return d === datum;
}
function planOpDag(bron, datum, eigenId){
  const lokaal = d => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`; };
  const uit = [];
  for(const t of bron.taken){
    if(t.id === eigenId || !valtOpDag(t, datum)) continue;
    uit.push({tijd:t.begin_tijd ? t.begin_tijd.slice(0,5) : '', eind:t.eind_tijd ? t.eind_tijd.slice(0,5) : '', tekst:t.titel, icoon:t.team_id ? '🤝' : isVasteTaak(t) ? '🔁' : '✅'});
  }
  for(const i of bron.team){
    if(i.datum === datum && !['afgerond','bevestigd','vervallen'].includes(i.status)) uit.push({tijd:'', eind:'', tekst:i.onderwerp, icoon:'🤝'});
  }
  for(const a of (bron.agenda || [])){
    const dag = a.allDay ? String(a.start).slice(0,10) : lokaal(a.start);
    if(dag !== datum) continue;
    const hhmm = d => new Date(d).toLocaleTimeString('nl-NL',{hour:'2-digit', minute:'2-digit'});
    uit.push({tijd:a.allDay ? '' : hhmm(a.start), eind:a.allDay ? '' : hhmm(a.end), tekst:a.title || 'afspraak', icoon:'📅'});
  }
  return uit.sort((a,b)=>(a.tijd||'99').localeCompare(b.tijd||'99'));
}
const minuten = hhmm => { const [h,m] = hhmm.split(':').map(Number); return h*60 + m; };
async function planCheck(veldId, eigenId){
  const doel = document.getElementById('planCheck');
  const veld = document.getElementById(veldId);
  if(!doel || !veld) return;
  const datum = veld.value;
  if(!datum){ doel.innerHTML = ''; return; }
  if(!doel.innerHTML) doel.innerHTML = '<span class="pc-laden">even kijken wat er al staat…</span>';
  const bron = await planBronLaden();
  if(veld.value !== datum || !doel.isConnected) return;
  const lijst = planOpDag(bron, datum, eigenId);
  const dagNaam = datumLang(datum);
  const begin = document.getElementById('fBeginTijd')?.value || '';
  const eind = document.getElementById('fEindTijd')?.value || '';
  let botst = null;
  if(begin){
    const b = minuten(begin), e = eind ? minuten(eind) : b + 60;
    botst = lijst.find(x=>x.tijd && minuten(x.tijd) < e && (x.eind ? minuten(x.eind) : minuten(x.tijd) + 60) > b);
  }
  let html = lijst.length
    ? `<b>Op ${escapeHtml(dagNaam)} heb je al ${lijst.length}:</b><ul>${lijst.slice(0,7).map(x=>`<li>${x.icoon} ${x.tijd ? `<span class="pc-tijd">${escapeHtml(x.tijd)}</span> ` : ''}${escapeHtml(x.tekst)}</li>`).join('')}${lijst.length > 7 ? `<li>…en nog ${lijst.length-7}</li>` : ''}</ul>`
    : `<b>✓ Nog niets op ${escapeHtml(dagNaam)}.</b> Ruimte zat.`;
  if(botst) html += `<p class="pc-botst">⚠️ Botst met ${escapeHtml(botst.tijd)} ${escapeHtml(botst.tekst)}</p>`;
  if(lijst.length >= 3){
    // Twee rustigere werkdagen in de komende twee weken.
    const kandidaten = [];
    for(let n=0; n<=14; n++){
      const d = plusDagen(n), wd = new Date(`${d}T12:00:00`).getDay();
      if(wd === 0 || wd === 6 || d === datum) continue;
      kandidaten.push({d, n:planOpDag(bron, d, eigenId).length});
    }
    const rustig = kandidaten.filter(k=>k.n < lijst.length).sort((a,b)=>a.n-b.n || a.d.localeCompare(b.d)).slice(0,2).sort((a,b)=>a.d.localeCompare(b.d));
    if(rustig.length) html += `<div class="pc-rustig">Best vol. Rustiger: ${rustig.map(k=>`<button type="button" data-pc-dag="${k.d}">${escapeHtml(datumLang(k.d))} <small>(${k.n})</small></button>`).join('')}</div>`;
  }
  if(planBron.agendaFout) html += '<p class="pc-laden">Agenda kon niet geladen worden; alleen WerkHub-taken geteld.</p>';
  doel.innerHTML = html;
  doel.querySelectorAll('[data-pc-dag]').forEach(b=>b.addEventListener('click', ()=>{
    veld.value = b.dataset.pcDag;
    veld.dispatchEvent(new Event('input', {bubbles:true}));
    veld.dispatchEvent(new Event('change', {bubbles:true}));
  }));
}

function fmtTaakDatumTijd(t){
  if(!t.deadline) return '';
  const datum = new Date(`${t.deadline}T12:00:00`).toLocaleDateString('nl-NL',{day:'numeric',month:'short'});
  if(t.begin_tijd && t.eind_tijd) return `${datum} ${t.begin_tijd.slice(0,5)}–${t.eind_tijd.slice(0,5)}`;
  if(t.begin_tijd) return `${datum} ${t.begin_tijd.slice(0,5)}`;
  return datum;
}

async function openTaskSheet(id, project, prefillTekst, dumpId, teamId, taaktype = 'taak', metMail = false){
  let t = {titel:prefillTekst||'', waar:'', wie:'', bijlage_url:'', status:'backlog', deadline:'', notitie:'', project, taaktype};
  if(id){ const rows = await sb(`work_tasks?id=eq.${id}`); t = rows[0]; }
  if(!t) throw new Error('Taak niet gevonden; laad de lijst opnieuw');
  const linkedTeamId = t.team_id || teamId || null;
  const isTeam = !!linkedTeamId;

  openSheet(`
    <button class="closex" onclick="closeSheet()">✕</button>
    <h2>${id ? 'Taak bewerken' : t.taaktype==='subtaak' ? 'Nieuwe subtaak' : 'Nieuwe taak'} — ${isTeam ? 'Team / Pret' : '🔧 PWN'}</h2>

    ${(!isTeam && !id && prefillTekst) ? `<div class="aihelp" id="aiHelpBox">
      💡 AI kan proberen Waar/Wie/Deadline uit deze tekst te halen.
      <div><button id="btnAiHelp">✨ AI-hulp gebruiken</button></div>
    </div>` : ''}

    <div class="field"><label>Wat</label><input type="text" id="fTitel" value="${escapeHtml(t.titel)}"></div>
    <div class="field"><label>📍 Waar (locatie/URL)</label><input type="text" id="fWaar" value="${escapeHtml(t.waar||'')}"></div>
    <div class="field"><label>👤 Wie (contactpersoon)</label><input type="text" id="fWie" value="${escapeHtml(t.wie||'')}"></div>
    ${t.taaktype==='subtaak' ? `<div class="field"><label>⏰ Wordt belangrijk op (optioneel)</label><input type="date" id="fBelangrijkVanaf" value="${t.belangrijk_vanaf||''}"></div>
    <div id="planCheck" class="plancheck" aria-live="polite"></div>
    <p class="hintje">Leeg laten = gewoon een klusje voor tussendoor. Met een datum gaat de subtaak meteen naar 📌 Gepland, op die datum. Geen tijd en geen herinnering.</p>` : `
    <div class="field"><label>📅 Deadline</label><input type="date" id="fDeadline" value="${t.deadline||''}">${snelDatumKnoppen('fDeadline')}</div>
    <div id="planCheck" class="plancheck" aria-live="polite"></div>
    <div class="field"><label>⏰ Begintijd</label><input type="time" id="fBeginTijd" value="${(t.begin_tijd||'').slice(0,5)}">${snelTijdKnoppen('fBeginTijd')}</div>
    <div class="field"><label>⏰ Eindtijd (optioneel)</label><input type="time" id="fEindTijd" value="${(t.eind_tijd||'').slice(0,5)}"></div>`}
    <div id="calLinkWrap"></div>
    ${!isTeam ? `<div class="field"><label>Hoe dringend?</label>
      <div class="segrow" id="prioRow">
        ${(t.taaktype==='subtaak'
          ? [['delegeren','🔥 Doen','meteen doen'],['rest','🧩 Rest','tussendoor']]
          : [['urgent','🔥 Doen','urgent + belangrijk: nu'],['belangrijk','📌 Gepland','belangrijk: krijgt een moment']]
        ).map(([p,label,klein])=>`<button type="button" data-p="${p}" class="${(t.taaktype==='subtaak' ? (t.prioriteit==='delegeren'?'delegeren':'rest') : prioVan(t))===p?'sel':''}" onclick="pickPrio('${p}')">${label}<small class="prio-klein">${klein}</small></button>`).join('')}
      </div>
    </div>` : ''}
    <div class="field"><label>Status</label>
      <div class="segrow" id="statusRow">
        ${[['backlog','Taken'],['wacht_op','Wacht op iemand of iets'],['klaar','Klaar']].map(([s,label])=>`<button data-s="${s}" class="${(t.status===s || (s==='backlog' && t.status==='bezig'))?'sel':''}" onclick="pickStatus('${s}')">${label}</button>`).join('')}
      </div>
      <div class="statushelp" id="statusHelp">${escapeHtml(statusUitleg[t.status]||'')}</div>
    </div>
    ${!isTeam && t.taaktype!=='subtaak' ? `<div class="field"><label>🔁 Soort taak</label>
      <select id="fHerhaling">${Object.entries(herhalingLabels).map(([k,v])=>`<option value="${k}" ${(t.herhaling||'eenmalig')===k?'selected':''}>${k==='eenmalig'?'Eenmalige taak':'Vaste taak: '+v.toLowerCase()}</option>`).join('')}</select>
      <div class="statushelp">Vaste operatortaken staan apart bovenaan. Status Klaar = de vaste taak stopt.</div>
      ${id && isVasteTaak(t) && t.status!=='klaar' ? `<button class="btn ghost" id="btnDezeKeerGedaan" style="width:100%;margin-top:8px">✓ Deze keer gedaan</button>` : ''}
    </div>` : ''}
    ${!isTeam ? `<div class="field"><label>📎 Bijlage (foto/document)</label>
      <input type="file" id="fBijlage" accept="image/*,.pdf">
      ${t.bijlage_url ? `<div style="margin-top:6px"><a href="${t.bijlage_url}" target="_blank" style="color:var(--teal); font-size:13px">huidige bijlage bekijken</a></div>` : ''}
    </div>
    <div class="field"><label for="fMail">📧 Mail toevoegen (.msg of .eml)</label>
      <input type="file" id="fMail" accept=".eml,.msg,message/rfc822,application/vnd.ms-outlook">
      <div class="statushelp" id="fMailInfo">Sla de mail op uit Outlook en kies hem hier. Onderwerp, afzender en tekst komen in deze taak, en de mail zelf wordt privé bewaard (alleen jouw account kan hem openen).</div>
      <div id="fMailLijst"></div>
    </div>` : ''}
    <div class="field"><label>Notitie</label><textarea id="fNotitie">${escapeHtml(t.notitie||'')}</textarea></div>

    <div class="sheet-actions">
      ${id ? `<button class="btn danger" onclick="deleteTask('${id}',${isTeam})">Verwijder</button>` : ''}
      <button class="btn primary" id="btnSaveTask">Opslaan</button>
    </div>
    ${isTeam ? '<p id="teamTaskError" class="team-error" role="alert"></p>' : ''}
  `);
  window._taskStatus = t.status;
  window._taskPrio = isTeam ? null : t.taaktype==='subtaak' ? (t.prioriteit==='delegeren' ? 'delegeren' : 'rest') : (t.prioriteit || null);
  window._taskBijlageUrl = t.bijlage_url || '';
  // Mails bij deze taak: bewaarde (t.mails) en nog te uploaden (bij Opslaan).
  window._taskMails = Array.isArray(t.mails) ? t.mails.slice() : [];
  window._taskMailsNieuw = [];
  const mailLijstTonen = ()=>{
    const host = document.getElementById('fMailLijst');
    if(!host) return;
    const rij = (m, i, nieuw) => `<div class="mail-rij"><span>📧 <b>${escapeHtml(m.onderwerp || m.naam || 'mail')}</b>${m.van?` · ${escapeHtml(m.van)}`:''}${nieuw?' <i>(wordt bewaard bij Opslaan)</i>':''}</span>
      <span>${nieuw?'':`<button type="button" class="btn ghost" data-mail-open="${i}">📥 Openen</button>`}<button type="button" class="btn ghost" data-mail-weg="${nieuw?'n':'b'}${i}" aria-label="Loskoppelen">✕</button></span></div>`;
    host.innerHTML = window._taskMails.map((m,i)=>rij(m,i,false)).join('') + window._taskMailsNieuw.map((x,i)=>rij(x.meta,i,true)).join('');
    host.querySelectorAll('[data-mail-open]').forEach(b=>b.addEventListener('click', async ()=>{
      const m = window._taskMails[Number(b.dataset.mailOpen)];
      b.disabled = true;
      try{ await mailOpenen(m.pad, m.naam); }catch(e){ toast(e.message); }finally{ b.disabled = false; }
    }));
    host.querySelectorAll('[data-mail-weg]').forEach(b=>b.addEventListener('click', ()=>{
      const k = b.dataset.mailWeg, i = Number(k.slice(1));
      if(k[0]==='n') window._taskMailsNieuw.splice(i,1);
      else if(confirm('Deze mail loskoppelen van de taak? Het bestand blijft privé bewaard.')) window._taskMails.splice(i,1);
      mailLijstTonen();
    }));
  };
  mailLijstTonen();
  const mailInput = document.getElementById('fMail');
  if(mailInput){
    mailInput.addEventListener('change', async ()=>{
      const file = mailInput.files[0];
      const info = document.getElementById('fMailInfo');
      if(!file) return;
      if(file.size > MAIL_MAX_BYTES){ info.textContent = '⚠️ Deze mail is groter dan 25 MB.'; mailInput.value=''; return; }
      // Ook als lezen mislukt bewaren we het origineel, zodat er niets verloren gaat.
      const meta = { naam: file.name, onderwerp: file.name.replace(/\.(msg|eml)$/i,''), van:'', datum:null };
      window._taskMailsNieuw.push({file, meta});
      mailLijstTonen();
      try{
        const m = await leesMail(file);
        Object.assign(meta, { onderwerp: m.onderwerp || meta.onderwerp, van: m.van || '', datum: m.datum || null });
        mailLijstTonen();
        const titel = document.getElementById('fTitel');
        if(!titel.value.trim() && m.onderwerp) titel.value = m.onderwerp.slice(0,120);
        const wie = document.getElementById('fWie');
        if(wie && !wie.value.trim() && m.van) wie.value = m.van.slice(0,120);
        const notitie = document.getElementById('fNotitie');
        notitie.value = [notitie.value.trim(), mailNotitieBlok(m)].filter(Boolean).join('\n\n');
        info.textContent = `✅ Mail "${(m.onderwerp||'zonder onderwerp').slice(0,60)}" toegevoegd. Kies hieronder de datum waarop je ermee aan de slag gaat.`;
        const dl = document.getElementById('fDeadline') || document.getElementById('fBelangrijkVanaf');
        if(dl){ dl.scrollIntoView({behavior:'smooth', block:'center'}); dl.focus(); }
      }catch(error){
        console.error('WerkHub mail', error);
        info.textContent = '⚠️ Mail lezen mislukt: ' + error.message + '. Het bestand wordt wel bewaard; zet zelf een titel en datum, of probeer hem als .eml.';
      }finally{ mailInput.value = ''; }
    });
    if(metMail) setTimeout(()=>mailInput.click(), 50);
  }
  const teamTaskError=document.getElementById('teamTaskError');
  if(isTeam){
    Object.entries({fTitel:120,fWaar:200,fWie:120,fNotitie:2000}).forEach(([field,max])=>{
      const input=document.getElementById(field);
      input.maxLength=max;
    });
  }

  const aiBtn = document.getElementById('btnAiHelp');
  if(aiBtn) aiBtn.addEventListener('click', ()=>aiVulTaakIn(prefillTekst));

  function renderCalLink(){
    const wrap = document.getElementById('calLinkWrap');
    if(isTeam){wrap.textContent='Teamacties blijven in WerkHub. Eventuele bestaande algemene herinneringen bevatten geen taakinformatie.';return;}
    if(t.taaktype==='subtaak'){wrap.textContent='';return;}
    const datum = document.getElementById('fDeadline').value;
    const begin = document.getElementById('fBeginTijd').value;
    const eind = document.getElementById('fEindTijd').value;
    if(!datum || !begin || !eind || eind <= begin){
      wrap.innerHTML = '<p style="font-size:12px; color:var(--sub)">Voor Google Calendar: vul datum, begintijd en een latere eindtijd in. Geen automatische synchronisatie; stel de herinnering in Google zelf in.</p>';
      return;
    }
    const titel = document.getElementById('fTitel').value.trim() || 'Taak';
    const waar = document.getElementById('fWaar').value.trim();
    const startStr = `${datum.replace(/-/g,'')}T${begin.replace(':','')}00`;
    const eindDatumTijd = `${datum.replace(/-/g,'')}T${eind.replace(':','')}00`;
    const url = new URL('https://calendar.google.com/calendar/render');
    url.searchParams.set('action','TEMPLATE');
    url.searchParams.set('text', titel);
    url.searchParams.set('dates', `${startStr}/${eindDatumTijd}`);
    if(waar) url.searchParams.set('location', waar);
    url.searchParams.set('ctz','Europe/Amsterdam');
    wrap.innerHTML = `<div class="field"><a class="btn ghost" style="display:block; text-align:center; text-decoration:none" href="${escapeHtml(url.toString())}" target="_blank" rel="noopener noreferrer">📅 Toevoegen aan Google Calendar</a><p style="font-size:12px; color:var(--sub)">Opent Google met titel, locatie en tijden. Controleer en sla daar op; geen automatische synchronisatie of ingestelde herinnering.</p></div>`;
  }
  ['fDeadline','fBeginTijd','fEindTijd','fTitel','fWaar'].forEach(elId=>{
    document.getElementById(elId)?.addEventListener('input', renderCalLink);
  });
  renderCalLink();
  // Inplannen: laat zien wat er die dag al staat.
  const planVeld = document.getElementById('fDeadline') ? 'fDeadline' : 'fBelangrijkVanaf';
  let planTimer = null;
  const planNu = ()=>{ clearTimeout(planTimer); planTimer = setTimeout(()=>planCheck(planVeld, id).catch(e=>console.error('planCheck', e)), 150); };
  ['fDeadline','fBelangrijkVanaf','fBeginTijd','fEindTijd'].forEach(elId=>document.getElementById(elId)?.addEventListener('input', planNu));
  if(document.getElementById(planVeld)?.value) planNu();

  const dezeKeerBtn = document.getElementById('btnDezeKeerGedaan');
  if(dezeKeerBtn) dezeKeerBtn.addEventListener('click', async ()=>{
    closeSheet();
    try{ if(await vasteTaakGedaan(t)) loadProjecten(); }catch(error){ toast('Afvinken mislukt: '+(error.message||error)); }
  });

  document.getElementById('btnSaveTask').addEventListener('click', async ()=>{
    const btn = document.getElementById('btnSaveTask');
    if(btn.disabled) return;
    const beginTijd = document.getElementById('fBeginTijd')?.value || '';
    const eindTijd = document.getElementById('fEindTijd')?.value || '';
    if(beginTijd && !document.getElementById('fDeadline')?.value){ toast('Vul een datum in bij de begintijd'); return; }
    if(eindTijd && !beginTijd){ toast('Vul ook een begintijd in bij een eindtijd'); return; }
    if(beginTijd && eindTijd && eindTijd <= beginTijd){ toast('Eindtijd moet na de begintijd liggen (zelfde dag)'); return; }
    const payload = {
      project, titel: document.getElementById('fTitel').value.trim(),
      waar: document.getElementById('fWaar').value.trim(),
      wie: document.getElementById('fWie').value.trim(),
      deadline: document.getElementById('fDeadline')?.value || null,
      status: window._taskStatus === 'bezig' ? 'backlog' : window._taskStatus,
      notitie: document.getElementById('fNotitie').value.trim(),
      bijlage_url: window._taskBijlageUrl,
      updated_at: new Date().toISOString()
    };
    if(!payload.titel){ toast('Vul iets in bij "Wat"'); return; }
    if(!isTeam && (t.taaktype==='subtaak' || t.taaktype!==undefined)) payload.taaktype = t.taaktype || 'taak';
    if(!isTeam && t.taaktype==='subtaak') payload.prioriteit = window._taskPrio==='delegeren' ? 'delegeren' : null;
    else if(!isTeam && window._taskPrio) payload.prioriteit = window._taskPrio;
    const herhalingEl = document.getElementById('fHerhaling');
    const herhaling = herhalingEl ? herhalingEl.value : 'eenmalig';
    // Only send herhaling when used, so the app keeps working before TAKEN-HERHALING-MIGRATIE.sql.
    const herhalingMeesturen = !isTeam && (herhaling !== 'eenmalig' || (id && t.herhaling !== undefined));
    if(herhalingMeesturen) payload.herhaling = herhaling;
    // Datum met de hand aangepast? Dan is dat de nieuwe ritmedag.
    if(id && t.ritme_datum && payload.deadline !== (t.deadline||null)) payload.ritme_datum = null;
    const belangrijkVanafEl = document.getElementById('fBelangrijkVanaf');
    if(!isTeam && belangrijkVanafEl && (belangrijkVanafEl.value || t.belangrijk_vanaf)) payload.belangrijk_vanaf = belangrijkVanafEl.value || null;
    if(isTeam){
      try{
        validateTeamTask(payload);
        payload.team_id = linkedTeamId;
      }catch(error){
        teamTaskError.textContent=error.message;return;
      }
    }
    // Keep untimed tasks writable before the optional time-column migration.
    const tijdenMeesturen = !!beginTijd || !!eindTijd || (id && (t.begin_tijd || t.eind_tijd));
    if(tijdenMeesturen){
      payload.begin_tijd = beginTijd || null;
      payload.eind_tijd = eindTijd || null;
    }
    btn.disabled = true;
    try{
      const fileInput = document.getElementById('fBijlage');
      if(fileInput && fileInput.files[0]){
        toast('Bijlage uploaden…');
        payload.bijlage_url = await uploadFoto(fileInput.files[0]);
        window._taskBijlageUrl = payload.bijlage_url;
      }
      if(!isTeam && (window._taskMailsNieuw.length || window._taskMails.length || (id && Array.isArray(t.mails) && t.mails.length))){
        if(window._taskMailsNieuw.length) toast('Mail privé bewaren…');
        while(window._taskMailsNieuw.length){
          const x = window._taskMailsNieuw[0];
          window._taskMails.push(await mailBewaar(x.file, x.meta));
          window._taskMailsNieuw.shift();
        }
        payload.mails = window._taskMails;
      }
      if(id){
        const rows=await sb(`work_tasks?id=eq.${id}`, {method:'PATCH', body: JSON.stringify(payload)});
        if(isTeam && (!Array.isArray(rows) || rows.length!==1)) throw new Error('Geen teamactie gewijzigd; controleer toegang en laad opnieuw');
      }else{
        const rows=await sb('work_tasks', {method:'POST', body: JSON.stringify(payload)});
        if(isTeam && (!Array.isArray(rows) || rows.length!==1)) throw new Error('Geen teamactie opgeslagen; controleer toegang en laad opnieuw');
        if(dumpId) await sb(`work_items?id=eq.${dumpId}`, {method:'PATCH', body: JSON.stringify({gesorteerd:true})});
      }
    }catch(err){
      const msg = (err && err.message) || '';
      if(isTeam) teamTaskError.textContent='Opslaan mislukt: '+(msg || 'onbekende fout');
      if(tijdenMeesturen && /(?:begin_tijd|eind_tijd)/i.test(msg) && /(?:does not exist|could not find|schema cache)/i.test(msg)){
        toast('Kan tijd niet opslaan: voer eerst TAAKTIJDEN-MIGRATIE.sql uit in Supabase.');
      }else if(herhalingMeesturen && /herhaling/i.test(msg) && /(?:does not exist|could not find|schema cache)/i.test(msg)){
        toast('Kan vaste taak niet opslaan: voer eerst TAKEN-HERHALING-MIGRATIE.sql uit in Supabase.');
      }else if(payload.taaktype==='subtaak' && /taaktype/i.test(msg) && /(?:does not exist|could not find|schema cache)/i.test(msg)){
        toast('Kan subtaak niet opslaan: voer eerst TAKEN-SUBTAKEN-MIGRATIE.sql uit in Supabase.');
      }else{
        toast('Opslaan mislukt: ' + (msg || 'onbekende fout'));
      }
      return;
    }finally{
      btn.disabled = false;
    }
    if(!isTeam || btn.isConnected) closeSheet();
    toast('Opgeslagen');
    if(isTeam) loadTeam();
    else { loadProjecten(); loadDumpSubtaken(); }
  });
}
function pickPrio(p){
  window._taskPrio = p;
  document.querySelectorAll('#prioRow button').forEach(b=>b.classList.toggle('sel', b.dataset.p===p));
}
function pickStatus(s){
  window._taskStatus = s;
  document.querySelectorAll('#statusRow button').forEach(b=>b.classList.toggle('sel', b.dataset.s===s));
  const help = document.getElementById('statusHelp');
  if(help) help.textContent = statusUitleg[s] || '';
}
async function deleteTask(id, linked=false){
  try{
    const rows=await sb(`work_tasks?id=eq.${id}`, {method:'DELETE'});
    if(linked && (!Array.isArray(rows) || rows.length!==1)) throw new Error('Geen teamactie verwijderd; controleer toegang en laad opnieuw');
  }catch(error){
    toast('Verwijderen mislukt: '+error.message);
    if(linked) document.getElementById('teamTaskError').textContent='Verwijderen mislukt: '+error.message;
    return;
  }
  closeSheet(); toast('Verwijderd');
  if(linked) loadTeam();
  else { loadProjecten(); loadDumpSubtaken(); }
}

async function aiVulTaakIn(tekst){
  const box = document.getElementById('aiHelpBox');
  box.innerHTML = '⏳ Bezig met analyseren…';
  try{
    const data = await aiMessages({
      model: AI_MODEL, max_tokens: 1024, output_config: AI_OPTS,
      system: `Vandaag is ${isoDatum(new Date())}. Je haalt uit een korte Nederlandse werknotitie de velden Waar (locatie of URL), Wie (contactpersoon of bedrijf), Deadline (datum in formaat YYYY-MM-DD, alleen als expliciet genoemd of duidelijk afleidbaar, anders leeg), een korte titel (max 6 woorden) en prioriteit: "urgent" als het zo snel mogelijk moet én belangrijk is (vandaag/morgen, storing, iemand wacht), anders "belangrijk". Antwoord UITSLUITEND met geldige JSON: {"titel":"...","waar":"...","wie":"...","deadline":"...","prioriteit":"urgent|belangrijk"}. Onbekende velden: lege string.`,
      messages:[{role:'user', content: tekst.slice(0,500)}]
    });
    const raw = aiTekst(data) || '{}';
    const parsed = JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] || '{}');
    if(parsed.titel) document.getElementById('fTitel').value = parsed.titel;
    if(parsed.waar) document.getElementById('fWaar').value = parsed.waar;
    if(parsed.wie) document.getElementById('fWie').value = parsed.wie;
    if(parsed.deadline) document.getElementById('fDeadline').value = parsed.deadline;
    if(parsed.prioriteit==='urgent' || parsed.prioriteit==='belangrijk') pickPrio(parsed.prioriteit);
    box.innerHTML = '✅ Velden ingevuld — check en pas aan waar nodig.';
  }catch(e){
    box.innerHTML = '⚠️ AI-hulp lukte niet. Vul handmatig in.';
  }
}
