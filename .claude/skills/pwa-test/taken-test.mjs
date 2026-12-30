// Test van het tabblad Taken met nepgegevens. Geen echte database, AI of login.
import { createRequire } from 'node:module'; import http from 'node:http'; import { readFileSync, existsSync } from 'node:fs'; import { join, extname } from 'node:path';
const require = createRequire(import.meta.url); const { chromium } = require('playwright-core');
const APP=process.cwd(), UIT=process.argv[2]||'.',DEEL=process.argv[3],POORT=8850+Number(DEEL||0);
const T={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png'};
http.createServer((q,r)=>{const p=join(APP,decodeURIComponent(new URL(q.url,'http://x').pathname).replace(/\/$/,'/index.html'));if(!existsSync(p)){r.writeHead(404);return r.end();}r.writeHead(200,{'content-type':T[extname(p)]||'text/plain'});r.end(readFileSync(p));}).listen(POORT);
const iso=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const dag=n=>{const d=new Date();d.setDate(d.getDate()+n);return iso(d)}; const op=(n,h)=>{const d=new Date();d.setDate(d.getDate()+n);d.setHours(h,0,0,0);return d.toISOString()};
let seq=0; const uuid=()=>`00000000-0000-4000-8000-${String(++seq).padStart(12,'0')}`;
const w=(titel,x={})=>({id:uuid(),project:'pwn',titel,waar:'',wie:'',bijlage_url:'',status:'backlog',deadline:null,notitie:'',begin_tijd:null,eind_tijd:null,herhaling:'eenmalig',taaktype:'taak',prioriteit:'belangrijk',belangrijk_vanaf:null,ritme_datum:null,mails:[],team_id:null,herinner_at:null,...x});
const n=(titel,x={})=>({id:uuid(),titel,notitie:'',prioriteit:'gepland',datum:null,tijd:null,klaar:false,stappen:[],kopen:'',volgorde:0,herinner_at:null,...x});
const vers=()=>({
 work_tasks:[w('Lekkende afsluiter melden',{prioriteit:'urgent'}),w('Meetronde lopen',{herhaling:'wekelijks',deadline:dag(0),begin_tijd:'09:00:00',prioriteit:null}),w('Rapport nakijken',{deadline:dag(-2)}),w('Filters bestellen',{deadline:dag(1),begin_tijd:'13:00:00'}),w('Handleiding bijwerken'),w('Kast opruimen <b>x</b>',{taaktype:'subtaak',prioriteit:null}),w('Oude subtaak met datum',{taaktype:'subtaak',prioriteit:null,belangrijk_vanaf:dag(5)}),w('Weekcontrole',{herhaling:'wekelijks',deadline:dag(3),prioriteit:null}),w('Offerte afwachten',{status:'wacht_op',wie:'Leverancier'})],
 work_items:[{id:uuid(),tekst:'Iets via Telegram over pomp 7',type:'tekst',categorie:'inbox',gesorteerd:false,herinner_at:null,created_at:op(0,1)},{id:uuid(),tekst:'Pakkingen',type:'tekst',categorie:'kopen',gesorteerd:false,herinner_at:null,created_at:op(0,1)}],
 nh_taken:[n('Schuur opruimen'),n('Cadeau regelen',{prioriteit:'doen'})], brain_dumps:[{id:1,tekst:'losse gedachte',status:'nieuw',categorie:null,created_at:op(0,1)},{id:2,tekst:'melk',status:'nieuw',categorie:'kopen',created_at:op(0,1)}],
 notities:[],werkplek_documents:[],work_docs:[],work_stops:[]});
let db, ai='ok', post=[], faal=null, agenda;
const AI={ 'pomp 3':{hoort:'werk',bestemming:'belangrijk',titel:'Pomp 3 controleren',datum:dag(1),tijd:'10:00'}, 'handschoenen':{hoort:'werk',bestemming:'kopen',titel:'Handschoenen'}, 'meterstand':{hoort:'werk',bestemming:'notitie',titel:'Meterstand'}, 'vaag':{hoort:'onbekend',bestemming:'belangrijk',titel:'Vaag'}, 'oma':{hoort:'prive',bestemming:'belangrijk',titel:'Oma bellen',datum:'',herinner:`${dag(2)}T10:00`}, 'telegram':{hoort:'werk',bestemming:'urgent',titel:'Pomp 7 nakijken'}, 'brood':{hoort:'prive',bestemming:'kopen',titel:'Brood'} };
function rest(req){ const u=new URL(req.url()),t=u.pathname.split('/').pop(),m=req.method(); if(faal===t+':'+m) return [500,{message:'nepfout'}]; let rows=db[t]||(db[t]=[]);
 const fs=[...u.searchParams].filter(([k])=>!['select','order','limit','or','on_conflict'].includes(k));
 const ok=r=>fs.every(([k,v])=>{const a=r[k]; if(v==='is.null')return a==null; if(v==='not.is.null')return a!=null; const [o,...x]=v.split('.');const val=x.join('.'); return o==='eq'?String(a)===val:o==='neq'?String(a)!==val:true;});
 if(m==='GET')return [200,rows.filter(ok)]; const b=m==='DELETE'?null:JSON.parse(req.postData()); post.push([m,t,b]);
 if(m==='POST'){const l=(Array.isArray(b)?b:[b]).map(x=>({id:t==='brain_dumps'?100+(++seq):uuid(),created_at:new Date().toISOString(),gesorteerd:false,status:t==='brain_dumps'?'nieuw':undefined,klaar:false,herhaling:'eenmalig',...x}));rows.push(...l);return [201,l];}
 const hit=rows.filter(ok); if(m==='PATCH'){hit.forEach(r=>Object.assign(r,b));return [200,hit];} db[t]=rows.filter(r=>!hit.includes(r)); return [200,hit]; }
let goed=0,fout=0; const eis=(c,m)=>{c?goed++:(fout++,console.log('  FOUT',m));};
const br=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
async function open(breed,q=''){ db=vers();post=[];ai='ok';faal=null;agenda={items:[{title:'Tandarts',allDay:false,start:op(0,16),end:op(0,17),calendar:'x'},{title:'Vakantie',allDay:true,start:dag(1),end:dag(10),calendar:'x'},{title:'Ver weg',allDay:false,start:op(30,10),end:op(30,11)}],errors:[],tot:op(90,0),afgekapt:false};
 const c=await br.newContext({viewport:{width:breed,height:breed<600?844:1000},serviceWorkers:'block'});const p=await c.newPage();p.setDefaultTimeout(5000);p.fouten=[];p.on('pageerror',e=>p.fouten.push(e.message));p.on('console',m=>{if(m.type()==='error'&&!/Failed to load|nepfout/.test(m.text()))p.fouten.push(m.text())});p.on('dialog',d=>d.accept());
 await p.route(/^https:\/\//,async r=>{const u=r.request().url();let s=200,b=[]; if(u.includes('/auth/v1/'))[s,b]=faal==='verlopen'?[400,{}]:[200,{access_token:'e30.e30.x',refresh_token:'r2',expires_at:4102444800,user:{id:'test'}}]; else if(faal==='verlopen')[s,b]=[401,{}]; else if(u.includes('/rest/v1/'))[s,b]=rest(r.request()); else if(u.includes('ai-proxy')){ if(ai==='uit')[s,b]=[500,{}]; else {const t=JSON.parse(r.request().postData()).messages[0].content.toLowerCase();const k=Object.keys(AI).find(k=>t.includes(k));b={content:[{type:'text',text:JSON.stringify(AI[k]||{bestemming:'inbox'})}]};}} else if(u.includes('werkhub-agenda'))b=agenda; else if(u.includes('werkhub-reminders'))b={settings:{task_telegram:true},subscriptions:1,failures:[]}; else if(u.includes('werkplek-ai')){const d=JSON.parse(r.request().postData());p.wav=d.audio.data.length;b={answer:'Pomp 3 controleren morgen om 10 uur'};} else if(u.includes('cdnjs'))return r.fulfill({status:200,contentType:'text/javascript',body:''});
  await r.fulfill({status:s,contentType:'application/json',body:JSON.stringify(b)});});
 const jwt='e30.'+Buffer.from(JSON.stringify({sub:'test',exp:4102444800})).toString('base64url')+'.x';
 await p.addInitScript(j=>{localStorage.setItem('werkhub_auth',JSON.stringify({access_token:j,refresh_token:'r',expires_at:4102444800,user:{id:'test'}}))},jwt);
 await p.goto('http://localhost:'+POORT+'/index.html'+q);await p.waitForTimeout(500);return p;}
const klaar=async(p,naam)=>{eis(!p.fouten.length,naam+' fouten: '+p.fouten.join('|'));await p.context().close();};
const zeg=async(p,t)=>{await p.fill('#invTekst',t);await p.click('#invStuur');await p.waitForTimeout(350);};
if(!DEEL||DEEL==='1'){try{
// 1 breedtes + foto's
for(const b of [360,390,820,1280]){const p=await open(b);const breedte=()=>p.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);eis(await breedte()<=1,b+' scroll vandaag');await p.screenshot({path:`${UIT}/vandaag-${b}.png`});await p.click('nav [data-tab=taken]');await p.waitForTimeout(300);eis(await breedte()<=1,b+' scroll taken');await p.screenshot({path:`${UIT}/taken-${b}.png`,fullPage:b===390});await klaar(p,'breed'+b);}
}catch(e){fout++;console.log('  KAPOT 1',e.message.split('\n').slice(0,6).join(' | '))}}
if(!DEEL||DEEL==='2'){try{
// 2 oude links
for(const [q,t] of [['?tab=dump','taken'],['?tab=projecten','taken'],['?tab=team','taken'],['?tab=kopen','docs'],['?tab=onzin','vandaag']]){const p=await open(390,q);eis(await p.isVisible('#tab-'+t),'link '+q);await klaar(p,q);}
{const p=await open(390,'?tab=projecten&datum='+dag(1));const x=await p.textContent('#takenLijst');eis(x.includes('Filters bestellen')&&!x.includes('Rapport'),'dagfilter');await p.click('[data-doe=dag-weg]');eis((await p.textContent('#takenLijst')).includes('Rapport'),'filter weg');await klaar(p,'dag');}
}catch(e){fout++;console.log('  KAPOT 2',e.message.split('\n').slice(0,6).join(' | '))}}
if(!DEEL||DEEL==='3'){try{
// 3 indeling
{const p=await open(390,'?tab=taken');const rood=await p.textContent('.rood'),blauw=await p.textContent('.blauw');eis(/Lekkende/.test(rood)&&/Meetronde/.test(rood)&&!/Rapport/.test(rood),'doen');eis(/Te laat/.test(blauw)&&/Morgen/.test(blauw)&&/Nog geen datum/.test(blauw)&&/Oude subtaak/.test(blauw),'gepland');await p.click('[data-tegel=rest]');eis((await p.textContent('.wit')).includes('<b>x</b>'),'escape');await p.click('[data-tegel=wacht]');eis((await p.textContent('.wit')).includes('Leverancier'),'wacht');
 // 4 invoer + undo + verplaats
 await zeg(p,'pomp 3 controleren morgen 10 uur');let r=db.work_tasks.at(-1);eis(r.titel==='Pomp 3 controleren'&&r.deadline===dag(1)&&r.begin_tijd==='10:00'&&r.prioriteit==='belangrijk','ai taak met tijd');eis((await p.textContent('#takenMelding')).includes('morgen om 10:00'),'melding');await p.screenshot({path:`${UIT}/melding.png`});
 const na=db.work_tasks.length;await p.click('[data-m=undo]');await p.waitForTimeout(300);eis(db.work_tasks.length===na-1,'undo weg');eis(await p.inputValue('#invTekst')==='pomp 3 controleren morgen 10 uur','tekst terug');
 await p.click('#invStuur');await p.waitForTimeout(350);await p.click('[data-m=plek]');await p.screenshot({path:`${UIT}/plek.png`});await p.click('.plekken [data-k=kopen]');await p.waitForTimeout(400);eis(db.work_tasks.length===na-1&&db.work_items.at(-1).categorie==='kopen','verplaats');await p.click('[data-m=undo]');await p.waitForTimeout(300);eis(!db.work_items.some(x=>/pomp 3/.test(x.tekst)),'undo na verplaats');
 await p.fill('#invTekst','');await zeg(p,'meterstand is 12');eis(db.werkplek_documents.length===1,'notitie');await p.click('[data-m=undo]');await p.waitForTimeout(200);eis(db.werkplek_documents[0].deleted===true,'notitie undo');await p.fill('#invTekst','');
 ai='uit';await zeg(p,'zonder ai');eis(db.work_items.at(-1).tekst==='zonder ai'&&db.work_items.at(-1).categorie==='inbox','ai uit -> sorteren');ai='ok';
 faal='work_tasks:POST';await zeg(p,'pomp 3 nog eens');eis(await p.inputValue('#invTekst')==='pomp 3 nog eens','tekst blijft bij fout');faal=null;await p.fill('#invTekst','');
 // telegram sorteren
 await p.locator('.ts',{hasText:'Telegram'}).locator('[data-doe=sorteer]').click();await p.waitForTimeout(400);eis(db.work_tasks.at(-1).titel==='Pomp 7 nakijken'&&db.work_items[0].gesorteerd,'telegram sorteren');await p.click('[data-m=undo]');await p.waitForTimeout(300);eis(!db.work_items[0].gesorteerd&&db.work_tasks.at(-1).titel!=='Pomp 7 nakijken','telegram undo');
 // afvinken
 await p.locator('.tk',{hasText:'Rapport'}).locator('.tk-vink').click();await p.waitForTimeout(450);eis(db.work_tasks.find(x=>x.titel==='Rapport nakijken').status==='klaar','vink');await p.click('.toast-actie');await p.waitForTimeout(300);eis(db.work_tasks.find(x=>x.titel==='Rapport nakijken').status==='backlog','vink undo');await klaar(p,'invoer');}
}catch(e){fout++;console.log('  KAPOT 3',e.message.split('\n').slice(0,6).join(' | '))}}
if(!DEEL||DEEL==='5'){try{
// 5 alles/prive/herinnering
{const p=await open(390,'?tab=taken');await p.click('#takenSchakel [data-s=alles]');await p.waitForTimeout(250);await zeg(p,'oma bellen, herinner me');let r=db.nh_taken.at(-1);eis(r.titel==='Oma bellen'&&r.herinner_at&&new Date(r.herinner_at).getHours()===10,'prive herinnering');await zeg(p,'vaag ding');eis(db.work_items.at(-1).tekst==='vaag ding','twijfel -> sorteren');await zeg(p,'brood halen');eis(db.brain_dumps.at(-1).categorie==='kopen','prive kopen');
 await p.click('#takenSchakel [data-s=prive]');await p.waitForTimeout(250);eis(!(await p.textContent('#takenLijst')).includes('Lekkende'),'prive zonder werk');eis(!await p.isVisible('#invMail'),'mail weg');await p.screenshot({path:`${UIT}/prive.png`,fullPage:true});await p.locator('.tk',{hasText:'Schuur'}).locator('.tk-open').click();await p.click('#plekRow [data-p=rest]');await p.click('#btnSaveTask');await p.waitForTimeout(300);eis(db.nh_taken[0].prioriteit==='rest','prive opslaan');
 await p.locator('.tk',{hasText:'Cadeau'}).locator('.tk-vink').click();await p.waitForTimeout(400);eis(db.nh_taken[1].klaar,'prive vink');
 await p.click('#takenSchakel [data-s=werk]');await p.click('#invHerinnerKnop');await p.fill('#invHerinner',`${dag(3)}T08:30`);await zeg(p,'meterstand opnemen');r=db.work_tasks.at(-1);eis(r.herinner_at&&new Date(r.herinner_at).getMinutes()===30,'herinner maakt taak');await klaar(p,'prive');}
}catch(e){fout++;console.log('  KAPOT 5',e.message.split('\n').slice(0,6).join(' | '))}}
if(!DEEL||DEEL==='6'){try{
// 6 taakscherm + plancheck
{const p=await open(390,'?tab=taken');await p.locator('.tk',{hasText:'Handleiding'}).locator('.tk-open').click();await p.waitForTimeout(200);await p.screenshot({path:`${UIT}/taak.png`});eis(!await p.isVisible('#fWaar'),'meer dicht');await p.fill('#fDeadline',dag(5));await p.waitForTimeout(500);eis((await p.textContent('#planCheck')).includes('Vakantie'),'meerdaags telt');await p.fill('#fDeadline',dag(20));await p.waitForTimeout(400);eis((await p.textContent('#planCheck')).includes('Nog niets'),'leeg');await p.fill('#fDeadline',dag(120));await p.waitForTimeout(400);eis(/niet alles/.test(await p.textContent('#planCheck')),'na 90');
 await p.click('#plekRow [data-p=rest]');eis(await p.inputValue('#fDeadline')==='','rest wist datum');await p.fill('#fDeadline',dag(4));eis(await p.locator('#plekRow .sel').getAttribute('data-p')==='gepland','datum maakt gepland');await p.click('#btnSaveTask');await p.waitForTimeout(300);let r=db.work_tasks.find(x=>x.titel==='Handleiding bijwerken');eis(r.deadline===dag(4)&&r.prioriteit==='belangrijk','opslaan');
 await p.locator('.tk',{hasText:'Oude subtaak'}).locator('.tk-open').click();await p.waitForTimeout(200);await p.click('#btnSaveTask');await p.waitForTimeout(300);r=db.work_tasks.find(x=>/Oude/.test(x.titel));eis(r.deadline===dag(5)&&r.taaktype==='taak'&&r.belangrijk_vanaf===null,'oude subtaak');
 await p.locator('.tk',{hasText:'Meetronde'}).locator('.tk-open').click();await p.waitForTimeout(200);await p.click('#btnSaveTask');await p.waitForTimeout(300);r=db.work_tasks.find(x=>x.titel==='Meetronde lopen');eis(r.herhaling==='wekelijks'&&r.prioriteit===null&&r.deadline===dag(0),'vast blijft vast');
 const l=db.work_tasks.length;await p.locator('.tk',{hasText:'Filters'}).locator('.tk-open').click();await p.waitForTimeout(200);await p.click('#btnWisTask');await p.waitForTimeout(300);eis(db.work_tasks.length===l-1,'wis');await p.click('.toast-actie');await p.waitForTimeout(300);eis(db.work_tasks.length===l,'wis undo');await klaar(p,'taak');}
}catch(e){fout++;console.log('  KAPOT 6',e.message.split('\n').slice(0,6).join(' | '))}}
if(!DEEL||DEEL==='7'){try{
// 7 agenda
{const p=await open(390);const x=await p.textContent('#agendaLijst');eis(/Tandarts/.test(x)&&/Vakantie/.test(x)&&!/Ver weg/.test(x),'2 dagen');await p.click('.ag-meer');await p.waitForTimeout(200);eis(!(await p.textContent('#agVerder')).includes('Ver weg'),'eerste 2 wk');await p.click('#agMeer');await p.click('#agMeer');eis((await p.textContent('#agVerder')).includes('Ver weg'),'verder');await p.fill('#agSpring',dag(30));eis((await p.textContent('#agDag')).includes('Ver weg'),'spring');await p.screenshot({path:`${UIT}/verder.png`});await p.click('.closex');
 await p.click('#vandaagSorteren');eis(await p.isVisible('#tab-taken'),'sorteerknop');await p.click('nav [data-tab=docs]');await p.waitForTimeout(250);eis((await p.textContent('#dumpKopenList')).includes('Pakkingen'),'kopen');await p.click('text=✓ Gekocht');await p.waitForTimeout(250);eis(db.work_items[1].gesorteerd,'gekocht');await klaar(p,'agenda');}
}catch(e){fout++;console.log('  KAPOT 7',e.message.split('\n').slice(0,6).join(' | '))}}
if(!DEEL||DEEL==='8'){try{
// 8 inspreken
{const p=await open(390,'?tab=taken');await p.click('#invMic');await p.waitForTimeout(1500);await p.screenshot({path:`${UIT}/opname.png`});await p.click('#invMic');await p.waitForTimeout(900);eis(p.wav>10000,'wav '+p.wav);eis(db.work_tasks.at(-1).titel==='Pomp 3 controleren','spraak -> taak');eis(await p.textContent('#invMic')==='🎤','mic terug');await klaar(p,'mic');}
}catch(e){fout++;console.log('  KAPOT 8',e.message.split('\n').slice(0,6).join(' | '))}}
if(!DEEL||DEEL==='9'){try{
// 9 foto
{const p=await open(390,'?tab=taken');await p.setInputFiles('#fotoInput',{name:'a.png',mimeType:'image/png',buffer:Buffer.from('x')});eis(await p.isVisible('#invStuur'),'stuur bij foto');await p.click('#invStuur');await p.waitForTimeout(350);eis(/notitie-fotos/.test(db.work_items.at(-1).foto_url)&&db.work_items.at(-1).tekst==='(foto)','foto');await klaar(p,'foto');}
}catch(e){fout++;console.log('  KAPOT 9',e.message.split('\n').slice(0,6).join(' | '))}}
if(!DEEL||DEEL==='4'){try{
// 4 niets kwijt (Checkie #59-#64)
{const p=await open(390,'?tab=taken');const aantal=()=>db.work_tasks.filter(x=>x.titel==='Pomp 7 nakijken').length;
 await p.locator('.ts',{hasText:'Telegram'}).locator('[data-doe=sorteer]').click();await p.waitForTimeout(400);
 faal='work_items:PATCH';await p.click('[data-m=undo]');await p.waitForTimeout(300);eis(aantal()===1,'#59 bericht terug mislukt: taak blijft');
 faal='work_tasks:DELETE';await p.click('[data-m=undo]');await p.waitForTimeout(300);eis(!db.work_items[0].gesorteerd&&aantal()===1,'#59 bericht eerst terug');
 faal=null;await p.click('[data-m=undo]');await p.waitForTimeout(300);eis(aantal()===0&&!db.work_items[0].gesorteerd,'#59 nog eens tikken werkt');
 await p.click('#takenSchakel [data-s=prive]');await p.waitForTimeout(200);
 faal='verlopen';await p.fill('#invTekst','oma bellen');await p.click('#invStuur');await p.waitForTimeout(500);eis(await p.isVisible('#loginGate')&&await p.inputValue('#invTekst')==='oma bellen','#60 tekst blijft bij uitloggen');
 faal=null;await p.fill('#fLoginEmail','a@b.nl');await p.fill('#fLoginPass','x');await p.click('#btnLogin');await p.waitForTimeout(500);eis(!await p.isVisible('#loginGate')&&await p.isVisible('#tab-taken'),'#60 zelfde tabblad');
 await p.reload();await p.waitForTimeout(500);await p.reload();await p.waitForTimeout(500);await p.click('nav [data-tab=taken]');eis(await p.inputValue('#invTekst')==='oma bellen'&&await p.locator('#takenSchakel .sel').getAttribute('data-s')==='prive','#60 #68 concept na twee keer herladen, zelfde schakelaar');
 await p.click('#invStuur');await p.waitForTimeout(400);eis(db.nh_taken.at(-1).titel==='Oma bellen'&&await p.evaluate(()=>localStorage.getItem('werkhubConcept'))===null,'#60 concept weg na opslaan');await klaar(p,'niets kwijt');}
{const p=await open(390,'?tab=taken');const t=db.work_tasks.find(x=>x.titel==='Meetronde lopen');const h=new Date();h.setHours(8,30,0,0);t.herinner_at=h.toISOString();await p.click('#takenSchakel [data-s=werk]');await p.waitForTimeout(250);
 await p.locator('.tk',{hasText:'Meetronde'}).locator('.tk-vink').click();await p.waitForTimeout(400);const w2=new Date(h);w2.setDate(w2.getDate()+7);eis(t.herinner_at===w2.toISOString()&&t.deadline===dag(7),'#61 herinnering schuift mee');await p.click('.toast-actie');await p.waitForTimeout(300);eis(t.herinner_at===h.toISOString(),'#61 ongedaan');
 await zeg(p,'pomp 3 morgen');await p.click('[data-m=plek]');await p.click('.plekken [data-k=subtaak]');await p.waitForTimeout(400);eis(!/morgen/.test(await p.textContent('#takenMelding')),'#64 geen datum bij Rest');
 await p.click('[data-m=plek]');await p.click('.plekken [data-k=belangrijk]');await p.waitForTimeout(400);await p.locator('.tk',{hasText:'Pomp 3'}).locator('.tk-open').click();await p.waitForTimeout(250);eis(!await p.isVisible('#takenMelding'),'#63 Ongedaan vervalt bij openen');await klaar(p,'vast');}
}catch(e){fout++;console.log('  KAPOT 4',e.message.split('\n').slice(0,6).join(' | '))}}
console.log(`${goed} goed, ${fout} fout`);await br.close();process.exit(fout?1:0);
