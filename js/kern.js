// ============ CONFIG ============
const AI_MODEL = 'claude-haiku-5-5';        // ~10x goedkoper dan 4.5; denkt eerst na, zie aiTekst()
// Haiku 5.5 denkt standaard eerst na, en dat denken telt mee in max_tokens.
// effort 'low' houdt dat kort bij simpele klusjes zoals velden uit een notitie halen.
const AI_OPTS = { effort: 'low' };
const AI_SCAN_MODEL = 'claude-sonnet-5';   // leest bonnen/offertes uit, heeft beeld + pdf nodig

function getAiKey(){ return localStorage.getItem('werkhub_ai_key') || ''; }
function setAiKey(k){ localStorage.setItem('werkhub_ai_key', k.trim()); }

// AI-calls lopen via de Supabase-proxy; die houdt de Anthropic-key server-side,
// zodat hij niet in deze (publieke) HTML hoeft te staan en op elk toestel werkt.
// Staat er lokaal toch een key, dan is dat de noodoplossing als de proxy plat ligt.
const AI_PROXY = `${SB_URL}/functions/v1/ai-proxy`;

async function aiMessages(body){
  let proxyFout = '';
  try{
    // Met je eigen login (v55): de proxy laat alleen Remy erdoor, niet meer iedereen met de publieke sleutel.
    if(!await requireAuth()) throw new Error('log opnieuw in');
    const res = await fetch(AI_PROXY, {
      method:'POST',
      headers:{ 'content-type':'application/json', 'apikey': SB_KEY, 'Authorization': `Bearer ${getAccessToken()}` },
      body: JSON.stringify(body)
    });
    if(res.ok) return await res.json();
    proxyFout = res.status + ' ' + (await res.text().catch(()=> '')).slice(0,120);
  }catch(e){
    proxyFout = String(e.message || e);
  }
  const key = getAiKey();
  if(!key) throw new Error('AI-proxy: ' + proxyFout);
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method:'POST',
    headers:{
      'content-type':'application/json',
      'x-api-key': key,
      'anthropic-version':'2023-06-01',
      'anthropic-dangerous-direct-browser-access':'true'
    },
    body: JSON.stringify(body)
  });
  if(!res.ok) throw new Error(res.status + ' ' + (await res.text().catch(()=> '')).slice(0,120));
  return await res.json();
}

// Een antwoord kan beginnen met een thinking-blok; content[0] is dan geen tekst.
// Pak dus altijd alle text-blokken bij elkaar.
function aiTekst(data){
  return (data?.content || []).filter(c => c.type === 'text').map(c => c.text).join('').trim();
}

// ============ AUTH ============
// Alleen ingelogde gebruikers (Supabase Auth) mogen data lezen/schrijven — zie RLS-policies.
// Sessie (access/refresh token) staat lokaal op dit toestel, niet in de broncode.
// Eén login voor WerkHub, AI Hub en iPad Werkplek (8 dec 2026). Alle drie draaien op
// remyster.github.io en loggen in op hetzelfde account; de AI Hub bewaart zijn login als
// hub_sessie_v1.B. Lezen pakt de nieuwste van de twee, schrijven gaat naar allebei.
// Nodig omdat Supabase refresh-tokens roteert: een oud token verversen faalt zodra een
// andere app al ververst heeft.
const HUB_SESSIE_KEY = 'hub_sessie_v1';
function jwtGebruiker(token){
  try{ const p = JSON.parse(atob(String(token).split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))); return p && p.sub ? { id:p.sub, email:p.email || '' } : null; }catch(e){ return null; }
}
function hubSessieLees(){
  try{
    const b = (JSON.parse(localStorage.getItem(HUB_SESSIE_KEY) || '{}') || {}).B;
    if(!b || typeof b.access_token !== 'string' || typeof b.refresh_token !== 'string') return null;
    const vervalt = Math.floor(((b.verloopt || 0) + 60*1000) / 1000);
    return { access_token:b.access_token, refresh_token:b.refresh_token, token_type:'bearer', expires_at:vervalt,
      expires_in:Math.max(0, vervalt - Math.floor(Date.now()/1000)), user: b.user || jwtGebruiker(b.access_token) };
  }catch(e){ return null; }
}
function getAuthSession(){
  let eigen = null;
  try{ eigen = JSON.parse(localStorage.getItem('werkhub_auth') || 'null'); }catch(e){ eigen = null; }
  const hub = hubSessieLees();
  if(hub && hub.expires_at * 1000 > Date.now() + 30*1000 && (!eigen || ((hub.expires_at || 0) > (eigen.expires_at || 0) && hub.refresh_token !== eigen.refresh_token))){
    const eigenId = eigen && (eigen.user?.id || jwtGebruiker(eigen.access_token)?.id);
    if(!eigenId || !hub.user || hub.user.id === eigenId){
      try{ localStorage.setItem('werkhub_auth', JSON.stringify(hub)); }catch(e){}
      return hub;
    }
  }
  return eigen;
}
function setAuthSession(session, overal){
  if(session){
    localStorage.setItem('werkhub_auth', JSON.stringify(session));
    // Doorgeven aan de AI Hub (alleen als het hetzelfde account is).
    try{
      const alles = JSON.parse(localStorage.getItem(HUB_SESSIE_KEY) || '{}') || {};
      const user = session.user?.id ? { id:session.user.id, email:session.user.email || '' } : jwtGebruiker(session.access_token);
      const huidigId = alles.B && (alles.B.user?.id || jwtGebruiker(alles.B.access_token)?.id);
      if(!huidigId || !user || huidigId === user.id){
        const vervalt = session.expires_at ? session.expires_at * 1000 : Date.now() + (session.expires_in || 3600) * 1000;
        alles.B = { access_token:session.access_token, refresh_token:session.refresh_token, verloopt:vervalt - 60*1000, user };
        localStorage.setItem(HUB_SESSIE_KEY, JSON.stringify(alles));
      }
    }catch(e){}
  } else {
    localStorage.removeItem('werkhub_auth');
    // Bij echt uitloggen gaat de AI Hub mee, anders zou hij je meteen weer inloggen.
    if(overal){
      try{
        const alles = JSON.parse(localStorage.getItem(HUB_SESSIE_KEY) || '{}') || {};
        delete alles.B; localStorage.setItem(HUB_SESSIE_KEY, JSON.stringify(alles));
      }catch(e){}
    }
  }
}
function getAccessToken(){
  const s = getAuthSession();
  return s ? s.access_token : null;
}

async function authLogin(email, password){
  const controller = new AbortController();
  const timeout = setTimeout(()=>controller.abort(), 15000);
  try{
    const res = await fetch(`${SB_URL}/auth/v1/token?grant_type=password`, {
      method:'POST',
      headers:{ 'apikey': SB_KEY, 'Content-Type':'application/json' },
      body: JSON.stringify({ email, password }),
      signal: controller.signal
    });
    const data = await res.json();
    if(!res.ok) throw new Error(data.error_description || data.msg || 'Inloggen mislukt');
    try{ setAuthSession(data); }
    catch(error){ throw new Error('Deze browser kan de login niet bewaren. Controleer of websiteopslag is toegestaan.'); }
    return data;
  }catch(error){
    if(controller.signal.aborted) throw new Error('Inloggen duurt te lang. Controleer je internetverbinding en probeer opnieuw.');
    if(error instanceof TypeError) throw new Error('Geen verbinding met de loginserver. Controleer internet, VPN of een browserblokkering.');
    throw error;
  }finally{
    clearTimeout(timeout);
  }
}

async function authRefresh(){
  const s = getAuthSession();
  if(!s || !s.refresh_token) return null;
  const res = await fetch(`${SB_URL}/auth/v1/token?grant_type=refresh_token`, {
    method:'POST',
    headers:{ 'apikey': SB_KEY, 'Content-Type':'application/json' },
    body: JSON.stringify({ refresh_token: s.refresh_token })
  });
  if(!res.ok){
    // Heeft de AI Hub of de Werkplek net ververst? Dan is die login nog goed.
    const nu = getAuthSession();
    if(nu && nu.refresh_token !== s.refresh_token && nu.expires_at * 1000 > Date.now()) return nu;
    setAuthSession(null);
    return null;
  }
  const data = await res.json();
  setAuthSession(data);
  return data;
}

async function authLogout(){
  if(gesprek && !confirm('Je hebt nog een opname die niet is bewaard. Uitloggen gooit hem weg. Toch uitloggen?')) return;
  if(!gesprek && await gesprekKv(false, s=>s.get('gesprek')).catch(()=>null)){ toast('Er staat een opname open in een ander venster. Rond die eerst af.'); return; }
  await gesprekLeeg();
  try{ localStorage.removeItem('werkhubConcept'); }catch(e){}
  setAuthSession(null, true);
  location.reload();
}

async function requireAuth(){
  let token = getAccessToken();
  if(!token) return false;
  // token 1 uur geldig; ververs 'm zodra hij korter dan 5 min mee kan.
  const s = getAuthSession();
  if(s && s.expires_at && (s.expires_at * 1000 - Date.now() < 5*60*1000)){
    const refreshed = await authRefresh();
    if(!refreshed) return false;
  }
  return true;
}

// ============ SUPABASE REST HELPER ============
async function sb(path, opts={}){
  const token = getAccessToken() || SB_KEY;
  const res = await fetch(`${SB_URL}/rest/v1/${path}`, {
    ...opts,
    headers:{
      'apikey': SB_KEY,
      'Authorization': `Bearer ${token}`,
      'Content-Type':'application/json',
      'Prefer': opts.prefer || 'return=representation',
      ...(opts.headers||{})
    }
  });
  if(res.status === 401){
    // Eerst verversen en één keer opnieuw proberen; pas dan dit apparaat uitloggen
    // (alleen WerkHub, niet de AI Hub: die kan nog een geldige login hebben).
    if(!opts._opnieuw && await authRefresh()) return sb(path, { ...opts, _opnieuw:true });
    // Niet herladen: getypte tekst, foto en opname moeten blijven staan tot je weer ingelogd bent.
    setAuthSession(null); toonLogin();
    throw new Error('Je was uitgelogd. Log in en probeer het nog eens.');
  }
  if(!res.ok){
    const bodyText = await res.text();
    console.error('sb error', path, bodyText);
    let msg = 'Supabase-fout';
    try{ const j = JSON.parse(bodyText); if(j && j.message) msg = j.message; }catch(_){}
    throw new Error(msg);
  }
  // Taak gemaakt, veranderd of weg: de Google-agenda en Outlook gaan mee (js/outlook.js).
  if(opts.method && opts.method !== 'GET' && path.startsWith('work_tasks')) { agendaStraks(); outlookMerk(); }
  const txt = await res.text();
  return txt ? JSON.parse(txt) : null;
}

// De foto uit de invoerbalk: het adres blijft aan de foto hangen, zodat opnieuw proberen hem niet nog eens uploadt.
async function fotoAdres(foto){
  if(!foto.url) foto.url = await uploadFoto(foto);
  return foto.url;
}
// Foto-adres onder een privénotitie. Past het niet (de database neemt 4000 tekens), dan niets afkappen maar het zeggen.
function metFoto(notitie, url){
  const uit = [notitie, url ? `Foto: ${url}` : ''].filter(Boolean).join('\n');
  if(uit.length > 4000) throw new Error(`De tekst is ${uit.length - 4000} tekens te lang${url ? ' om de foto erbij te bewaren' : ''}. Maak hem iets korter.`);
  return uit;
}
async function uploadFoto(file){
  if(!await requireAuth()){ toonLogin(); throw new Error('Je was uitgelogd. Log in en probeer het nog eens.'); }
  const path = `werkhub/${Date.now()}_${file.name.replace(/[^a-zA-Z0-9.]/g,'_')}`;
  const res = await fetch(`${SB_URL}/storage/v1/object/notitie-fotos/${path}`, {
    method:'POST',
    headers:{ 'apikey': SB_KEY, 'Authorization': `Bearer ${getAccessToken() || SB_KEY}`, 'Content-Type': file.type },
    body:file
  });
  if(!res.ok) throw new Error('upload mislukt');
  return `${SB_URL}/storage/v1/object/public/notitie-fotos/${path}`;
}

// Melding met knop (bijv. Ongedaan), blijft 6 seconden staan.
let toastActieTimer = null;
function toastActie(msg, label, actie){
  const t = document.getElementById('toast');
  t.textContent = '';
  const tekst = document.createElement('span'); tekst.textContent = msg;
  const knop = document.createElement('button'); knop.type = 'button'; knop.className = 'toast-actie'; knop.textContent = label;
  knop.addEventListener('click', async ()=>{ t.classList.remove('show'); try{ await actie(); }catch(e){ toast('Mislukt: '+e.message); } });
  t.append(tekst, knop); t.classList.add('show');
  clearTimeout(toastActieTimer);
  toastActieTimer = setTimeout(()=>t.classList.remove('show'), 6000);
}
function toast(msg){
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastActieTimer); // anders haalt een oude melding straks de knop Ongedaan weg
  toastActieTimer = setTimeout(()=>t.classList.remove('show'), 1800);
}

// ============ TABS ============
const tabs = ['vandaag','taken','docs','ritten'];
// Oude links uit Telegram, mail en pushmeldingen blijven werken.
const OUDE_TABS = {dump:'taken', projecten:'taken', pwn:'taken', team:'taken', kopen:'docs'};
document.querySelectorAll('nav.tabs button').forEach(btn=>{
  btn.addEventListener('click', ()=>switchTab(btn.dataset.tab));
});
function switchTab(naam){
  const name = OUDE_TABS[naam] || naam;
  if(!tabs.includes(name)) return;
  tabs.forEach(t=>{
    document.getElementById('tab-'+t).classList.toggle('hidden', t!==name);
  });
  document.querySelectorAll('nav.tabs button').forEach(b=>b.classList.toggle('active', b.dataset.tab===name));
  if(name!=='taken') sluitMelding();
  if(name==='vandaag') loadVandaag();
  if(name==='taken') loadTaken();
  if(name==='docs'){ loadKopen(); loadDocs(); }
  if(name==='ritten') loadRitten();
}

// ============ SHEET (bottom modal) ============
function openSheet(html){
  const host = document.getElementById('sheetHost');
  host.innerHTML = `<div class="sheet-bg" id="sheetBg"><div class="sheet">${html}</div></div>`;
  document.getElementById('sheetBg').addEventListener('click', e=>{ if(e.target.id==='sheetBg') closeSheet(); });
}
function closeSheet(){ document.getElementById('sheetHost').innerHTML=''; gesprekTeken(); } // een lopende opname blijft bovenaan staan
