// Outlook-test (v57, blokken weghalen v61) zonder echte mail, server of database:
//   1. SQL in een proefdatabase (npm i @electric-sql/pglite in de map waar je dit draait)
//   2. serverfunctie én Google-script met een nep-Gmail, samen met die proefdatabase
// Draaien: node outlook-test.mjs <map van WerkHub>
import { readFileSync } from 'node:fs'; import vm from 'node:vm'; import { randomUUID, webcrypto } from 'node:crypto'; import { createRequire } from 'node:module'; import { pathToFileURL } from 'node:url';
const APP = process.argv[2] || process.cwd();
const { PGlite } = await import(pathToFileURL(createRequire(process.cwd()+'/x.js').resolve('@electric-sql/pglite')).href);
let goed=0, fout=0; const eis=(c,m)=>{c?goed++:(fout++,console.log('  FOUT',m));};
const ik='11111111-1111-4111-8111-111111111111', SOORTEN=`'daily_email','task_email','task_push','item_email','item_push','daily_telegram','task_telegram','item_telegram'`;
const db=new PGlite(); const sql=readFileSync(APP+'/OUTLOOK-MIGRATIE.sql','utf8');
await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
create table work_tasks(id uuid primary key default gen_random_uuid(), project text default 'pwn', titel text, waar text default '', notitie text default '', status text default 'backlog', deadline date, begin_tijd time, eind_tijd time, herhaling text default 'eenmalig', ritme_datum date, team_id uuid, created_at timestamptz default now(), updated_at timestamptz default now());
create table work_reminder_settings(user_id uuid primary key, task_email boolean not null default false, enabled_at timestamptz default now());
create table work_reminder_jobs(id uuid primary key default gen_random_uuid(), user_id uuid not null, task_id uuid references work_tasks(id) on delete cascade, kind text not null constraint work_reminder_jobs_kind_check check (kind in (${SOORTEN})), due_at timestamptz not null, status text not null default 'pending', attempts int not null default 0, available_at timestamptz not null default now(), last_error text, sent_at timestamptz, item_id uuid, unique(user_id,task_id,kind,due_at));
insert into work_tasks(titel,deadline,begin_tijd) values ('Oude taak','2099-01-01','10:00'); insert into work_reminder_settings(user_id) values ('${ik}');`);
let volgorde=false;try{await db.exec(sql);}catch(e){volgorde=/eerst HERINNERING/.test(e.message);await db.exec('rollback');}eis(volgorde,'weigert zonder v56');
await db.exec('alter table work_reminder_jobs add column nh_id uuid');
await db.exec(sql); await db.exec(sql); eis(true,'migratie twee keer');
const v56=readFileSync(APP+'/HERINNERING-MIGRATIE.sql','utf8').match(/kind in \(([\s\S]*?)\)\)/)[1].match(/'\w+'/g);
eis(v56.every(k=>sql.includes(k)),'alle soorten van v56 blijven toegestaan');
const q=async(s,p)=>(await db.query(s,p)).rows;
// Overgang v57 > v61: een verstuurd blok uit de oude wachtrij, en een die nog wachtte.
await db.exec(`insert into work_tasks(id,titel,deadline,begin_tijd,eind_tijd,outlook_blok,outlook_naam) values ('22222222-2222-4222-8222-222222222222','Overgang','2099-03-01','10:00','11:30',true,'Overleg | x'),('33333333-3333-4333-8333-333333333333','Klaar al','2099-03-02','10:00',null,true,'Bezet');
update work_tasks set status='klaar' where titel='Klaar al';
insert into work_reminder_jobs(user_id,task_id,kind,due_at,status,sent_at) select '${ik}',id,'outlook_blok',(deadline+begin_tijd) at time zone 'Europe/Amsterdam','sent',now()-interval '1 day' from work_tasks where outlook_blok;`);
await db.exec(`insert into work_tasks(id,titel,deadline,begin_tijd,outlook_blok,outlook_naam) values ('44444444-4444-4444-8444-444444444444','Twijfel','2099-03-03','10:00',true,'Meting'),('55555555-5555-4555-8555-555555555555','Wachtte','2099-03-04','10:00',true,'Meting');
insert into work_reminder_jobs(user_id,task_id,kind,due_at,status,last_error) select '${ik}',id,'outlook_blok',(deadline+begin_tijd) at time zone 'Europe/Amsterdam','pending',case when titel='Twijfel' then 'outlook_geen_antwoord' end from work_tasks where titel in ('Twijfel','Wachtte');`);
const sql61=readFileSync(APP+'/BLOKWEG-MIGRATIE.sql','utf8');await db.exec(sql61);await db.exec(sql61);const sql63=readFileSync(APP+'/VAST-MIGRATIE.sql','utf8');await db.exec(sql63);await db.exec(sql63);
{const [t]=await q(`select * from work_outlook_blok where task_id::text like '444%'`);eis(t.status==='zet'&&t.onzeker&&t.misschien&&t.last_error==='outlook_onzeker','overgang: twijfel wordt onzeker');await db.exec(`delete from work_outlook_blok where task_id::text like '444%';delete from work_tasks where titel='Twijfel'`);
 await db.exec(`update work_reminder_settings set outlook_aan=true`);eis(!(await q(`select * from work_claim_outlook('${ik}')`)).length,'oude serverfunctie krijgt niets meer');await db.exec(`update work_reminder_settings set outlook_aan=false`);
 eis(!(await q(`select 1 from work_outlook_blok where task_id::text like '555%'`)).length,'overgang: wat nog wachtte is niet verstuurd');await db.exec(`delete from work_tasks where titel='Wachtte'`);
 const o=await q('select b.*,t.titel from work_outlook_blok b join work_tasks t on t.id=b.task_id order by moment');eis(o.length===2&&o[0].status==='staat'&&o[0].naam==='Overleg x'&&o[0].eind_op==='2099-03-01 11:30'&&o[1].eind_op==='2099-03-02 11:00','overgang '+JSON.stringify(o.map(x=>[x.status,x.naam,x.eind_op])));}
for(const f of ['work_claim_blok(uuid,uuid)','work_klaar_blok(uuid,text,text)','work_blok_opnieuw(uuid,uuid)','work_blok_gewenst()'])for(const rol of ['anon','authenticated'])eis(!(await q(`select has_function_privilege('${rol}','${f}','execute') x`))[0].x,rol+' mag niet: '+f);
eis(!(await q(`select has_table_privilege('authenticated','work_outlook_blok','select') x`))[0].x&&(await q(`select relrowsecurity x from pg_class where relname='work_outlook_blok'`))[0].x,'tabel dicht');
eis(!(await q(`select has_function_privilege('anon','work_outlook_stand()','execute') x`))[0].x,'anoniem ziet niets');
eis((await q(`select has_function_privilege('authenticated','work_outlook_stand()','execute') x`))[0].x,'ingelogd ziet stand');

// ---- Google-script met nep-Gmail ----
const mails=[], props={SLEUTEL:'s'.repeat(40),ONTVANGER:'ontvanger@voorbeeld.test'}; let gmail='ok', slotVrij=true;
const gs=vm.createContext({JSON,String,Number,Date,Object,Math,
 PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k]??null,setProperty:(k,v)=>{props[k]=v},deleteProperty:k=>{delete props[k]},getProperties:()=>({...props})})},
 LockService:{getScriptLock:()=>({tryLock:()=>slotVrij,releaseLock(){}})},
 MailApp:{sendEmail:(aan,onderwerp,tekst)=>{ if(gmail==='weigert') throw new Error('quota'); mails.push({aan,onderwerp,tekst}); if(gmail==='stopt') throw Object.assign(new Error('x'),{stop:1}); },getRemainingDailyQuota:()=>99},
 ContentService:{MimeType:{JSON:'json'},createTextOutput:t=>({setMimeType:()=>t})},Logger:{log(){}}});
vm.runInContext(readFileSync(APP+'/google-script/outlook-mail.gs','utf8'),gs);
const script=o=>JSON.parse(gs.doPost({postData:{contents:JSON.stringify(o)}}));
const basis=()=>({sleutel:props.SLEUTEL,id:randomUUID(),begin:'2099-01-01 13:00',eind:'2099-01-01 14:00',naam:'Monstername',beschrijving:'tekst'});
eis(script({...basis(),sleutel:'fout'}).fout==='sleutel_onjuist'&&!mails.length,'verkeerde sleutel');
eis(script({sleutel:props.SLEUTEL,proef:true}).ok&&!mails.length,'proef stuurt niets');
eis(JSON.parse(gs.doPost({postData:{contents:'{'}})).ok===false,'kapotte body');
{const b=basis();eis(script({...b,naam:'Meting | A\r\nBcc: x',ontvanger:'ander@voorbeeld.test'}).ok,'mail');eis(mails[0].onderwerp==='AGENDA | 2099-01-01 13:00 | 2099-01-01 14:00 | Meting A Bcc: x','onderwerp '+mails[0].onderwerp);eis(mails[0].aan===props.ONTVANGER,'ontvanger vast');
 eis(script(b).dubbel===true&&mails.length===1,'zelfde nummer niet twee keer');}
{const b=basis();gmail='weigert';eis(script(b).fout==='gmail_weigert','gmail weigert');gmail='ok';eis(script(b).ok,'daarna lukt het alsnog');}
{const b=basis();props['blok_'+b.id+'_209901011300']='bezig 1';const n=mails.length;eis(script(b).fout==='onzeker'&&mails.length===n,'half verstuurd: niet gokken');}
eis(script({...basis(),eind:'2099-01-01 12:00'}).fout==='tijd_ongeldig','eind voor begin');
{slotVrij=false;eis(script(basis()).fout==='bezig','slot bezet');slotVrij=true;}
eis(script({...basis(),beschrijving:'x'.repeat(5000)}).ok&&mails.at(-1).tekst.length===1000,'tekst ingekort');
{const b=basis(),{id,...z}=b,n=mails.length;eis(script({...z,soort:'blokweg',nr:id}).blokweg===true&&mails.at(-1).onderwerp==='BLOKWEG | 2099-01-01 13:00 | 2099-01-01 14:00 | Monstername'&&mails.at(-1).tekst===' ','weghaalmail');eis(script({...z,soort:'blokweg',nr:id}).dubbel&&mails.length===n+1,'weghaalmail niet twee keer');eis(script(b).ok&&/^AGENDA/.test(mails.at(-1).onderwerp),'zelfde nummer: erin en eruit los van elkaar');eis(script({...b,soort:'blokweg'}).fout==='nummer_ongeldig','weghalen zonder nr geweigerd');}
{props['blok_'+randomUUID()]='klaar 1000';script(basis());eis(!Object.values(props).includes('klaar 1000'),'oude nummers opgeruimd');}

// ---- Server, gekoppeld aan proefdatabase en script ----
const env={SUPABASE_URL:'https://db.test',SUPABASE_SERVICE_ROLE_KEY:'k',SUPABASE_ANON_KEY:'a',REMINDER_OWNER_ID:ik,REMINDER_CRON_SECRET:'cron',RESEND_API_KEY:'r',REMINDER_EMAIL_FROM:'f',OUTLOOK_SCRIPT_URL:'https://script.google.com/macros/s/AbC-1/exec',OUTLOOK_SCRIPT_KEY:props.SLEUTEL};
let handler, resend=0, google='ok', oudeClaim=[], user=ik, patchFout=false, tijdens=null;
const J=(d,s=200)=>new Response(d===null?null:JSON.stringify(d),{status:s,headers:{'content-type':'application/json'}});
const nepFetch=async(u,o={})=>{ u=String(u); const url=new URL(u), b=o.body?JSON.parse(o.body):null;
 if(url.host==='script.google.com'){ if(tijdens&&!b.proef){await tijdens();tijdens=null;} if(google==='plat') throw new Error('net'); if(google==='v57'&&b.soort==='blokweg') return J({ok:false,fout:'nummer_ongeldig'}); if(google==='weigert') return J({ok:false,fout:'gmail_weigert'}); if(google==='html') return new Response('<html>fout</html>'); const r=script(b); if(google==='kwijt') throw new Error('timeout'); return J(r); }
 if(url.host==='api.resend.com'){resend++;return J({});}
 if(url.pathname.includes('/auth/')) return J({id:user,email:'x@y.test'});
 const t=url.pathname.split('/').pop();
 if(t==='work_claim_blok') return J(await q('select * from work_claim_blok($1,$2)',[b.p_user_id,b.p_task_id]));
 if(t==='work_klaar_blok'){ if(patchFout) return J({},500); await q('select work_klaar_blok($1,$2,$3)',[b.p_id,b.p_actie,b.p_fout]); return J(null); }
 if(t==='work_blok_opnieuw') return J((await q('select work_blok_opnieuw($1,$2) x',[b.p_user_id,b.p_id]))[0].x);
 if(t==='work_claim_reminders') return J(oudeClaim);
 const id=url.searchParams.get('id')?.slice(3);
 if(t==='work_tasks') return J(await q(`select project,titel,waar,notitie,deadline::text,begin_tijd::text,eind_tijd::text,team_id,status,outlook_blok,outlook_naam from work_tasks where id=$1`,[id]));
 if(t==='work_reminder_settings'&&!o.method) return J(await q('select outlook_aan from work_reminder_settings where user_id=$1',[ik]));
 if(t==='work_reminder_jobs'&&o.method==='PATCH'){ if(patchFout) return J({},500); if(url.searchParams.get('status')&&!(await q(`select 1 from work_reminder_jobs where id=$1 and status='sending'`,[id])).length) return J([]); for(const [k,v] of Object.entries(b)) await db.query(`update work_reminder_jobs set ${k}=$1 where id=$2`,[v,id]); return new Response(null,{status:204}); }
 if(t==='work_reminder_settings'&&o.method==='POST'&&'outlook_aan' in b){ await db.query('update work_reminder_settings set outlook_aan=$1 where user_id=$2',[b.outlook_aan,b.user_id]); return new Response(null,{status:201}); }
 return J([]); };
const bron=readFileSync(APP+'/supabase/functions/werkhub-reminders/index.ts','utf8').replace(/^import webpush.*$/m,'const webpush={};');
const srv=vm.createContext({Deno:{env:{get:k=>env[k]},serve:h=>{handler=h}},fetch:nepFetch,Response,Request,URL,URLSearchParams,Headers,AbortSignal,TextEncoder,TextDecoder,crypto:webcrypto,console:{...console,error(){}},Intl,Date,setTimeout,clearTimeout,atob,btoa});
vm.runInContext(bron,srv);
const roep=async(actie,b={})=>{const r=await handler(new Request('https://f.test/werkhub-reminders/'+actie,{method:'POST',headers:{authorization:'Bearer t','content-type':'application/json',origin:'https://remyster.github.io'},body:JSON.stringify(b)}));return [r.status,await r.json()];};
const klok=async()=>{const r=await handler(new Request('https://f.test/werkhub-reminders/dispatch',{method:'POST',headers:{'x-reminder-secret':'cron'},body:'{}'}));return [r.status,await r.json()];};
const taak=async(x={})=>{const v={titel:'Filter spoelen',deadline:'2099-01-05',begin_tijd:'13:00',outlook_blok:true,outlook_naam:'Meting',updated_at:'2020-01-01',...x};const k=Object.keys(v);return (await q(`insert into work_tasks(${k}) values (${k.map((_,i)=>'$'+(i+1))}) returning id`,Object.values(v)))[0].id;};
const blok=id=>q(`select * from work_outlook_blok where task_id=$1 and status<>'verwijderd' order by moment,eind_op`,[id]); const zet=(id,x)=>db.query(`update work_tasks set ${x} where id=$1`,[id]);
const nu=()=>db.exec(`update work_outlook_blok set available_at=now()-interval '1 minute', sent_at=sent_at-interval '10 minutes'`);
const rond=async()=>{await klok();await nu();await klok();}; // zien, wachttijd voorbij, uitvoeren
const weg=async id=>{const t=(await q('select * from work_tasks where id=$1',[id]))[0];await db.query('delete from work_tasks where id=$1',[id]);return t;};
const terug=t=>{const k=Object.keys(t);return db.query(`insert into work_tasks(${k}) values (${k.map((_,i)=>'$'+(i+1))})`,Object.values(t));};
const sinds=n=>mails.slice(n).map(m=>m.onderwerp); const stand=async()=>{await q("select set_config('test.uid',$1,false)",[ik]);return (await q('select work_outlook_stand() s'))[0].s;};
// Outlook nagespeeld met de twee stromen: hooguit één blok weg, alleen als alles klopt.
const inOutlook=()=>{const l=[];for(const m of mails){const [w,...x]=m.onderwerp.split(' | '),k=x.join('|');if(w==='AGENDA')l.push(k);else{const i=l.indexOf(k);if(i>=0)l.splice(i,1);}}return l;};
let n=mails.length;
{const id=await taak();eis((await roep('outlook',{taak:id}))[0]===200&&!(await blok(id)).length&&mails.length===n,'schakelaar uit: niets');
 env.OUTLOOK_SCRIPT_URL='https://kwaad.test/exec';eis((await roep('outlook-aan',{aan:true}))[0]===503,'verkeerd adres geweigerd');env.OUTLOOK_SCRIPT_URL='https://script.google.com/macros/s/AbC-1/exec';
 env.OUTLOOK_SCRIPT_KEY='anders';eis((await roep('outlook-aan',{aan:true}))[0]===503&&!(await q('select outlook_aan a from work_reminder_settings'))[0].a,'aanzetten met foute sleutel: blijft uit');env.OUTLOOK_SCRIPT_KEY=props.SLEUTEL;
 const [s,d]=await roep('outlook-aan',{aan:true});eis(s===200&&d.aan===true&&mails.length===n,'aanzetten stuurt geen mail');
 user=randomUUID();eis((await roep('outlook',{taak:id}))[0]>=400&&(await roep('outlook-opnieuw',{blok:id}))[0]>=400&&mails.length===n,'iemand anders mag niet');user=ik;
 await zet(id,`updated_at=now()`);await klok();eis(sinds(n).length===0,'overgang: verstuurde blokken niet nog eens');
 await Promise.all([roep('outlook',{taak:id}),roep('outlook',{taak:id})]);await klok();eis(sinds(n).filter(x=>/^AGENDA/.test(x)).length===1&&(await blok(id))[0].status==='staat','dubbel opslaan: één mail');
 eis(mails.at(-1).onderwerp==='AGENDA | 2099-01-05 13:00 | 2099-01-05 14:00 | Meting'&&mails.at(-1).tekst==='Filter spoelen','geen eindtijd is 1 uur');
 await nu();await klok();eis(mails.at(-1).onderwerp==='BLOKWEG | 2099-03-02 10:00 | 2099-03-02 11:00 | Bezet','overgang: al afgevinkte taak ruimt zijn blok op');
 n=mails.length;await zet(id,`titel='Andere titel', notitie='nieuw'`);await roep('outlook',{taak:id});await nu();await klok();eis(mails.length===n,'titel of notitie: blok blijft');
 await zet(id,`eind_tijd='16:00'`);await roep('outlook',{taak:id});await rond();eis(sinds(n).sort().join()==='AGENDA | 2099-01-05 13:00 | 2099-01-05 16:00 | Meting,BLOKWEG | 2099-01-05 13:00 | 2099-01-05 14:00 | Meting','andere eindtijd: nieuw erin, oud eruit '+sinds(n));
 n=mails.length;await zet(id,`outlook_naam='Overleg'`);await roep('outlook',{taak:id});await rond();eis(sinds(n).length===2&&sinds(n).some(x=>/^BLOKWEG.*16:00 \| Meting$/.test(x)),'andere naam: oude naam weg');
 n=mails.length;await zet(id,`deadline='2099-01-12'`);await roep('outlook',{taak:id});await nu();await klok();await zet(id,`deadline='2099-01-05'`);await roep('outlook',{taak:id});await rond();await rond();eis(sinds(n).length===4&&(await blok(id)).length===1&&inOutlook().filter(x=>/Overleg$/.test(x)).join()==='2099-01-05 13:00|2099-01-05 16:00|Overleg','heen en terug: precies een blok '+sinds(n));
 n=mails.length;await zet(id,`outlook_blok=false`);await rond();eis(sinds(n).length===1&&/^BLOKWEG/.test(sinds(n)[0]),'vinkje uit: blok weg');}
eis(!(await q(`select 1 from work_outlook_blok j join work_tasks t on t.id=j.task_id where t.titel='Oude taak'`)).length,'bestaande taak blijft uit');
{const mail='Zelf getypt\n\n📧 Mail van Iemand <a@b.test> · ma\nOnderwerp: Geheim\n\ninhoud';
 let id=await taak({waar:'Hal 2',notitie:mail});await roep('outlook',{taak:id});eis(mails.at(-1).tekst==='Filter spoelen\nWaar: Hal 2\nZelf getypt','mailtekst weggelaten: '+mails.at(-1).tekst);
 id=await taak({outlook_naam:' bezet ',waar:'Hal 2',notitie:'x'});await roep('outlook',{taak:id});eis(/\| Bezet$/.test(mails.at(-1).onderwerp)&&mails.at(-1).tekst===' ','Bezet zonder details');
 id=await taak({team_id:randomUUID(),waar:'Hal 2'});await roep('outlook',{taak:id});eis(/\| Bezet$/.test(mails.at(-1).onderwerp)&&mails.at(-1).tekst===' ','teamtaak zonder details');
 id=await taak({deadline:'2099-01-31',begin_tijd:'23:30'});await roep('outlook',{taak:id});eis(mails.at(-1).onderwerp.includes('2099-01-31 23:30 | 2099-02-01 00:30'),'over middernacht');
 id=await taak({deadline:'2098-07-01',begin_tijd:'09:00',outlook_naam:'Lange '+'naam '.repeat(20)+'| x'});await roep('outlook',{taak:id});eis(mails.at(-1).onderwerp.includes('2098-07-01 09:00 | 2098-07-01 10:00')&&(await blok(id))[0].moment.toISOString()==='2098-07-01T07:00:00.000Z','zomertijd');const erin=mails.at(-1).onderwerp;await weg(id);await rond();eis(sinds(0).includes(erin.replace('AGENDA','BLOKWEG')),'lange naam: weghaalmail precies gelijk '+erin+' / '+mails.at(-1).onderwerp);}
n=mails.length;
{let id=await taak({deadline:'2020-01-01'});await roep('outlook',{taak:id});eis(!(await blok(id)).length&&mails.length===n,'verleden: niets');
 id=await taak({updated_at:new Date().toISOString()});await klok();eis(!(await blok(id)).length,'net opgeslagen: klok wacht op Ongedaan');await zet(id,`updated_at=now()-interval '31 seconds'`);await klok();eis((await blok(id))[0]?.status==='staat','klok als vangnet');
 await rond();n=mails.length;await db.query(`update work_outlook_blok set moment=now()-interval '1 minute' where task_id=$1`,[id]);await weg(id);await rond();eis(mails.length===n,'al begonnen: blok blijft');}
{const id=await taak();await roep('outlook',{taak:id});n=mails.length;let t=await weg(id);await roep('outlook');eis((await blok(id))[0].status==='weg'&&mails.length===n,'weggooien: eerst 30 seconden wachten');await terug(t);await roep('outlook');await nu();await klok();eis(mails.length===n&&(await blok(id))[0].status==='staat','op tijd Ongedaan: niets verstuurd');
 t=await weg(id);await rond();eis(sinds(n).length===1&&/^BLOKWEG/.test(sinds(n)[0])&&!(await blok(id)).length,'weggegooid: blok weg');await terug(t);await roep('outlook',{taak:id});eis(sinds(n).length===1,'laat Ongedaan: 5 minuten wachten na de weghaalmail');await nu();await klok();eis(sinds(n).length===2&&/^AGENDA/.test(sinds(n)[1]),'daarna nieuw blok');
 n=mails.length;await weg(id);await roep('outlook');await db.query(`update work_outlook_blok set available_at=now()-interval '1 second' where task_id=$1 and available_at<now()+interval '4 minutes'`,[id]);await roep('outlook');eis(mails.length===n,'net verstuurd: weghalen wacht 5 minuten');await nu();await klok();eis(mails.length===n+1,'daarna weg');
 const nooit=await taak({updated_at:new Date().toISOString()});google='weigert';await roep('outlook',{taak:nooit});google='ok';n=mails.length;await weg(nooit);await rond();eis(!sinds(n).some(x=>/^BLOKWEG/.test(x))&&!(await blok(nooit)).length,'nooit verstuurd en weg: geen mail');}
// storingen
{let id=await taak();n=mails.length;google='plat';await roep('outlook',{taak:id});let j=(await blok(id))[0];eis(j.status==='zet'&&j.last_error==='outlook_geen_antwoord','storing: wacht');
 google='html';await nu();await klok();eis((await blok(id))[0].attempts===2,'geen JSON telt als mislukt');google='ok';await nu();await klok();eis((await blok(id))[0].status==='staat'&&mails.length===n+1,'storing voorbij: één mail');
 id=await taak();google='kwijt';await roep('outlook',{taak:id});google='ok';await nu();await klok();eis((await blok(id))[0].status==='staat'&&mails.length===n+2,'antwoord kwijt: niet dubbel');
 google='kwijt';await weg(id);await roep('outlook');await nu();await klok();google='ok';await nu();await klok();eis(mails.length===n+3&&!(await blok(id)).length,'weghalen, antwoord kwijt: niet twee keer');
 id=await taak();google='kwijt';await roep('outlook',{taak:id});google='ok';await weg(id);await nu();await klok();await nu();await klok();eis(/^BLOKWEG/.test(mails.at(-1).onderwerp)&&!(await blok(id)).length,'misschien verstuurd en weg: toch opruimen');
 id=await taak();n=mails.length;google='plat';for(let i=0;i<6;i++){await nu();await klok();}let s=await stand();eis(s.blokken.find(b=>b.taak===id).status==='failed','na vijf keer melding');google='ok';let c=mails.length;await klok();eis(mails.length===c,'dan eerst rust');await nu();await klok();eis((await blok(id))[0].status==='staat'&&mails.length===n+1,'herstelt vanzelf');
 id=await taak();google='weigert';await roep('outlook',{taak:id});google='ok';j=(await blok(id))[0];props['blok_'+j.id+'_209901051300']='bezig 1';await nu();await klok();j=(await blok(id))[0];n=mails.length;await nu();await klok();eis(j.onzeker&&mails.length===n&&(await stand()).blokken.find(b=>b.taak===id).status==='failed','onzeker: stopt meteen');
 eis((await roep('outlook-opnieuw',{blok:j.id}))[0]===200&&mails.length===n+1&&(await blok(id))[0].status==='staat','opnieuw sturen na onzeker');
 const oud=(await blok(id))[0].id;await roep('outlook-opnieuw',{blok:oud});eis(mails.length===n+2,'gemiste mail: opnieuw sturen');eis((await roep('outlook-opnieuw',{blok:oud}))[0]===409&&(await roep('outlook-opnieuw',{blok:'x'}))[0]===400&&mails.length===n+2,'dubbel tikken: niet nog eens');
 patchFout=true;id=await taak();eis((await roep('outlook',{taak:id}))[0]===200,'stand bewaren mislukt: geen crash');patchFout=false;n=mails.length;await nu();await klok();eis(mails.length===n&&(await blok(id))[0].status==='staat','daarna niet dubbel');
 id=await taak();google='weigert';await roep('outlook',{taak:id});google='ok';tijdens=()=>zet(id,`deadline='2099-06-01'`);await nu();await klok();await nu();await klok();eis((await blok(id)).length===1&&inOutlook().filter(x=>/^2099-06-01/.test(x)).length===1,'verzet tijdens versturen: oude weg, nieuwe erin');}
// oud script: nooit een extra blok
{const id=await taak({outlook_naam:'Oudscript'});await roep('outlook',{taak:id});await nu();n=mails.length;await weg(id);google='v57';await klok();await nu();for(let i=0;i<6;i++){await roep('outlook');await nu();}const s=await stand();eis(mails.length===n&&s.weg.length===1&&s.weg[0].fout==='outlook_script_oud'&&s.weg[0].naam==='Oudscript','oud script: melding, geen mail '+JSON.stringify(s.weg));google='ok';await roep('outlook-opnieuw',{blok:s.weg[0].id});eis(sinds(n).length===1&&/^BLOKWEG.*Oudscript/.test(sinds(n)[0])&&!(await stand()).weg.length,'nieuw script: alsnog weg');}
// alles bij elkaar: Outlook klopt met de taken
{await nu();await klok();await nu();await klok();const wil=(await q(`select begin_op||'|'||eind_op||'|'||naam x from work_blok_gewenst() where moment>now() order by 1`)).map(r=>r.x),heeft=(await q(`select begin_op||'|'||eind_op||'|'||naam x from work_outlook_blok where moment>now() and status<>'verwijderd' order by 1`)).map(r=>r.x);eis(wil.join()===heeft.join(),'administratie klopt met de taken');
 const m0=mails.length;for(let i=0;i<12;i++)await taak({titel:'Veel',deadline:'2099-08-'+(10+i)});await roep('outlook');eis(mails.length===m0+12,'twaalf in een keer');await db.query(`delete from work_tasks where titel='Veel'`);await roep('outlook');await nu();await klok();eis(mails.length===m0+24&&!inOutlook().some(x=>/^2099-08/.test(x)),'en allemaal weer weg');
 let s=await stand();eis(s.weggehaald.length===10&&s.weggehaald[0].begin.startsWith('2099-08'),'#106 laatste tien weggehaald');const m2=mails.length;eis((await roep('outlook-opnieuw',{blok:s.weggehaald[0].id}))[0]===200&&sinds(m2).length===1&&sinds(m2)[0].startsWith('BLOKWEG | '+s.weggehaald[0].begin),'#106 nog een keer weghalen');
 eis((await roep('outlook-opnieuw',{blok:s.weggehaald[0].id}))[0]===409&&mails.length===m2+1,'#106 dubbel tikken: een mail');await nu();await klok();eis(mails.length===m2+1,'#106 daarna stil');
 const t=await taak({deadline:'2099-08-30'});await roep('outlook',{taak:t});await zet(t,`outlook_blok=false`);await rond();const b=(await stand()).weggehaald.find(x=>x.begin.startsWith('2099-08-30'));await zet(t,`outlook_blok=true`);eis((await roep('outlook-opnieuw',{blok:b.id}))[0]===409,'#106 taak staat er weer: niet weghalen');
 // twee taken met precies hetzelfde blok
 const g={deadline:'2099-08-31',outlook_naam:'Bezet'},a1=await taak(g),a2=await taak(g);await klok();await zet(a1,`deadline='2099-09-01'`);await rond();const zelfde=()=>inOutlook().filter(x=>/^2099-08-31/.test(x)).length;eis(zelfde()===1,'twee gelijke blokken, een verzet: een blijft');
 const oud=(await stand()).weggehaald.find(x=>x.begin.startsWith('2099-08-31'));eis((await roep('outlook-opnieuw',{blok:oud.id}))[0]===409&&zelfde()===1,'nog een keer weghalen raakt blok van andere taak niet');await weg(a2);await rond();eis(zelfde()===0,'daarna ook de tweede weg');}
// de klok: loopt de voorwaarde, en slaat hij alleen aan als er iets klaarstaat?
{await db.exec(`create table work_items(gesorteerd boolean,herinner_at timestamptz);create table nh_taken(klaar boolean,herinner_at timestamptz);alter table work_tasks add column if not exists herinner_at timestamptz;`);
 await db.exec(readFileSync(APP+'/AGENDA-MIGRATIE.sql','utf8'));
 const w=sql61.match(/\n  where extract\(minute from now\(\)\)::int % 15 = 0\n([\s\S]*?);\n  \$cron\$/)[1].replace(/^\s*or /,''),slaat=async()=>(await q(`select (${w}) x`))[0].x;
 await rond();eis(!(await slaat()),'klok rust');const id=await taak({deadline:'2099-09-09'});google='weigert';await roep('outlook',{taak:id});google='ok';eis(!(await slaat()),'klok wacht de rust af');await nu();eis(await slaat(),'klok slaat aan bij een blok');await klok();eis(!(await slaat()),'klok rust weer');await weg(id);await rond();await nu();eis(!(await slaat()),'weggehaald blok houdt de klok niet wakker');await db.query(`insert into work_tasks(id,titel,deadline,begin_tijd,outlook_blok,outlook_naam,updated_at) values ($1,'x','2099-09-09','13:00',true,'Meting','2020-01-01')`,[id]);eis(await slaat(),'toch weer nodig: klok slaat aan');await klok();
 await db.exec(`insert into work_agenda_sync(user_id,task_id,moment,hash,status) values ('${ik}','${id}',now()+interval '1 day','x','wacht');update work_reminder_settings set agenda_aan=true`);eis(!(await slaat()),'agenda al goed: klok rust');await db.exec(`update work_agenda_sync set hash=null`);eis(await slaat(),'agenda moet nog: klok slaat aan');await db.exec(`delete from work_agenda_sync;update work_reminder_settings set agenda_aan=false`);
 const v=await taak({deadline:'2099-09-10'});await roep('outlook',{taak:v});await db.query(`update work_outlook_blok set bezig=true,status='zet',attempts=5,available_at=now()-interval '1 minute' where task_id=$1`,[v]);const m1=mails.length;await klok();const [b5]=await blok(v);eis(mails.length===m1&&!b5.bezig&&b5.available_at>Date.now()+9e6,'vijf keer afgebroken: elke 3 uur');}
{n=mails.length;oudeClaim=[{id:randomUUID(),kind:'outlook_blok',task_id:randomUUID(),attempts:1}];await klok();eis(resend===0,'nooit via Resend');oudeClaim=[];
 const id=await taak();await roep('outlook-aan',{aan:false});await db.exec(`delete from work_tasks where titel='Overgang'`);await nu();await klok();eis(mails.length===n,'uitgezet: niets erin en niets eruit');
 eis((await roep('outlook-aan',{aan:'ja'}))[0]===400&&(await roep('outlook',{taak:'x'}))[0]===400,'ongeldige invoer');
 const s=await stand();eis(s.aan===false&&s.blokken.some(b=>b.status==='sent')&&!JSON.stringify(s).includes('Filter'),'stand zonder inhoud');
 await q("select set_config('test.uid',$1,false)",[randomUUID()]);const v=(await q('select work_outlook_stand() s'))[0].s;eis(!v.blokken.length&&!v.weg.length,'ander ziet niets');
 // v63 vaste taken: 4 weken vooruit
 {await roep('outlook-aan',{aan:true});for(let i=0;i<8;i++){await klok();await nu();}
 const kern=readFileSync(APP+'/js/projecten.js','utf8'),isoDatum=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;const volg=new Function('isoDatum',kern.match(/function volgendeDeadline[\s\S]*?\n}/)[0]+';return volgendeDeadline')(isoDatum);
 const dg=n=>{const d=new Date();d.setDate(d.getDate()+n);return isoDatum(d)},wens=async i=>(await q('select left(begin_op,10) d from work_blok_gewenst() where task_id=$1 order by 1',[i])).map(r=>r.d);
 const js=(ritme,h,dl)=>{const uit=[dl];let d=volg(ritme,h);while(d<=dg(h==='dagelijks'?7:28)){if(d>dl&&d>=dg(0))uit.push(d);d=volg(d,h);}return uit.sort().join();};
 for(const [h,dl,ri] of [['dagelijks',dg(1)],['wekelijks',dg(2)],['tweewekelijks',dg(3)],['maandelijks',dg(1)],['maandelijks','2026-01-31'],['wekelijks',dg(-9)],['wekelijks',dg(5),dg(2)],['wekelijks',dg(12),dg(2)],['wekelijks',dg(1),dg(4)],['dagelijks',dg(-40)],['tweewekelijks',dg(-20)],['wekelijks','1999-01-06'],['dagelijks','1999-01-06'],['maandelijks','1999-01-31'],['wekelijks',dg(60)],['eenmalig',dg(1)],['eenmalig',dg(-3)]]){const i=await taak({herhaling:h,deadline:dl,ritme_datum:ri||null,begin_tijd:'23:59',outlook_blok:true});const a=(await wens(i)).join(),b=h==='eenmalig'?dl:js(ri||dl,h,dl);eis(a===b,`ritme ${h} ${dl} ${ri||''}: ${a} / ${b}`);await db.query('delete from work_tasks where id=$1',[i]);}
 let n=mails.length;const i=await taak({titel:'Vast',herhaling:'wekelijks',deadline:dg(2),ritme_datum:null,begin_tijd:'10:00'});await roep('outlook',{taak:i});eis(mails.length-n===3,'eerste ronde: rustig, drie mails '+(mails.length-n));await klok();eis(mails.length-n===3,'zelfde minuut: niet meer');
 await db.exec(`update work_outlook_blok set sent_at=sent_at-interval '1 minute'`);await klok();eis(mails.length-n===4&&sinds(n).every(o=>/^AGENDA/.test(o))&&new Set(sinds(n)).size===4,'daarna de rest, niets dubbel '+(mails.length-n));await nu();await klok();eis(mails.length-n===4,'rust');
 // losse taak hoeft niet te wachten op de rem
 await db.exec(`update work_outlook_blok set sent_at=now() where status='staat'`);n=mails.length;const los=await taak({deadline:dg(1)});await roep('outlook',{taak:los});eis(mails.length===n+1,'losse taak gaat meteen');await nu();
 // afvinken: later blijft staan, er komt er hooguit een bij
 n=mails.length;await zet(i,`deadline='${dg(9)}',updated_at=now()-interval '1 minute'`);await rond();await rond();eis(sinds(n).filter(o=>/^BLOKWEG/.test(o)).length===1&&sinds(n).filter(o=>/^AGENDA/.test(o)).length===0,'eerder klaar: alleen dat ene blok weg '+sinds(n).join(' ; '));
 // een keer uitgesteld: alleen dat blok verschuift
 n=mails.length;await zet(i,`deadline='${dg(10)}',ritme_datum='${dg(9)}'`);await rond();await rond();{const o=sinds(n);eis(o.length===2&&o.some(x=>/^BLOKWEG/.test(x)&&x.includes(dg(9)))&&o.some(x=>/^AGENDA/.test(x)&&x.includes(dg(10))),'een keer uitstellen '+o.join(' ; '));}
 // weggooien: alles weg, ook rustig
 n=mails.length;await db.query('delete from work_tasks where id=$1',[i]);await klok();await db.exec(`update work_outlook_blok set available_at=now()-interval '1 minute' where status='weg'`);await klok();eis(mails.length-n===3||mails.length-n===1+2,'weggooien: rustig '+(mails.length-n));for(let k=0;k<4;k++){await nu();await db.exec(`update work_outlook_blok set available_at=now()-interval '1 minute' where status='verwijderd'`);await klok();}eis(sinds(n).length===3&&sinds(n).every(o=>/^BLOKWEG/.test(o)),'weggooien: alles weg '+sinds(n).length);
 // terugdraaien naar v62
 const j=await taak({titel:'Vast2',herhaling:'wekelijks',deadline:dg(3),begin_tijd:'10:00'});await db.exec(readFileSync(APP+'/VAST-TERUGDRAAIEN.sql','utf8'));eis((await wens(j)).length===1,'terugdraaien: alleen eerstvolgende');await db.exec(sql63);eis((await wens(j)).length===4,'en weer vooruit');await db.query('delete from work_tasks where id in ($1,$2)',[j,los]);await db.exec(`delete from work_outlook_blok where task_id in ('${j}','${los}')`);await roep('outlook-aan',{aan:false});}
 // #105 terug naar v60: niets dubbel
 await roep('outlook-aan',{aan:true});await rond();const c=await taak({deadline:'2099-10-01'});await roep('outlook',{taak:c});const w=await taak({deadline:'2099-10-02'});await roep('outlook',{taak:w});await zet(w,`outlook_blok=false`);await rond();await zet(w,`outlook_blok=true`);
 await db.exec('begin');await db.exec(readFileSync(APP+'/BLOKWEG-TERUGDRAAIEN.sql','utf8').replace(/^(begin|commit);$/gm,''));await db.exec(sql.replace(/^(begin|commit);$/gm,''));await db.exec('update work_reminder_settings set outlook_aan=true');const opn=[];for(let i=0;i<9;i++)opn.push(...await q(`select task_id from work_claim_outlook('${ik}')`));
 eis(opn.map(x=>x.task_id).join()===w,'#105 v60 stuurt alleen wat er niet meer staat '+opn.length);
 await db.query(`update work_reminder_jobs set status='sent',sent_at=now() where task_id=$1 and kind='outlook_blok'`,[w]);await db.exec(sql61.replace(/^(begin|commit);$/gm,''));eis((await blok(w)).length===1&&(await blok(w))[0].status==='staat'&&(await blok(c))[0].status==='staat','v61 > v60 > v61: blok staat, niet dubbel');await db.exec('rollback');await roep('outlook-aan',{aan:false});
 await db.exec('drop function work_claim_blok(uuid,uuid)');const [st,d]=await klok();eis(st===200&&d.reminder&&d.outlook===null,'zonder migratie gaan herinneringen door');
 const m=(await q('select count(*) c from work_tasks'))[0].c;await db.exec(readFileSync(APP+'/BLOKWEG-TERUGDRAAIEN.sql','utf8'));eis((await q('select count(*) c from work_tasks'))[0].c===m,'terugdraaien wist niets');}
console.log(`outlook: ${goed} goed, ${fout} fout`);process.exit(fout?1:0);
