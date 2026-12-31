// ============ TAKEN (v56): invoer bovenaan, alles eronder in één lijst ============
// Vervangt de tabbladen Dump en PWN taken. Werk en privé komen uit aparte tabellen en worden
// hier alleen naast elkaar getoond. De schakelaar begint bij openen altijd op Werk.
let takenSoort = 'werk';
let taakData = {werk:[], prive:[], sorteren:[], kopen:[]};
let taakFouten = [];
let laadNr = 0;
let invoerFoto = null;      // File, of {url} na Ongedaan
let invoerViaSpraak = false, invoerBezig = false, opnameKwijt = null;
const $t = id => document.getElementById(id);

// ---- Laden ----
async function loadTaken(){
  const nr = ++laadNr, soort = takenSoort, host = $t('takenLijst');
  if(!host) return;
  if(!host.innerHTML.trim()) host.innerHTML = '<div class="empty-state">Laden…</div>';
  const fouten = [];
  const haal = (pad, wat) => sb(pad).then(r=>r||[]).catch(e=>{ fouten.push(`${wat} laden mislukt: ${e.message}`); return []; });
  const werk = soort !== 'prive', prive = soort !== 'werk';
  const [taken, items, nh, dumps] = await Promise.all([
    werk ? haal('work_tasks?project=eq.pwn&status=neq.klaar&order=deadline.asc.nullslast', 'Werktaken') : [],
    werk ? haal('work_items?gesorteerd=eq.false&categorie=neq.kopen&order=created_at.desc', 'Nog te sorteren') : [],
    prive ? haal('nh_taken?klaar=eq.false&order=datum.asc.nullslast,volgorde,created_at&limit=500', 'Privétaken') : [],
    prive ? haal('brain_dumps?status=neq.klaar&or=(categorie.is.null,categorie.eq.kopen)&select=id,tekst,foto_url,categorie,created_at&order=created_at.desc&limit=200', 'Privé-dump') : []
  ]);
  if(nr !== laadNr) return; // intussen opnieuw geladen of van schakelaar gewisseld
  takenOpId = Object.fromEntries(taken.map(t=>[t.id, t]));
  taakFouten = fouten;
  taakData = {werk:taken, prive:nh,
    sorteren:[...items.map(x=>({...x, bron:'werk'})), ...dumps.filter(x=>x.categorie !== 'kopen').map(x=>({...x, bron:'prive'}))],
    kopen: dumps.filter(x=>x.categorie === 'kopen')};
  tekenTaken();
  laadOutlook().then(outlookTeken);
  kijkAgendaStand(); // dit toestel weet dan of het een seintje moet geven
}
function loadProjecten(){ return loadTaken(); } // naam die taakscherm en Ongedaan gebruiken

function bakVan(t){
  if(t.status === 'wacht_op') return 'wacht';
  if(t.taaktype === 'subtaak') return subtaakGepland(t) ? 'gepland' : t.prioriteit === 'delegeren' ? 'doen' : 'rest';
  // Een vaste taak staat bij Vast, en op de dag zelf (of te laat) bij Doen.
  if(isVasteTaak(t)) return vandaagOfEerder(t) ? 'doen' : 'vast';
  return prioVan(t) === 'urgent' ? 'doen' : 'gepland';
}
function alleRegels(){
  const werk = taakData.werk.map(t=>({bron:'werk', id:t.id, titel:t.titel, bak:bakVan(t), datum:t.deadline || (t.taaktype==='subtaak' ? t.belangrijk_vanaf : '') || '',
    tijd:(t.begin_tijd||'').slice(0,5), vast:isVasteTaak(t), herhaling:t.herhaling, wie:t.wie, mail:!!t.mails?.length, herinner:t.herinner_at, outlookFout:outlookMislukt(t)}));
  const prive = taakData.prive.map(t=>({bron:'prive', id:t.id, titel:t.titel, bak:t.prioriteit || 'gepland', datum:t.datum||'', tijd:(t.tijd||'').slice(0,5), herinner:t.herinner_at}));
  return [...werk, ...prive].sort((a,b)=>(a.datum||'9999').localeCompare(b.datum||'9999') || (a.tijd||'99').localeCompare(b.tijd||'99'));
}

// ---- Tekenen ----
function regelHtml(r, metDatum){
  const meta = [];
  if(metDatum && r.datum && r.datum !== plusDagen(0)) meta.push(datumKortRelatief(r.datum));
  if(r.vast) meta.push('🔁');
  if(r.bak === 'wacht' && r.wie) meta.push(r.wie);
  if(r.mail) meta.push('📧');
  if(r.outlookFout) meta.push('⚠️ Outlook');
  if(r.herinner && new Date(r.herinner) > new Date()) meta.push(herinnerTekst(r.herinner));
  if(r.tijd) meta.push(r.tijd);
  if(r.bron === 'prive' && takenSoort === 'alles') meta.push('🏠');
  return `<div class="tk" data-bron="${r.bron}" data-id="${escapeHtml(r.id)}">
    <button type="button" class="tk-vink" data-doe="klaar" aria-label="Klaar: ${escapeHtml(r.titel)}"></button>
    <button type="button" class="tk-open" data-doe="open"><span>${escapeHtml(r.titel)}</span>${meta.length ? `<small>${escapeHtml(meta.join(' '))}</small>` : ''}</button>
    ${r.vast && r.bak === 'doen' ? '<button type="button" class="tk-verzet" data-doe="verzet" aria-label="Verzetten of overslaan">⏩</button>' : ''}
  </div>`;
}
const groepHtml = (regels, metDatum) => `<div class="tk-groep">${regels.map(r=>regelHtml(r, metDatum)).join('')}</div>`;
const LIJST_MAX = 8;

function geplandHtml(regels){
  const vandaag = plusDagen(0), alles = takenSectieOpen('gepland_alles');
  const toon = alles ? regels : regels.slice(0, LIJST_MAX);
  let html = '', vorige = null, groep = [];
  const sluit = ()=>{ if(groep.length) html += groepHtml(groep); groep = []; };
  for(const r of toon){
    if(r.datum !== vorige){
      sluit(); vorige = r.datum;
      const laat = r.datum && r.datum < vandaag;
      const kop = !r.datum ? 'Nog geen datum' : laat ? `Te laat · ${datumLang(r.datum)}` : r.datum === vandaag ? 'Vandaag' : r.datum === plusDagen(1) ? 'Morgen' : datumLang(r.datum);
      html += `<div class="tk-dag${laat ? ' laat' : ''}">${escapeHtml(kop)}</div>`;
    }
    groep.push(r);
  }
  sluit();
  if(regels.length > LIJST_MAX) html += `<button type="button" class="tk-meer" data-doe="gepland-alles">${alles ? 'Minder tonen' : `Nog ${regels.length - LIJST_MAX} tonen`}</button>`;
  return html;
}
function sorteerHtml(){
  if(!taakData.sorteren.length) return '';
  return `<section class="tk-blok geel"><h3>📥 Nog te sorteren<i>${taakData.sorteren.length}</i></h3>
    <div class="tk-groep">${taakData.sorteren.map(x=>`<div class="ts" data-bron="${x.bron}" data-id="${escapeHtml(x.id)}">
      <p>${escapeHtml(x.tekst || '(foto)')}${veiligeUrl(x.foto_url) ? ` <a href="${escapeHtml(x.foto_url)}" target="_blank" rel="noopener">📷 foto</a>` : ''}${x.herinner_at ? ` <small>${escapeHtml(herinnerTekst(x.herinner_at))}</small>` : ''}${x.bron==='prive' && takenSoort==='alles' ? ' <small>🏠</small>' : ''}</p>
      <div><button type="button" data-doe="sorteer">✨ Sorteer</button><button type="button" data-doe="kies">Zelf kiezen</button><button type="button" class="weg" data-doe="weg" aria-label="Weg ermee">✕</button></div>
    </div>`).join('')}</div></section>`;
}
function tekenTaken(){
  const host = $t('takenLijst');
  const dag = new URL(location.href).searchParams.get('datum');
  const dagFilter = DATUM_RE.test(dag || '') ? dag : '';
  const regels = alleRegels();
  let html = taakFouten.map(f=>`<div class="tk-fout" role="alert">⚠️ ${escapeHtml(f)}</div>`).join('');
  if(dagFilter){
    const opDag = regels.filter(r=>r.datum === dagFilter);
    host.innerHTML = html + `<section class="tk-blok blauw"><h3>📅 ${escapeHtml(datumLang(dagFilter))}<i>${opDag.length}</i></h3>
      ${opDag.length ? groepHtml(opDag) : '<p class="tk-leeg">Geen taken op deze dag.</p>'}
      <button type="button" class="tk-meer" data-doe="dag-weg">Alle taken tonen</button></section>`;
    return;
  }
  const in_ = bak => regels.filter(r=>r.bak === bak);
  const doen = in_('doen'), gepland = in_('gepland');
  html += sorteerHtml();
  html += `<section class="tk-blok rood"><h3>🔥 Doen<i>${doen.length}</i></h3>${doen.length ? groepHtml(doen, true) : '<p class="tk-leeg">Niks dat nu moet.</p>'}</section>`;
  html += `<section class="tk-blok blauw"><h3>📌 Gepland<i>${gepland.length}</i></h3>${gepland.length ? geplandHtml(gepland) : '<p class="tk-leeg">Niks gepland.</p>'}</section>`;
  const tegels = [['rest','🧩 Rest',in_('rest')]];
  if(takenSoort !== 'prive') tegels.push(['vast','🔁 Vast',in_('vast')], ['wacht','⏳ Wacht op',in_('wacht')]);
  if(takenSoort !== 'werk') tegels.push(['kopen','🛒 Kopen',taakData.kopen]);
  const open = tegels.find(([k])=>k === tegelOpen);
  html += `<div class="tk-tegels" style="--n:${tegels.length}">${tegels.map(([k,naam,lijst])=>`<button type="button" data-doe="tegel" data-tegel="${k}" aria-expanded="${k===tegelOpen}"><b>${lijst.length}</b>${naam}</button>`).join('')}</div>`;
  if(open){
    const [k, naam, lijst] = open;
    html += `<section class="tk-blok wit"><h3>${naam}<i>${lijst.length}</i></h3>${!lijst.length ? '<p class="tk-leeg">Leeg.</p>'
      : k === 'kopen' ? `<div class="tk-groep">${lijst.map(x=>`<div class="tk" data-bron="kopen" data-id="${escapeHtml(x.id)}"><button type="button" class="tk-vink" data-doe="klaar" aria-label="Gekocht"></button><span class="tk-open"><span>${escapeHtml(x.tekst||'')}</span></span></div>`).join('')}</div>`
      : groepHtml(lijst, true)}</section>`;
  }
  host.innerHTML = html;
}
let tegelOpen = '';

// ---- Klikken in de lijst ----
$t('takenLijst').addEventListener('click', async e=>{
  const knop = e.target.closest('[data-doe]');
  if(!knop) return;
  const doe = knop.dataset.doe, rij = knop.closest('[data-id]');
  if(doe === 'tegel'){
    tegelOpen = tegelOpen === knop.dataset.tegel ? '' : knop.dataset.tegel;
    tekenTaken();
    if(tegelOpen) $t('takenLijst').lastElementChild.scrollIntoView({behavior:'smooth', block:'nearest'});
    return;
  }
  if(doe === 'gepland-alles'){ onthoudTakenSectie('gepland_alles', !takenSectieOpen('gepland_alles')); tekenTaken(); return; }
  if(doe === 'dag-weg'){ const u = new URL(location.href); u.searchParams.delete('datum'); history.replaceState(null,'',u); tekenTaken(); return; }
  if(!rij) return;
  const {bron, id} = rij.dataset;
  // Zodra je iets met een taak doet, vervalt Ongedaan: anders wist die ook je nieuwe wijziging.
  if(['open','klaar','verzet'].includes(doe)) sluitMelding();
  if(['sorteer','kies','weg'].includes(doe)){
    const item = taakData.sorteren.find(x=>x.bron === bron && String(x.id) === id);
    if(!item) return;
    if(doe === 'kies'){ kiesPlek(item.tekst, item.bron, (keuze, soort)=>sorteerItem(item, {keuze, soort})); return; }
    knop.disabled = true;
    try{ doe === 'weg' ? await gooiWeg(item) : await sorteerItem(item); }
    catch(error){ toast('Mislukt: ' + error.message); }
    finally{ knop.disabled = false; }
    return;
  }
  if(doe === 'open'){
    if(knop.disabled) return;
    knop.disabled = true;
    try{ bron === 'prive' ? openPriveTaak(id) : await openTaskSheet(id); }
    catch(error){ toast('Openen mislukt: ' + error.message); }
    finally{ knop.disabled = false; }
  }
  else if(doe === 'verzet') verzetKies(id);
  else if(doe === 'klaar'){
    if(bron === 'werk') return vinkAf(id, knop);
    knop.disabled = true;
    try{ bron === 'prive' ? await vinkPriveAf(id, rij) : await priveGekocht(id, rij); }
    catch(error){ rij.classList.remove('weg'); knop.disabled = false; toast('Afvinken mislukt: ' + error.message); }
  }
});
const patchPrive = (id, body) => sb(`nh_taken?id=eq.${id}`, {method:'PATCH', body:JSON.stringify({...body, updated_at:new Date().toISOString()})});
async function vinkPriveAf(id, rij){
  const t = taakData.prive.find(x=>x.id === id);
  rij.classList.add('weg');
  await patchPrive(id, {klaar:true, klaar_op:new Date().toISOString()});
  toastActie(`✓ Klaar: ${t?.titel || ''}`, 'Ongedaan', async ()=>{ await patchPrive(id, {klaar:false, klaar_op:null}); loadTaken(); });
  setTimeout(loadTaken, 260);
}
async function priveGekocht(id, rij){
  rij.classList.add('weg');
  const zet = status => sb(`brain_dumps?id=eq.${id}`, {method:'PATCH', body:JSON.stringify({status})});
  await zet('klaar');
  toastActie('✓ Gekocht', 'Ongedaan', async ()=>{ await zet('nieuw'); loadTaken(); });
  setTimeout(loadTaken, 260);
}

// ---- Melding met Ongedaan en Verplaats ----
let meldTimer = null;
function sluitMelding(){ clearTimeout(meldTimer); $t('takenMelding').classList.add('hidden'); }
function toonMelding(res, inv, naUndo){
  const host = $t('takenMelding');
  let teruggezet = false;
  host.innerHTML = `<p>${escapeHtml(res.label)}: <b>${escapeHtml(res.titel)}</b>${res.detail ? `<br>${escapeHtml(res.detail)}` : ''}</p>
    <div><button type="button" data-m="undo">↩ Ongedaan</button><button type="button" data-m="plek">Verplaats</button><button type="button" class="sluit" data-m="dicht" aria-label="Sluiten">✕</button></div>`;
  host.classList.remove('hidden');
  clearTimeout(meldTimer);
  meldTimer = setTimeout(sluitMelding, 20000);
  host.querySelector('[data-m=dicht]').onclick = sluitMelding;
  host.querySelector('[data-m=undo]').onclick = async e=>{
    e.target.disabled = true; clearTimeout(meldTimer);
    // Eerst je tekst of bericht terug, dan pas de taak weg. Gaat het tweede mis, dan is er niets kwijt.
    try{
      if(!teruggezet){ await naUndo(); teruggezet = true; }
      await res.undo(); sluitMelding(); toast('Teruggezet');
    }
    catch(error){ e.target.disabled = false; toast('Ongedaan maken mislukt: ' + error.message); }
    ververs();
  };
  host.querySelector('[data-m=plek]').onclick = ()=>{
    clearTimeout(meldTimer);
    kiesPlek(inv.tekst, res.soort, async (keuze, soort)=>{
      if(keuze === res.keuze && soort === res.soort){ toast('Daar staat het al'); return; }
      // Eerst op de nieuwe plek zetten, dan pas de oude weghalen: er gaat nooit iets verloren.
      const nieuw = {...inv, keuze, soort};
      const r = await zetWeg(nieuw);
      try{ await res.undo(); }
      catch(error){ toast('Het staat nu op twee plekken; haal de oude zelf weg'); }
      toonMelding(r, nieuw, naUndo); ververs();
    });
  };
}
function ververs(){ loadTaken(); loadKopen(); }

function kiesPlek(tekst, soort, klaar){
  let gekozen = soort;
  openSheet(`<button class="closex" onclick="closeSheet()" aria-label="Sluiten">✕</button><h2>Waar hoort het?</h2>
    <p class="hintje">${escapeHtml(titelUit(tekst) || '(foto)')}</p>
    <div class="tk-schakel" id="plekSoort"><button type="button" data-s="werk">Werk</button><button type="button" data-s="prive">Privé</button></div>
    <div class="plekken">${BESTEMMINGEN.map(([k,l,u])=>`<button type="button" data-k="${k}"><b>${l}</b><small>${u}</small></button>`).join('')}</div>`);
  const host = $t('sheetHost');
  const zet = ()=>host.querySelectorAll('#plekSoort button').forEach(b=>{ b.classList.toggle('sel', b.dataset.s === gekozen); b.setAttribute('aria-pressed', b.dataset.s === gekozen); });
  zet();
  host.querySelectorAll('#plekSoort button').forEach(b=>b.onclick = ()=>{ gekozen = b.dataset.s; zet(); });
  host.querySelectorAll('.plekken button').forEach(b=>b.onclick = async ()=>{
    host.querySelectorAll('button').forEach(x=>x.disabled = true);
    try{ await klaar(b.dataset.k, gekozen); closeSheet(); }
    catch(error){ host.querySelectorAll('button').forEach(x=>x.disabled = false); toast('Mislukt: ' + error.message); }
  });
}

// ---- Nog te sorteren ----
async function boekItem(item, verwerkt){
  if(item.bron === 'werk') await sb(`work_items?id=eq.${item.id}`, {method:'PATCH', body:JSON.stringify(verwerkt ? {gesorteerd:true, verwerkt_als:verwerkt} : {gesorteerd:false, verwerkt_als:item.verwerkt_als||null})});
  else await sb(`brain_dumps?id=eq.${item.id}`, {method:'PATCH', body:JSON.stringify({status: verwerkt ? 'klaar' : 'nieuw'})});
}
async function gooiWeg(item){
  // Wist niks: het item blijft in de database, alleen verborgen.
  if(item.bron === 'werk') await sb(`work_items?id=eq.${item.id}`, {method:'PATCH', body:JSON.stringify({gesorteerd:true})});
  else await boekItem(item, 'weg');
  toastActie('Weg ermee', 'Ongedaan', async ()=>{ await boekItem(item, null); loadTaken(); });
  loadTaken();
}
async function sorteerItem(item, zelf){
  let v = {};
  if(item.tekst && item.tekst !== '(foto)'){
    try{ v = await aiVoorstel(item.tekst, zelf ? 8000 : 25000); }
    catch(error){ if(!zelf){ toast('AI is niet bereikbaar; kies zelf'); v = {keuze:'inbox'}; } }
  }else v = {keuze:'inbox'};
  const soort = zelf?.soort || (takenSoort === 'alles' ? v.hoort || item.bron : takenSoort);
  const keuze = zelf?.keuze || v.keuze;
  if(keuze === 'inbox' && (!zelf || soort === item.bron)){
    if(zelf) toast('Blijft in Nog te sorteren');
    else kiesPlek(item.tekst, item.bron, (k, s)=>sorteerItem(item, {keuze:k, soort:s}));
    return;
  }
  const oud = item.herinner_at && new Date(item.herinner_at) > new Date() ? item.herinner_at : null;
  const inv = {...v, soort, keuze, tekst:item.tekst || '', foto_url:item.foto_url, type:item.type, herinner: oud || v.herinner || null};
  const res = await zetWeg(inv);
  try{ await boekItem(item, {urgent:'taak', belangrijk:'taak', subtaak:'subtaak', kopen:'kopen', notitie:'notitie', inbox:'inbox'}[res.keuze]); }
  catch(error){ await res.undo().catch(()=>{}); throw error; }
  toonMelding(res, inv, ()=>boekItem(item, null));
  ververs();
}

// ---- Invoerbalk ----
function toonInvoer(){
  const tekst = $t('invTekst').value.trim(), opname = !!inspreekStop;
  $t('invMic').classList.toggle('hidden', !!tekst && !opname);
  $t('invStuur').classList.toggle('hidden', !tekst && !invoerFoto);
  $t('invStuur').disabled = invoerBezig || opname;
  $t('invMic').disabled = invoerBezig || !!gesprekLoopt; // er is maar één microfoon
  $t('invTekst').readOnly = invoerBezig || opname;
  $t('invMail').classList.toggle('hidden', takenSoort === 'prive');
  $t('invFotoChip').classList.toggle('hidden', !invoerFoto);
  for(const [knop, soort, naam] of [['btnTaakWerk','werk','Werktaak'],['btnTaakPrive','prive','Privétaak']]){
    $t(knop).classList.toggle('hidden', takenSoort !== soort && takenSoort !== 'alles');
    $t(knop).textContent = takenSoort === 'alles' ? `➕ ${naam}` : '➕ Taak maken';
    $t(knop).disabled = invoerBezig || opname;
  }
  $t('btnGesprek').disabled = invoerBezig || opname || !!gesprekLoopt;
  $t('invTekst').style.height = 'auto';
  $t('invTekst').style.height = Math.min($t('invTekst').scrollHeight, 160) + 'px';
}
// Concept op dit toestel: overleeft uitloggen, herladen en een app die iOS op de achtergrond sluit.
function bewaarConcept(){
  try{
    const tekst = $t('invTekst').value;
    if(tekst.trim()) localStorage.setItem('werkhubConcept', JSON.stringify({tekst, herinner:$t('invHerinner').value, soort:takenSoort}));
    else localStorage.removeItem('werkhubConcept');
  }catch(e){ /* opslag vol of uit: dan alleen in het scherm */ }
}
function herstelConcept(){
  try{
    const c = JSON.parse(localStorage.getItem('werkhubConcept') || 'null');
    if(!c?.tekst || $t('invTekst').value) return;
    // Zelfde schakelaar als toen, anders gaat een privétekst straks naar werk.
    if(['werk','prive','alles'].includes(c.soort) && c.soort !== takenSoort) zetSoort(c.soort);
    $t('invTekst').value = c.tekst;
    if(c.herinner){ $t('invHerinner').value = c.herinner; $t('invHerinnerRij').classList.remove('hidden'); }
    // zetSoort() ruimde het concept net op, want het vak was toen nog leeg: opnieuw bewaren.
    bewaarConcept();
    invStatus('Dit stond er nog. Tik op ➤ om het op te slaan.');
    toonInvoer();
  }catch(e){ /* kapot concept negeren */ }
}
function invStatus(tekst, actie){
  const host = $t('invStatus');
  host.textContent = tekst || '';
  if(actie){ const b = document.createElement('button'); b.type = 'button'; b.textContent = actie[0]; b.onclick = actie[1]; host.append(' ', b); }
}
function zetSoort(soort){
  takenSoort = soort;
  document.querySelectorAll('#takenSchakel button').forEach(b=>{ b.classList.toggle('sel', b.dataset.s === soort); b.setAttribute('aria-pressed', b.dataset.s === soort); });
  tegelOpen = '';
  bewaarConcept(); toonInvoer();
  $t('takenLijst').innerHTML = '';
  loadTaken();
}
// Zelf een taak maken, zonder AI. Wat al in de invoerbalk staat gaat mee, en blijft daar staan tot
// de taak echt is opgeslagen.
function taakUitInvoer(){
  const tekst = $t('invTekst').value.trim(), herinner = $t('invHerinner').value, foto = invoerFoto, titel = titelUit(tekst);
  return {
    titel, notitie: tekst !== titel ? tekst : '', foto,
    herinner_at: herinner ? new Date(herinner).toISOString() : null,
    klaar(){
      if($t('invTekst').value.trim() === tekst) $t('invTekst').value = '';
      if($t('invHerinner').value === herinner){ $t('invHerinner').value = ''; $t('invHerinnerRij').classList.add('hidden'); }
      if(invoerFoto === foto) invoerFoto = null;
      invoerViaSpraak = false; invStatus(''); bewaarConcept(); toonInvoer();
    }
  };
}
async function verstuurInvoer(){
  const tekst = $t('invTekst').value.trim(), foto = invoerFoto;
  if(invoerBezig || (!tekst && !foto)) return;
  const herinnerVeld = $t('invHerinner').value;
  if(herinnerVeld && new Date(herinnerVeld).getTime() <= Date.now()){ invStatus('Kies een herinnering in de toekomst.'); return; }
  const start = takenSoort;
  bewaarConcept();
  invoerBezig = true; sluitMelding(); toonInvoer(); invStatus('✨ Ik zet het op de goede plek…');
  try{
    let v = {keuze:'inbox'}, opmerking = '';
    if(tekst) try{ v = await aiVoorstel(tekst); }catch(error){ opmerking = 'AI is niet bereikbaar, dus het staat in Nog te sorteren.'; }
    let foto_url = null;
    if(foto){
      foto_url = await fotoAdres(foto); // bij een fout hierna niet nog eens uploaden
    }
    let soort = start, keuze = v.keuze;
    if(start === 'alles'){ soort = v.hoort || 'werk'; if(!v.hoort) keuze = 'inbox'; }
    const inv = {...v, soort, keuze, tekst, foto_url, herinner: herinnerVeld ? new Date(herinnerVeld).toISOString() : v.herinner || null,
      type: foto ? 'foto' : invoerViaSpraak ? 'spraak' : /https?:\/\/\S+/i.test(tekst) ? 'link' : 'tekst'};
    const res = await zetWeg(inv);
    const fotoWas = invoerFoto;
    $t('invTekst').value = ''; $t('invHerinner').value = ''; $t('invHerinnerRij').classList.add('hidden');
    invoerFoto = null; invoerViaSpraak = false; bewaarConcept();
    invStatus(opmerking);
    toonMelding(res, inv, async ()=>{
      const veld = $t('invTekst');
      veld.value = [tekst, veld.value.trim()].filter(Boolean).join('\n');
      if(!invoerFoto) invoerFoto = fotoWas;
      if(herinnerVeld){ $t('invHerinner').value = herinnerVeld; $t('invHerinnerRij').classList.remove('hidden'); }
      bewaarConcept(); toonInvoer();
    });
    if(navigator.vibrate) navigator.vibrate(15);
    ververs();
  }catch(error){ invStatus('Niet opgeslagen: ' + error.message + ' Je tekst staat er nog.'); }
  finally{ invoerBezig = false; toonInvoer(); }
}
async function schrijfUit(samples){
  invoerBezig = true; toonInvoer(); invStatus('✍️ Uitschrijven…');
  let tekst = '';
  try{ tekst = await inspreekUitschrijven(samples); opnameKwijt = null; }
  catch(error){
    opnameKwijt = samples;
    invStatus(error.message, ['Opnieuw proberen', ()=>schrijfUit(opnameKwijt)]);
  }finally{ invoerBezig = false; toonInvoer(); }
  if(!tekst) return;
  const veld = $t('invTekst');
  veld.value = [veld.value.trim(), tekst].filter(Boolean).join(' ');
  invoerViaSpraak = true;
  await verstuurInvoer();
}
async function spreekIn(){
  if(inspreekStop){ inspreekStop(); return; }
  if(invoerBezig || gesprekLoopt || gesprekBezig || !inspreekAkkoord()) return;
  const knop = $t('invMic');
  knop.disabled = true;
  // Anders loopt de opname door achter het taakscherm en heb je straks twee taken.
  $t('btnTaakWerk').disabled = $t('btnTaakPrive').disabled = $t('btnGesprek').disabled = true;
  try{
    const opname = inspreekOpnemen(s=>{
      knop.disabled = false; knop.classList.add('rec'); knop.textContent = '■'; knop.setAttribute('aria-label', 'Stop opname');
      invStatus(`🔴 ${Math.floor(s/60)}:${String(s%60).padStart(2,'0')} Tik op ■ als je klaar bent (max 2 minuten).`);
      $t('invTekst').readOnly = true; $t('invStuur').disabled = true;
    });
    const r = await opname;
    if(r.seconden < .6){ invStatus('Opname te kort.'); return; }
    knop.classList.remove('rec'); knop.textContent = '🎤';
    await schrijfUit(r.samples);
  }catch(error){ invStatus(error.message || String(error)); }
  finally{ knop.classList.remove('rec'); knop.textContent = '🎤'; knop.setAttribute('aria-label', 'Inspreken'); knop.disabled = false; toonInvoer(); }
}

document.querySelectorAll('#takenSchakel button').forEach(b=>b.addEventListener('click', ()=>{ if(!invoerBezig && !inspreekStop) zetSoort(b.dataset.s); }));
$t('invTekst').addEventListener('input', ()=>{ if(!$t('invTekst').value) invoerViaSpraak = false; bewaarConcept(); toonInvoer(); });
$t('invHerinner').addEventListener('change', bewaarConcept);
$t('invTekst').addEventListener('keydown', e=>{ if(e.key === 'Enter' && !e.shiftKey && !e.isComposing){ e.preventDefault(); verstuurInvoer(); } });
$t('invStuur').addEventListener('click', verstuurInvoer);
$t('invMic').addEventListener('click', spreekIn);
$t('invFoto').addEventListener('click', ()=>$t('fotoInput').click());
$t('fotoInput').addEventListener('change', e=>{
  if(e.target.files[0]){ invoerFoto = e.target.files[0]; invStatus('Foto erbij. Typ wat het is, of tik op ➤.'); }
  e.target.value = ''; toonInvoer();
});
$t('invFotoChip').addEventListener('click', ()=>{ invoerFoto = null; invStatus(''); toonInvoer(); });
$t('invLink').addEventListener('click', async ()=>{
  const veld = $t('invTekst');
  let link = '';
  try{ link = (await navigator.clipboard.readText()).trim(); }catch(e){ /* geen toegang tot het klembord: zelf plakken */ }
  if(/^https?:\/\/\S+$/i.test(link) && !veld.value.includes(link)) veld.value = [veld.value.trim(), link].filter(Boolean).join(' ');
  else invStatus('Plak je link in het vak.');
  veld.focus(); bewaarConcept(); toonInvoer();
});
$t('btnTaakWerk').addEventListener('click', ()=>openTaskSheet(null, {start:taakUitInvoer()}).catch(e=>toast(e.message)));
$t('btnTaakPrive').addEventListener('click', ()=>openPriveTaak(null, taakUitInvoer()));
$t('invMail').addEventListener('click', ()=>openTaskSheet(null, {metMail:true}).catch(e=>toast(e.message)));
$t('invHerinnerKnop').addEventListener('click', ()=>{
  const dicht = $t('invHerinnerRij').classList.toggle('hidden');
  if(dicht) $t('invHerinner').value = ''; else $t('invHerinner').focus();
});
