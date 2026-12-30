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
// ============ TAKEN: regels, vaste taken, inplannen en het taakscherm ============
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
  document.getElementById('toast').classList.remove('show'); // een oude melding mag niet over de keuzes liggen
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
  outlookStraks(); // een nieuwe datum van een vaste taak is een nieuw blok
}
// Een herinnering van een vaste taak schuift evenveel dagen mee als de taak zelf.
function schuifHerinnering(t, nieuweDatum){
  if(!t.herinner_at) return {};
  const dag = d => new Date(`${d}T12:00:00`);
  const dagen = Math.round((dag(nieuweDatum) - dag(t.deadline || isoDatum(new Date()))) / 864e5);
  const h = new Date(t.herinner_at); h.setDate(h.getDate() + dagen);
  return {herinner_at:h.toISOString()};
}
function terugdraaien(t){
  return async ()=>{
    await patchTaak(t.id, {status:t.status, deadline:t.deadline||null, ritme_datum:t.ritme_datum||null, ...(t.herinner_at ? {herinner_at:t.herinner_at} : {})});
    loadProjecten();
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
  const oudBlok = outlookOud(t);
  await patchTaak(t.id, {deadline:volgende, ritme_datum:null, status:'backlog', ...schuifHerinnering(t, volgende)});
  toastActie(`✓ Gedaan, volgende keer ${datumLang(volgende)}${oudBlok}`, 'Ongedaan', terugdraaien(t));
  return true;
}

// Vaste taak die vandaag (of te laat) op de lijst staat: +1 dag, +2 dagen of overslaan.
async function verzetVast(id, wat, knop){
  const t = takenOpId[id];
  if(!t) return;
  const oudBlok = outlookOud(t);
  try{
    if(wat === 'overslaan'){
      const nieuw = volgendeInRitme(t);
      await patchTaak(id, {deadline:nieuw, ritme_datum:null, ...schuifHerinnering(t, nieuw)});
      toastActie(`⏭ Overgeslagen, volgende keer ${datumLang(nieuw)}${oudBlok}`, 'Ongedaan', terugdraaien(t));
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
      await patchTaak(id, {deadline:nieuw, ritme_datum: eenmalig ? ritmeDag(t) : null, ...schuifHerinnering(t, nieuw)});
      toastActie(`⏩ ${eenmalig ? 'Deze keer' : 'Voortaan'} ${datumLang(nieuw)}${oudBlok}`, 'Ongedaan', terugdraaien(t));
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
  const kaart = knop.closest('.tk');
  try{
    if(isVasteTaak(t)){
      if(await vasteTaakGedaan(t)) { kaart.classList.add('weg'); setTimeout(loadProjecten, 260); }
      return;
    }
    kaart.classList.add('weg');
    await patchTaak(id, {status:'klaar'});
    toastActie(`✓ Klaar: ${t.titel}`, 'Ongedaan', terugdraaien(t));
    setTimeout(()=>{ loadProjecten(); }, 260);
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

function datumKortRelatief(iso){
  const vandaag = isoDatum(new Date()), morgen = plusDagen(1);
  if(iso === vandaag) return 'vandaag';
  if(iso === morgen) return 'morgen';
  if(iso < vandaag) return 'te laat: ' + fmtKorteDatum(iso);
  return new Date(`${iso}T12:00:00`).toLocaleDateString('nl-NL',{weekday:'short', day:'numeric', month:'short'});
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

// ---- Inplannen: laat zien wat er die dag al staat (v50, 90 dagen sinds v56) ----
// Taken (ook vaste taken die die dag terugkomen), privétaken en de agenda.
let planBron = null;
async function planBronLaden(){
  if(planBron && Date.now() - planBron.tijd < 60*1000) return planBron;
  const bron = {taken:[], prive:[], agenda:null, tijd:Date.now(), takenFout:false};
  const stil = p => p.then(r=>r||[]).catch(()=>{ bron.takenFout = true; return []; });
  [bron.taken, bron.prive, bron.agenda] = await Promise.all([
    stil(sb('work_tasks?status=neq.klaar&select=id,titel,deadline,begin_tijd,eind_tijd,herhaling,belangrijk_vanaf,taaktype')),
    stil(sb('nh_taken?klaar=eq.false&datum=not.is.null&select=id,titel,datum,tijd,duur_min')),
    haalAgenda()
  ]);
  if(!bron.takenFout && !bron.agenda.fout) planBron = bron; // een mislukte poging niet onthouden
  return bron;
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
const minuten = hhmm => { const [h,m] = hhmm.split(':').map(Number); return h*60 + m; };
function planOpDag(bron, datum, eigenId){
  const uit = [];
  const taak = (titel, begin, eind, icoon) => {
    const van = begin ? minuten(begin) : null;
    uit.push({label:begin ? begin.slice(0,5) : '', begin:begin ? begin.slice(0,5) : '', van, tot:van===null ? null : eind || van + 60, tekst:titel, icoon});
  };
  for(const t of bron.taken) if(t.id !== eigenId && valtOpDag(t, datum)) taak(t.titel, t.begin_tijd, t.eind_tijd ? minuten(t.eind_tijd) : 0, isVasteTaak(t) ? '🔁' : '✅');
  for(const t of bron.prive) if(t.id !== eigenId && t.datum === datum) taak(t.titel, t.tijd, t.tijd && t.duur_min ? minuten(t.tijd) + t.duur_min : 0, '🏠');
  for(const a of agendaOpDag(bron.agenda?.items || [], datum)) uit.push({label:a.label, begin:a.begin, van:a.van, tot:a.tot, tekst:a.titel, icoon:'📅'});
  return uit.sort((a,b)=>(a.begin||'99').localeCompare(b.begin||'99'));
}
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
    botst = lijst.find(x=>x.van !== null && x.van < e && Math.max(x.tot, x.van + 1) > b);
  }
  // Alleen "Nog niets" zeggen als alles echt geladen is voor die dag.
  const twijfel = [bron.takenFout ? 'Niet al je taken konden geladen worden.' : '', agendaTwijfel(bron.agenda, datum)].filter(Boolean).join(' ');
  let html = lijst.length
    ? `<b>Op ${escapeHtml(dagNaam)} heb je al ${lijst.length}:</b><ul>${lijst.slice(0,7).map(x=>`<li>${x.icoon} ${x.label ? `<span class="pc-tijd">${escapeHtml(x.label)}</span> ` : ''}${escapeHtml(x.tekst)}</li>`).join('')}${lijst.length > 7 ? `<li>…en nog ${lijst.length-7}</li>` : ''}</ul>`
    : twijfel ? `<b>Ik zie niets op ${escapeHtml(dagNaam)}, maar ik zie niet alles.</b>` : `<b>✓ Nog niets op ${escapeHtml(dagNaam)}.</b> Ruimte zat.`;
  if(botst) html += `<p class="pc-botst">⚠️ Botst met ${escapeHtml(botst.label)} ${escapeHtml(botst.tekst)}</p>`;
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
  if(twijfel) html += `<p class="pc-laden">${escapeHtml(twijfel)}</p>`;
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

// ---- Taakscherm ----
// Boven: Wat, Wanneer en Waar hoort het. De rest staat onder "Meer".
const PLEKKEN = [['doen','🔥 Doen','nu'],['gepland','📌 Gepland','krijgt een moment'],['rest','🧩 Rest','tussendoor']];
function wanneerVelden(datum, tijd, eind){
  return `<div class="field"><label for="fDeadline">Wanneer</label>
      <div class="wanneer"><input type="date" id="fDeadline" value="${datum||''}"><label>van <input type="time" id="fBeginTijd" aria-label="Begintijd" value="${(tijd||'').slice(0,5)}"></label>${eind === null ? '' : `<label>tot <input type="time" id="fEindTijd" aria-label="Eindtijd" value="${(eind||'').slice(0,5)}"></label>`}</div>
      ${snelDatumKnoppen('fDeadline')}</div>
    <div id="planCheck" class="plancheck" aria-live="polite"></div>`;
}
function plekVeld(plek){
  return `<div class="field" id="plekVeld"><label>Waar hoort het?</label><div class="segrow" id="plekRow">
    ${PLEKKEN.map(([k,l,u])=>`<button type="button" data-p="${k}" class="${k===plek?'sel':''}">${l}<small class="prio-klein">${u}</small></button>`).join('')}</div></div>`;
}
const herinnerVeld = iso => `<div class="field"><label for="fHerinner">⏰ Herinner me</label><input type="datetime-local" id="fHerinner" value="${iso ? lokaalDatumTijd(iso) : ''}"></div>`;

// Houdt plek en datum bij elkaar: Rest heeft geen datum, dus een datum kiezen maakt er Gepland van.
function koppelPlek(plek, eigenId){
  let nu = plek, timer = null;
  const velden = ['fDeadline','fBeginTijd','fEindTijd'].map(x=>document.getElementById(x)).filter(Boolean);
  const kies = p => { nu = p; document.querySelectorAll('#plekRow button').forEach(b=>b.classList.toggle('sel', b.dataset.p===p)); };
  const plan = ()=>{ clearTimeout(timer); timer = setTimeout(()=>planCheck('fDeadline', eigenId).catch(e=>console.error('planCheck', e)), 150); };
  document.querySelectorAll('#plekRow button').forEach(b=>b.addEventListener('click', ()=>{
    kies(b.dataset.p);
    if(nu === 'rest') velden.forEach(v=>{ v.value = ''; v.dispatchEvent(new Event('input')); });
  }));
  velden.forEach(v=>v.addEventListener('input', ()=>{ if(v.value && nu === 'rest') kies('gepland'); plan(); }));
  if(velden[0].value) plan();
  return ()=>nu;
}
// Leest en controleert Wanneer. Geeft null (met melding) als het niet klopt.
function leesWanneer(){
  const w = id => document.getElementById(id)?.value || '';
  const datum = w('fDeadline'), begin = w('fBeginTijd'), eind = w('fEindTijd');
  if(begin && !datum){ toast('Vul een datum in bij de begintijd'); return null; }
  if(eind && !begin){ toast('Vul ook een begintijd in bij een eindtijd'); return null; }
  if(eind && eind <= begin){ toast('Eindtijd moet na de begintijd liggen (zelfde dag)'); return null; }
  return {datum:datum || null, begin:begin || null, eind:eind || null};
}
// Alleen meesturen als hij veranderd is; een nieuwe herinnering wordt eerst gecontroleerd.
async function leesHerinnering(oud){
  const veld = document.getElementById('fHerinner').value;
  if(veld === (oud ? lokaalDatumTijd(oud) : '')) return {};
  if(!veld) return {herinner_at:null};
  const iso = new Date(veld).toISOString();
  await controleerHerinnering(iso);
  return {herinner_at:iso};
}

async function openTaskSheet(id, {metMail=false, start=null}={}){
  let t = {titel:'', waar:'', wie:'', bijlage_url:'', status:'backlog', deadline:'', notitie:'', taaktype:'taak', herhaling:'eenmalig', mails:[]};
  if(start) Object.assign(t, {titel:start.titel, notitie:start.notitie});
  if(id){ const rows = await sb(`work_tasks?id=eq.${id}`); t = rows[0]; }
  if(!t) throw new Error('Taak niet gevonden; laad de lijst opnieuw');
  const plek = t.taaktype==='subtaak' ? (subtaakGepland(t) ? 'gepland' : t.prioriteit==='delegeren' ? 'doen' : 'rest') : prioVan(t)==='urgent' ? 'doen' : 'gepland';
  const meerOpen = t.status==='wacht_op' || isVasteTaak(t) || metMail || !!(start?.herinner_at || start?.notitie || start?.foto);
  openSheet(`
    <button class="closex" onclick="closeSheet()" aria-label="Sluiten">✕</button>
    <h2>${id ? 'Taak' : 'Nieuwe taak'}</h2>
    <div class="field"><label for="fTitel">Wat</label><input type="text" id="fTitel" value="${escapeHtml(t.titel)}"></div>
    ${wanneerVelden(t.deadline || (t.taaktype==='subtaak' ? t.belangrijk_vanaf : ''), t.begin_tijd, t.eind_tijd || '')}
    <div id="outlookPlek">${outlookVeld(t, !id)}</div>
    ${plekVeld(plek)}
    <p class="hintje hidden" id="vastUitleg">🔁 Vaste taak: staat bij Vast en komt op de dag zelf vanzelf bij Doen.</p>
    ${id && isVasteTaak(t) ? `<button class="btn ghost" id="btnDezeKeerGedaan" style="width:100%;margin-bottom:12px">✓ Deze keer gedaan</button>` : ''}
    <details class="meer" ${meerOpen ? 'open' : ''}><summary>Meer</summary>
      ${herinnerVeld(start?.herinner_at || t.herinner_at)}
      ${start?.foto ? '<p class="hintje">📷 De foto uit de invoerbalk gaat mee.</p>' : ''}
      <div class="field"><label for="fNotitie">Notitie</label><textarea id="fNotitie">${escapeHtml(t.notitie||'')}</textarea></div>
      <div class="field"><label for="fWaar">📍 Waar</label><input type="text" id="fWaar" value="${escapeHtml(t.waar||'')}"></div>
      <div class="field"><label for="fWie">👤 Wie</label><input type="text" id="fWie" value="${escapeHtml(t.wie||'')}"></div>
      <div class="field"><label for="fHerhaling">🔁 Herhalen</label>
        <select id="fHerhaling">${Object.entries(herhalingLabels).map(([k,v])=>`<option value="${k}" ${(t.herhaling||'eenmalig')===k?'selected':''}>${k==='eenmalig'?'Nee, één keer':v}</option>`).join('')}</select></div>
      <div class="field"><label>Status</label>
        <div class="segrow" id="statusRow">${[['backlog','Open'],['wacht_op','⏳ Wacht op'],['klaar','Klaar']].map(([s,label])=>`<button type="button" data-s="${s}" onclick="pickStatus('${s}')">${label}</button>`).join('')}</div>
        <div class="statushelp" id="statusHelp"></div></div>
      <div class="field"><label for="fBijlage">📎 Foto of document</label>
        <input type="file" id="fBijlage" accept="image/*,.pdf">
        ${veiligeUrl(t.bijlage_url) ? `<div style="margin-top:6px"><a href="${escapeHtml(t.bijlage_url)}" target="_blank" rel="noopener" style="color:var(--blue); font-size:13px">huidige bijlage bekijken</a></div>` : ''}</div>
      <div class="field"><label for="fMail">📧 Mail toevoegen (.msg of .eml)</label>
        <input type="file" id="fMail" accept=".eml,.msg,message/rfc822,application/vnd.ms-outlook">
        <div class="statushelp" id="fMailInfo">Sla de mail op uit Outlook en kies hem hier. De mail wordt privé bewaard, alleen jouw account kan hem openen.</div>
        <div id="fMailLijst"></div></div>
      <div id="calLinkWrap"></div>
    </details>
    <div class="sheet-actions">
      ${id ? `<button class="btn danger" id="btnWisTask">Verwijder</button>` : ''}
      <button class="btn primary" id="btnSaveTask">Opslaan</button>
    </div>`);
  pickStatus(t.status==='bezig' ? 'backlog' : t.status);
  const plekNu = koppelPlek(plek, id), outlookNu = koppelOutlookVeld(t, !id);
  const herhaling = document.getElementById('fHerhaling');
  const toonVast = ()=>{
    const vast = herhaling.value !== 'eenmalig';
    document.getElementById('plekVeld').classList.toggle('hidden', vast);
    document.getElementById('vastUitleg').classList.toggle('hidden', !vast);
  };
  herhaling.addEventListener('change', toonVast); toonVast();

  // Mails bij deze taak: bewaarde (mails) en nog te uploaden (nieuw, bij Opslaan).
  const mails = Array.isArray(t.mails) ? t.mails.slice() : [], nieuw = [];
  let bijlageUrl = t.bijlage_url || '';
  const mailLijstTonen = ()=>{
    const host = document.getElementById('fMailLijst');
    if(!host) return;
    const rij = (m, i, isNieuw) => `<div class="mail-rij"><span>📧 <b>${escapeHtml(m.onderwerp || m.naam || 'mail')}</b>${m.van?` · ${escapeHtml(m.van)}`:''}${isNieuw?' <i>(wordt bewaard bij Opslaan)</i>':''}</span>
      <span>${isNieuw?'':`<button type="button" class="btn ghost" data-mail-open="${i}">📥 Openen</button>`}<button type="button" class="btn ghost" data-mail-weg="${isNieuw?'n':'b'}${i}" aria-label="Loskoppelen">✕</button></span></div>`;
    host.innerHTML = mails.map((m,i)=>rij(m,i,false)).join('') + nieuw.map((x,i)=>rij(x.meta,i,true)).join('');
    host.querySelectorAll('[data-mail-open]').forEach(b=>b.addEventListener('click', async ()=>{
      const m = mails[Number(b.dataset.mailOpen)];
      b.disabled = true;
      try{ await mailOpenen(m.pad, m.naam); }catch(e){ toast(e.message); }finally{ b.disabled = false; }
    }));
    host.querySelectorAll('[data-mail-weg]').forEach(b=>b.addEventListener('click', ()=>{
      const k = b.dataset.mailWeg, i = Number(k.slice(1));
      if(k[0]==='n') nieuw.splice(i,1);
      else if(confirm('Deze mail loskoppelen van de taak? Het bestand blijft privé bewaard.')) mails.splice(i,1);
      mailLijstTonen();
    }));
  };
  mailLijstTonen();
  const mailInput = document.getElementById('fMail');
  mailInput.addEventListener('change', async ()=>{
    const file = mailInput.files[0];
    const info = document.getElementById('fMailInfo');
    if(!file) return;
    if(file.size > MAIL_MAX_BYTES){ info.textContent = '⚠️ Deze mail is groter dan 25 MB.'; mailInput.value=''; return; }
    // Ook als lezen mislukt bewaren we het origineel, zodat er niets verloren gaat.
    const meta = { naam: file.name, onderwerp: file.name.replace(/\.(msg|eml)$/i,''), van:'', datum:null };
    nieuw.push({file, meta});
    mailLijstTonen();
    try{
      const m = await leesMail(file);
      Object.assign(meta, { onderwerp: m.onderwerp || meta.onderwerp, van: m.van || '', datum: m.datum || null });
      if(!mailInput.isConnected) return;
      mailLijstTonen();
      const titel = document.getElementById('fTitel');
      if(!titel.value.trim() && m.onderwerp) titel.value = m.onderwerp.slice(0,120);
      const wie = document.getElementById('fWie');
      if(!wie.value.trim() && m.van) wie.value = m.van.slice(0,120);
      const notitie = document.getElementById('fNotitie');
      notitie.value = [notitie.value.trim(), mailNotitieBlok(m)].filter(Boolean).join('\n\n');
      info.textContent = `✅ Mail "${(m.onderwerp||'zonder onderwerp').slice(0,60)}" toegevoegd. Kies bovenaan wanneer je ermee aan de slag gaat.`;
      titel.scrollIntoView({behavior:'smooth', block:'center'});
    }catch(error){
      console.error('WerkHub mail', error);
      info.textContent = '⚠️ Mail lezen mislukt: ' + error.message + '. Het bestand wordt wel bewaard; zet zelf een titel en datum, of probeer hem als .eml.';
    }finally{ mailInput.value = ''; }
  });
  if(metMail) mailInput.click();

  function renderCalLink(){
    const w = x => document.getElementById(x).value.trim();
    const wrap = document.getElementById('calLinkWrap'), datum = w('fDeadline'), begin = w('fBeginTijd'), eind = w('fEindTijd');
    if(!datum || !begin || !eind || eind <= begin){ wrap.innerHTML = '<p class="hintje">Vul een datum, begintijd en eindtijd in om hem ook in Google Agenda te zetten.</p>'; return; }
    const url = new URL('https://calendar.google.com/calendar/render');
    const kaal = datum.replace(/-/g,'');
    url.searchParams.set('action','TEMPLATE');
    url.searchParams.set('text', w('fTitel') || 'Taak');
    url.searchParams.set('dates', `${kaal}T${begin.replace(':','')}00/${kaal}T${eind.replace(':','')}00`);
    if(w('fWaar')) url.searchParams.set('location', w('fWaar'));
    url.searchParams.set('ctz','Europe/Amsterdam');
    wrap.innerHTML = `<a class="btn ghost" style="display:block; text-align:center; text-decoration:none" href="${escapeHtml(url.toString())}" target="_blank" rel="noopener noreferrer">📅 Zet in Google Agenda</a><p class="hintje" style="margin-top:6px">Opent Google; daar sla je hem zelf op.</p>`;
  }
  ['fDeadline','fBeginTijd','fEindTijd','fTitel','fWaar'].forEach(x=>document.getElementById(x).addEventListener('input', renderCalLink));
  renderCalLink();

  document.getElementById('btnDezeKeerGedaan')?.addEventListener('click', async ()=>{
    closeSheet();
    try{ if(await vasteTaakGedaan(t)) loadTaken(); }catch(error){ toast('Afvinken mislukt: '+(error.message||error)); }
  });
  document.getElementById('btnWisTask')?.addEventListener('click', e=>wisTaak('work_tasks', t, e.target));

  const btn = document.getElementById('btnSaveTask');
  btn.addEventListener('click', async ()=>{
    if(btn.disabled) return;
    const w = leesWanneer();
    if(!w) return;
    const veld = x => document.getElementById(x).value.trim();
    const vast = herhaling.value !== 'eenmalig', p = plekNu();
    const payload = {
      project:'pwn', titel:veld('fTitel'), waar:veld('fWaar'), wie:veld('fWie'), notitie:veld('fNotitie'),
      status:window._taskStatus, herhaling:herhaling.value, deadline:w.datum, begin_tijd:w.begin, eind_tijd:w.eind,
      taaktype: !vast && p==='rest' ? 'subtaak' : 'taak',
      prioriteit: vast ? (t.prioriteit==='delegeren' ? 'urgent' : t.prioriteit || null) : {doen:'urgent', gepland:'belangrijk', rest:null}[p],
      ...outlookNu(), updated_at:new Date().toISOString()
    };
    if(!payload.titel){ toast('Vul iets in bij "Wat"'); return; }
    if(t.belangrijk_vanaf) payload.belangrijk_vanaf = null; // oude subtaakdatum staat nu gewoon bij Wanneer
    // Datum met de hand aangepast? Dan is dat de nieuwe ritmedag.
    if(id && t.ritme_datum && payload.deadline !== (t.deadline||null)) payload.ritme_datum = null;
    btn.disabled = true;
    let opgeslagen = id;
    try{
      Object.assign(payload, await leesHerinnering(t.herinner_at));
      const bestand = document.getElementById('fBijlage').files[0];
      if(bestand){
        toast('Bijlage uploaden…');
        bijlageUrl = await uploadFoto(bestand);
        document.getElementById('fBijlage').value = '';
      }
      payload.bijlage_url = bijlageUrl;
      if(start?.foto){
        // Ook zelf een bijlage gekozen? Dan komt de foto uit de invoerbalk als link in de notitie.
        const foto = await fotoAdres(start.foto);
        if(bijlageUrl) payload.notitie = [payload.notitie, `Foto: ${foto}`].filter(Boolean).join('\n');
        else payload.bijlage_url = foto;
      }
      if(nieuw.length) toast('Mail privé bewaren…');
      while(nieuw.length){ mails.push(await mailBewaar(nieuw[0].file, nieuw[0].meta)); nieuw.shift(); }
      if(mails.length || (t.mails||[]).length) payload.mails = mails;
      if(id){
        const rows = await sb(`work_tasks?id=eq.${id}`, {method:'PATCH', body: JSON.stringify(payload)});
        if(!rows?.length) throw new Error('deze taak bestaat niet meer');
      }else opgeslagen = (await maakRij('work_tasks', payload)).id;
    }catch(error){ toast('Opslaan mislukt: ' + (error.message || 'onbekende fout')); btn.disabled = false; return; }
    planBron = null;
    const verzet = outlookVerstuurd(id) && (payload.deadline !== (t.deadline||null) || payload.begin_tijd !== ((t.begin_tijd||'').slice(0,5)||null));
    start?.klaar();
    closeSheet(); toast(verzet ? 'Opgeslagen. Haal het oude blok zelf weg in Outlook.' : 'Opgeslagen'); loadTaken();
    if(payload.outlook_blok && w.begin) outlookSein(opgeslagen);
  });
}

// Privétaak: zelfde scherm, maar bewaard bij NotitieHub. Stappen en kooplijst bewerk je daar.
function openPriveTaak(id, start=null){
  const t = id ? taakData.prive.find(x=>x.id === id) : {titel:start?.titel || '', notitie:start?.notitie || ''};

  if(!t) throw new Error('Taak niet gevonden; laad de lijst opnieuw');
  const extra = [Array.isArray(t.stappen) && t.stappen.length ? `${t.stappen.length} stappen` : '', t.kopen ? `kopen: ${t.kopen}` : ''].filter(Boolean).join(' · ');
  openSheet(`
    <button class="closex" onclick="closeSheet()" aria-label="Sluiten">✕</button>
    <h2>🏠 ${id ? 'Privétaak' : 'Nieuwe privétaak'}</h2>
    <div class="field"><label for="fTitel">Wat</label><input type="text" id="fTitel" maxlength="300" value="${escapeHtml(t.titel)}"></div>
    ${wanneerVelden(t.datum, t.tijd, null)}
    ${plekVeld(t.prioriteit || 'gepland')}
    ${extra ? `<p class="hintje">In NotitieHub: ${escapeHtml(extra)}</p>` : ''}
    <details class="meer" ${start?.herinner_at || start?.notitie || start?.foto ? 'open' : ''}><summary>Meer</summary>${herinnerVeld(start?.herinner_at || t.herinner_at)}
      ${start?.foto ? '<p class="hintje">📷 De foto uit de invoerbalk gaat mee.</p>' : ''}
      <div class="field"><label for="fNotitie">Notitie</label><textarea id="fNotitie" maxlength="4000">${escapeHtml(t.notitie||'')}</textarea></div></details>
    <div class="sheet-actions">${id ? '<button class="btn danger" id="btnWisTask">Verwijder</button>' : ''}<button class="btn primary" id="btnSaveTask">Opslaan</button></div>`);
  const plekNu = koppelPlek(t.prioriteit || 'gepland', id);
  document.getElementById('btnWisTask')?.addEventListener('click', e=>wisTaak('nh_taken', t, e.target));
  const btn = document.getElementById('btnSaveTask');
  btn.addEventListener('click', async ()=>{
    const w = leesWanneer(), titel = document.getElementById('fTitel').value.trim();
    if(!w) return;
    if(!titel){ toast('Vul iets in bij "Wat"'); return; }
    btn.disabled = true;
    try{
      const velden = {titel, notitie:document.getElementById('fNotitie').value.trim(), datum:w.datum, tijd:w.begin, prioriteit:plekNu(), ...await leesHerinnering(t.herinner_at)};
      if(!id && start?.foto) velden.notitie = metFoto(velden.notitie, await fotoAdres(start.foto));
      const rows = id ? await patchPrive(id, velden) : [await maakRij('nh_taken', velden)];
      if(!rows?.length) throw new Error('deze taak bestaat niet meer');
    }catch(error){ toast('Opslaan mislukt: ' + error.message); btn.disabled = false; return; }
    planBron = null;
    start?.klaar();
    closeSheet(); toast('Opgeslagen'); loadTaken();
  });
}
function pickStatus(s){
  window._taskStatus = s;
  document.querySelectorAll('#statusRow button').forEach(b=>b.classList.toggle('sel', b.dataset.s===s));
  const help = document.getElementById('statusHelp');
  if(help) help.textContent = s==='backlog' ? '' : statusUitleg[s] || '';
}
// Verwijderen met Ongedaan: zet de hele regel precies zo terug.
async function wisTaak(tabel, t, knop){
  knop.disabled = true;
  try{
    const rows = await sb(`${tabel}?id=eq.${t.id}`, {method:'DELETE'});
    if(Array.isArray(rows) && rows[0]) t = rows[0];
  }catch(error){ toast('Verwijderen mislukt: '+error.message); knop.disabled = false; return; }
  planBron = null;
  closeSheet(); loadTaken();
  // Stond het blok al in Outlook, dan zet Ongedaan het niet nog een keer klaar.
  const inOutlook = tabel === 'work_tasks' && outlookVerstuurd(t.id);
  if(inOutlook) t = {...t, outlook_blok:false};
  toastActie(inOutlook ? '🗑 Verwijderd. Haal het blok zelf weg in Outlook.' : '🗑 Verwijderd', 'Ongedaan', async ()=>{ await sb(tabel, {method:'POST', body:JSON.stringify([t])}); loadTaken(); });
}
