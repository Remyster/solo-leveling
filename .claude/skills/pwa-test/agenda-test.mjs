// Test van de Google-agenda (v59) zonder echte Google, server of database.
// Draaien (map met @electric-sql/pglite): node agenda-test.mjs <map van WerkHub>
import { readFileSync } from 'node:fs'; import vm from 'node:vm'; import { randomUUID, webcrypto } from 'node:crypto'; import { createRequire } from 'node:module'; import { pathToFileURL } from 'node:url';
const APP = process.argv[2] || process.cwd();
const { PGlite } = await import(pathToFileURL(createRequire(process.cwd()+'/x.js').resolve('@electric-sql/pglite')).href);
let goed=0, fout=0; const eis=(c,m)=>{c?goed++:(fout++,console.log('  FOUT',m));};
const ik='11111111-1111-4111-8111-111111111111', db=new PGlite(), q=async(s,p)=>(await db.query(s,p)).rows;
await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
create table work_tasks(id uuid primary key default gen_random_uuid(), project text default 'pwn', titel text, waar text default '', notitie text default '', status text default 'backlog', deadline date, begin_tijd time, eind_tijd time, herhaling text default 'eenmalig', team_id uuid);
create table work_reminder_settings(user_id uuid primary key, outlook_aan boolean not null default false); insert into work_reminder_settings values ('${ik}');`);
const sql=readFileSync(APP+'/AGENDA-MIGRATIE.sql','utf8'); await db.exec(sql); await db.exec(sql); eis(true,'migratie twee keer');
for(const f of ['work_claim_agenda(uuid)','work_klaar_agenda(uuid,text,text,text)','work_zet_agenda(uuid,boolean)']) for(const r of ['anon','authenticated']) eis(!(await q(`select has_function_privilege('${r}','${f}','execute') x`))[0].x,r+' mag niet: '+f);
eis(!(await q(`select has_table_privilege('authenticated','work_agenda_sync','select') x`))[0].x&&(await q(`select relrowsecurity x from pg_class where relname='work_agenda_sync'`))[0].x,'tabel dicht');
eis(!(await q(`select has_function_privilege('anon','work_agenda_stand()','execute') x`))[0].x,'anoniem ziet geen stand');

// ---- nep-Google ----
let kal=[], agendas=['Werk','Privé'], mails=0, props={SLEUTEL:'s'.repeat(40),ONTVANGER:'x@voorbeeld.test'}, google='ok', slot=true, seq=0, maakStop=false;
const maak=(titel,b,e,o={})=>{const x={id:'ev'+(++seq),titel,b:+b,e:+e,waar:o.location||'',tekst:o.description||'',weg:false};kal.push(x);return x;};
const Ev=x=>({getId:()=>x.id,getStartTime:()=>new Date(x.b),getEndTime:()=>new Date(x.e),getDescription:()=>x.tekst,setTime:(b,e)=>{x.b=+b;x.e=+e},setTitle:t=>{x.titel=t},setLocation:t=>{x.waar=t},setDescription:t=>{x.tekst=t},deleteEvent:()=>{if(x.weg)throw new Error('already deleted');x.weg=true}});
const Kal=n=>({getName:()=>n,getEventById:id=>{const x=kal.find(x=>x.id===id);return x?Ev(x):null},getEvents:(b,e)=>kal.filter(x=>!x.weg&&x.b<+e&&x.e>+b).map(Ev),createEvent:(t,b,e,o)=>{const x=maak(t,b,e,o);if(maakStop){maakStop=false;throw new Error('gestopt')}return Ev(x)}});
const nlTijd=s=>{const [d,t]=s.split(' ');for(const o of ['+01:00','+02:00']){const x=new Date(`${d}T${t}:00${o}`);if(x.toLocaleString('sv-SE',{timeZone:'Europe/Amsterdam'}).startsWith(s))return x;}throw new Error('tijd');};
const gs=vm.createContext({JSON,String,Number,Date,Object,Math,Utilities:{parseDate:nlTijd},
 PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k]??null,setProperty:(k,v)=>{props[k]=v},deleteProperty:k=>{delete props[k]},getProperties:()=>({...props})})},
 LockService:{getScriptLock:()=>({tryLock:()=>slot,releaseLock(){}})},CalendarApp:{getAllOwnedCalendars:()=>{if(google==='recht')throw new Error('You do not have permission to call CalendarApp');return agendas.map(Kal)}},
 MailApp:{sendEmail:()=>{mails++},getRemainingDailyQuota:()=>99},ContentService:{MimeType:{JSON:'j'},createTextOutput:t=>({setMimeType:()=>t})},Logger:{log(){}}});
vm.runInContext(readFileSync(APP+'/google-script/outlook-mail.gs','utf8'),gs);
const script=o=>JSON.parse(gs.doPost({postData:{contents:JSON.stringify(o)}}));
eis(script({soort:'agenda',actie:'proef',sleutel:'x'}).fout==='sleutel_onjuist','sleutel nodig');
eis(script({soort:'agenda',actie:'zet',sleutel:props.SLEUTEL,nr:randomUUID(),begin:'2099-01-01 10:00',eind:'2099-01-01 09:00'}).fout==='tijd_ongeldig'&&!kal.length,'eind voor begin');

// ---- server ----
const env={SUPABASE_URL:'https://db.test',SUPABASE_SERVICE_ROLE_KEY:'k',REMINDER_OWNER_ID:ik,REMINDER_CRON_SECRET:'cron',OUTLOOK_SCRIPT_URL:'https://script.google.com/macros/s/AbC-1/exec',OUTLOOK_SCRIPT_KEY:props.SLEUTEL};
let handler, roepen=0, tijdens=null, bewaarFout=false; const J=(d,s=200)=>new Response(JSON.stringify(d),{status:s});
const nepFetch=async(u,o={})=>{const url=new URL(String(u)),b=o.body?JSON.parse(o.body):null,t=url.pathname.split('/').pop();
 if(url.host==='script.google.com'){roepen++;if(tijdens){const f=tijdens;tijdens=null;await f();}if(google==='plat')throw new Error('net');if(google==='v57')return J({ok:false,fout:'nummer_ongeldig'});if(google==='oud')return J({ok:true,proef:true});const r=script(b);if(google==='kwijt')throw new Error('timeout');return J(r);}
 if(url.pathname.includes('/auth/'))return J({id:ik,email:'x@y.test'});
 if(t==='work_claim_agenda')return J(await q('select * from work_claim_agenda($1)',[b.p_user_id]));
 if(t==='work_klaar_agenda'){if(bewaarFout)return J({},500);await q('select work_klaar_agenda($1,$2,$3,$4)',[b.p_id,b.p_hash,b.p_begin,b.p_fout]);return J(null);}
 if(t==='work_zet_agenda'){await q('select work_zet_agenda($1,$2)',[b.p_user_id,b.p_aan]);return J(null);}
 return J([]);};
const srv=vm.createContext({Deno:{env:{get:k=>env[k]},serve:h=>{handler=h}},fetch:nepFetch,Response,Request,URL,URLSearchParams,Headers,AbortSignal,TextEncoder,TextDecoder,crypto:webcrypto,console:{...console,error(){}},Intl,Date,setTimeout,clearTimeout,atob,btoa});
vm.runInContext(readFileSync(APP+'/supabase/functions/werkhub-reminders/index.ts','utf8').replace(/^import webpush.*$/m,'const webpush={};'),srv);
const roep=async(a,b={})=>{const r=await handler(new Request('https://f.test/werkhub-reminders/'+a,{method:'POST',headers:{authorization:'Bearer t'},body:JSON.stringify(b)}));return [r.status,await r.json()];};
const klok=async()=>{const r=await handler(new Request('https://f.test/werkhub-reminders/dispatch',{method:'POST',headers:{'x-reminder-secret':'cron'},body:'{}'}));return [r.status,await r.json()];};
const taak=async(x={})=>{const v={titel:'Filter spoelen',deadline:'2099-01-05',begin_tijd:'13:00',...x},k=Object.keys(v);return (await q(`insert into work_tasks(${k}) values (${k.map((_,i)=>'$'+(i+1))}) returning id`,Object.values(v)))[0].id;};
const zet=(id,s)=>db.query(`update work_tasks set ${s} where id=$1`,[id]), rij=async id=>(await q('select * from work_agenda_sync where task_id=$1',[id]))[0];
const er=()=>kal.filter(x=>!x.weg), nl=ms=>new Date(ms).toLocaleString('sv-SE',{timeZone:'Europe/Amsterdam'}).slice(0,16), vrij=()=>db.exec(`update work_agenda_sync set available_at=now()-interval '1 minute'`);

const a=await taak({titel:'Oude bestaande taak',waar:'LWS'}); await klok(); eis(!roepen,'uit: niets naar Google');
{const r=await roep('agenda-aan',{aan:true});eis(r[0]===200,'proef kan');await roep('agenda-aan',{aan:false});}
google='v57';eis((await roep('agenda-aan',{aan:true}))[1].error==='agenda_script_oud','script van v57 herkend');google='oud';eis((await roep('agenda-aan',{aan:true}))[1].error==='agenda_script_oud','oud script herkend');google='recht';eis((await roep('agenda-aan',{aan:true}))[1].error==='agenda_toestemming','toestemming ontbreekt');google='ok';
agendas=['Privé'];eis((await roep('agenda-aan',{aan:true}))[1].error==='agenda_niet_gevonden','agenda ontbreekt');agendas=['Werk','werk '];eis((await roep('agenda-aan',{aan:true}))[1].error==='agenda_naam_dubbel','dubbele naam');agendas=['Werk','Privé'];
eis(!(await q('select agenda_aan x from work_reminder_settings'))[0].x&&!er().length,'na fouten nog uit');
eis((await roep('agenda-aan',{aan:true}))[0]===200&&!er().length,'aanzetten zet zelf nog niets');
await roep('agenda');eis(er().length===1&&er()[0].titel==='Oude bestaande taak'&&er()[0].waar==='LWS'&&nl(er()[0].b)==='2099-01-05 13:00'&&nl(er()[0].e)==='2099-01-05 14:00','bestaande taak erin, 1 uur');
let r0=roepen;await roep('agenda');await klok();eis(roepen===r0,'niets veranderd: Google niet lastigvallen');
const oudId=er()[0].id;await zet(a,`deadline='2099-07-06', begin_tijd='09:30', eind_tijd='10:15'`);await roep('agenda');eis(er().length===1&&er()[0].id===oudId&&nl(er()[0].b)==='2099-07-06 09:30'&&nl(er()[0].e)==='2099-07-06 10:15','verzetten: zelfde afspraak, zomertijd');
await zet(a,`titel='Nieuwe naam'`);await klok();eis(er()[0].titel==='Nieuwe naam','naam via de klok');await zet(a,`notitie='geheim'`);r0=roepen;await klok();eis(roepen===r0&&!JSON.stringify(kal).includes('geheim'),'notitie gaat niet naar Google');
const weg=(await q('select * from work_tasks where id=$1',[a]))[0];await db.query('delete from work_tasks where id=$1',[a]);await roep('agenda');eis(!er().length&&!(await rij(a)),'weggooien ruimt op');
await db.query(`insert into work_tasks(id,titel,deadline,begin_tijd) values ($1,'Terug','2099-07-06','09:30')`,[a]);await roep('agenda');eis(er().length===1&&er()[0].titel==='Terug','Ongedaan zet terug');
await zet(a,`status='klaar'`);await roep('agenda');eis(!er().length,'vooraf klaar: weg');
{const t=await taak({titel:'Team geheim',waar:'Plek',team_id:randomUUID()});await roep('agenda');eis(er()[0].titel==='Teamactie'&&!er()[0].waar,'team zonder details');await db.query('delete from work_tasks where id=$1',[t]);await roep('agenda');}
{for(const x of [{begin_tijd:null},{deadline:'2020-01-01'},{status:'klaar'}])await taak(x);r0=roepen;await roep('agenda');eis(roepen===r0,'zonder tijd, verleden of klaar: niets');}
// vaste taak
{const t=await taak({titel:'Meetronde',herhaling:'wekelijks'});await roep('agenda');await zet(t,`deadline='2099-01-06'`);await roep('agenda');eis(er().length===1,'vaste taak vooraf verzet: schuift');
 kal.find(x=>!x.weg).b=Date.now()-36e5;await db.query(`update work_agenda_sync set moment=now()-interval '1 hour' where task_id=$1`,[t]);await zet(t,`deadline='2099-01-13'`);await roep('agenda');eis(er().length===2,'vaste taak gedaan: oude blijft als geschiedenis, nieuwe erbij');
 await db.query('delete from work_tasks where id=$1',[t]);await roep('agenda');eis(er().length===1,'daarna weg: alleen de toekomst weg');kal=[];}
{const t=await taak({titel:'Eenmalig te laat'});await roep('agenda');await db.query(`update work_agenda_sync set moment=now()-interval '1 hour' where task_id=$1`,[t]);await zet(t,`deadline='2099-02-01'`);await roep('agenda');eis(er().length===1&&nl(er()[0].b).startsWith('2099-02-01'),'eenmalige taak schuift gewoon mee');
 await db.query(`update work_agenda_sync set moment=now()-interval '1 hour' where task_id=$1`,[t]);await zet(t,`status='klaar'`);await roep('agenda');eis(er().length===1&&!(await rij(t)),'geweest en klaar: blijft staan');kal=[];}
// storingen
{const ids=[];for(let i=0;i<4;i++)ids.push(await taak({titel:'Uitval '+i}));google='plat';await roep('agenda');const p=await Promise.all(ids.map(rij));eis(p.filter(r=>r.attempts).length===1,'uitval kost maar een taak een poging '+p.map(r=>r.attempts));
 const s=p.find(r=>r.attempts);await db.query(`update work_agenda_sync set status='bezig',attempts=5,last_error=null,available_at=now()-interval '1 minute' where id=$1`,[s.id]);google='recht';await roep('agenda');{const [r]=await q('select status,attempts,available_at-now()>interval \'2 hours\' rustig from work_agenda_sync where id=$1',[s.id]);eis(r.status==='mislukt'&&r.attempts===6&&r.rustig,'na vijf keer: zichtbaar mislukt en elke 3 uur');}
 google='ok';await roep('agenda-aan',{aan:true});await vrij();await roep('agenda');eis(er().filter(x=>/^Uitval/.test(x.titel)).length===4,'na aanzetten alles alsnog');
 google='plat';await zet(ids[0],`titel='Uitval A'`);await roep('agenda');google='ok';await zet(ids[0],`titel='Uitval B'`);await roep('agenda');await roep('agenda');await klok();eis(!er().some(x=>x.titel==='Uitval B'),'eerst wachten op een mogelijk nog lopende opdracht');await vrij();await roep('agenda');eis(er().some(x=>x.titel==='Uitval B'),'daarna bijgewerkt');
 await db.query('delete from work_tasks');await roep('agenda');eis(!er().length,'opgeruimd');}
{const t=await taak();google='plat';await roep('agenda');let r=await rij(t);eis(r.status==='wacht'&&r.last_error==='agenda_geen_antwoord','storing: wacht');google='ok';await vrij();await klok();eis(er().length===1&&(await rij(t)).status==='ok','daarna alsnog');
 const u=await taak({titel:'Kwijt'});google='kwijt';await roep('agenda');google='ok';await vrij();await klok();eis(er().filter(x=>x.titel==='Kwijt').length===1,'antwoord kwijt: niet dubbel');
 const v=await taak({titel:'Half'});maakStop=true;await roep('agenda');await vrij();await klok();eis(er().filter(x=>x.titel==='Half').length===1,'halverwege gestopt: niet dubbel');
 const w=await taak({titel:'Bewaar'});bewaarFout=true;await roep('agenda');bewaarFout=false;await vrij();await klok();eis(er().filter(x=>x.titel==='Bewaar').length===1&&(await rij(w)).status==='ok','stand niet bewaard: niet dubbel');
 tijdens=()=>zet(w,`titel='Tijdens'`);await zet(w,`titel='Eerst'`);await roep('agenda');await vrij();await klok();eis(er().some(x=>x.titel==='Tijdens')&&!er().some(x=>x.titel==='Eerst'),'wijziging tijdens versturen gaat niet verloren');
 google='kwijt';const bew=(await q('select * from work_tasks where id=$1',[w]))[0];await db.query('delete from work_tasks where id=$1',[w]);await roep('agenda');google='ok';eis(!er().some(x=>x.titel==='Tijdens'),'weg, antwoord kwijt');await db.query(`insert into work_tasks(id,titel,deadline,begin_tijd) values ($1,'Tijdens','2099-01-05','13:00')`,[w]);await vrij();await klok();eis(er().filter(x=>x.titel==='Tijdens').length===1,'Ongedaan na kwijt antwoord komt terug');
 kal.find(x=>x.titel==='Tijdens'&&!x.weg).weg=true;await zet(w,`titel='Hersteld'`);await klok();eis(er().filter(x=>x.titel==='Hersteld').length===1,'met de hand gewist in Google: bij wijziging opnieuw');
 google='recht';await zet(w,`titel='Vijf'`);for(let i=0;i<7;i++){await vrij();await klok();}r=await rij(w);await q("select set_config('test.uid',$1,false)",[ik]);const st=async()=>(await q('select work_agenda_stand() s'))[0].s;eis(r.status==='mislukt'&&r.attempts>=5&&(await st()).mislukt===1,'na vijf keer zichtbaar');google='ok';r0=roepen;await klok();eis(roepen===r0,'nog niet, eerst rust');
 await roep('agenda-aan',{aan:false});await roep('agenda-aan',{aan:true});await klok();eis(er().some(x=>x.titel==='Vijf')&&(await st()).mislukt===0,'uit en aan probeert meteen');
 google='recht';await zet(w,`titel='Zes'`);for(let i=0;i<7;i++){await vrij();await klok();}google='ok';await vrij();await klok();eis(er().some(x=>x.titel==='Zes'),'gaat ook vanzelf weer goed');}
// databasecontrole v60
{const t=await taak({titel:'Lang weg'});google='plat';for(let i=0;i<6;i++){await vrij();await roep('agenda');}google='ok';await db.query(`update work_agenda_sync set attempts=5,last_error='agenda_geen_antwoord',available_at=now()+interval '3 hours' where task_id=$1`,[t]);await zet(t,`titel='Lang weg 2'`);await roep('agenda');await roep('agenda');
 const [r]=await q(`select available_at between now() and now()+interval '3 minutes' kort from work_agenda_sync where task_id=$1`,[t]);eis(r.kort,'na wijziging hooguit 3 minuten wachten');
 await db.query(`update work_agenda_sync set attempts=5,last_error=null,status='bezig' where task_id=$1`,[t]);const s=(await q('select work_agenda_stand() s'))[0].s;eis(s.mislukt===1&&s.fout==='agenda_geen_antwoord','altijd een uitleg bij mislukt');}
// Checkie #99, #100, #102
{await db.query('delete from work_tasks');await vrij();for(let i=0;i<3;i++)await roep('agenda');kal=[];
 const verleden=async(t)=>{const x=kal.find(x=>x.titel===t&&!x.weg);x.b=Date.now()-72e5;x.e=Date.now()-36e5;};
 for(const kwijt of ['kwijt','plat']){const t=await taak({titel:'P99'});await roep('agenda');await verleden('P99');await db.query(`update work_agenda_sync set moment=now()-interval '2 hours' where task_id=$1`,[t]);
  google=kwijt;await zet(t,`deadline='2099-03-01'`);await roep('agenda');google='ok';await db.query('delete from work_tasks where id=$1',[t]);await vrij();await roep('agenda');
  eis(!er().some(x=>x.titel==='P99'&&x.b>Date.now())&&!(await rij(t)),'#99 geen afspraak blijft staan ('+kwijt+')');eis(er().length===(kwijt==='plat'?1:0),'#99 geweest blijft, '+kwijt);kal=[];}
 {const t=await taak({titel:'P100'});maakStop=true;await roep('agenda');await zet(t,`deadline='2099-04-01'`);await vrij();await roep('agenda');eis(er().length===1&&nl(er()[0].b).startsWith('2099-04-01'),'#100 niet dubbel '+er().length);
  await db.query('delete from work_tasks');await roep('agenda');const u=await taak({titel:'P100b'});maakStop=true;await roep('agenda');await db.query('delete from work_tasks where id=$1',[u]);await vrij();await roep('agenda');eis(!er().length,'#100 ook weggooien na stop');}
 {const t=await taak({titel:'P102'});await roep('agenda');er()[0].tekst+='\nmijn eigen regel';kal.find(x=>!x.weg).tekst='<b>boven</b> '+kal.find(x=>!x.weg).tekst;await zet(t,`titel='P102b'`);await roep('agenda');eis(/boven/.test(er()[0].tekst)&&/eigen regel/.test(er()[0].tekst)&&er()[0].titel==='P102b','#102 eigen tekst blijft');
  kal.find(x=>!x.weg).tekst='alleen van mij';await zet(t,`titel='P102c'`);await roep('agenda');eis(/^WerkHub-taak/.test(er()[0].tekst)&&/alleen van mij/.test(er()[0].tekst),'#102 herkenning terug, eigen tekst blijft');await zet(t,`titel='P102d'`);await roep('agenda');eis(er()[0].tekst.match(/WerkHub-taak/g).length===1,'niet stapelen');await db.query('delete from work_tasks');await roep('agenda');kal=[];}}
{maak('Eigen afspraak',nlTijd('2099-01-05 13:00'),nlTijd('2099-01-05 14:00'));const ids=(await q('select id from work_tasks')).map(x=>x.id);for(let i=0;i<12;i++)await taak({titel:'Veel '+i});await roep('agenda');eis(er().filter(x=>/^Veel/.test(x.titel)).length===12,'twaalf in een keer');
 const [x,y]=await Promise.all([roep('agenda'),roep('agenda')]);eis(x[0]===200&&y[0]===200,'twee tegelijk');await db.query('delete from work_tasks');for(let i=0;i<3;i++){await vrij();await roep('agenda');}eis(er().length===1&&er()[0].titel==='Eigen afspraak','eigen afspraken blijven altijd staan '+er().map(x=>x.titel));}
{await taak({titel:'Na uit'});await roep('agenda-aan',{aan:false});await klok();eis(!er().some(x=>x.titel==='Na uit'),'uitgezet: niets');eis((await roep('agenda-aan',{aan:'ja'}))[0]===400,'ongeldige invoer');
 await q("select set_config('test.uid',$1,false)",[ik]);const s=(await q('select work_agenda_stand() s'))[0].s;eis(s.aan===false&&typeof s.staat==='number'&&!JSON.stringify(s).includes('Veel'),'stand zonder inhoud');
 await db.exec('drop function work_claim_agenda(uuid)');const [st,d]=await klok();eis(st===200&&d.reminder&&d.agenda===null,'zonder migratie gaan herinneringen door');}
eis(mails===0,'nooit een mail vanuit de agenda');
await db.exec(readFileSync(APP+'/AGENDA-TERUGDRAAIEN.sql','utf8'));
console.log(`agenda: ${goed} goed, ${fout} fout`);process.exit(fout?1:0);
