// Outlook-test (v57) zonder echte mail, server of database:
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
create table work_tasks(id uuid primary key default gen_random_uuid(), project text default 'pwn', titel text, waar text default '', notitie text default '', status text default 'backlog', deadline date, begin_tijd time, eind_tijd time, herhaling text default 'eenmalig', team_id uuid, created_at timestamptz default now(), updated_at timestamptz default now());
create table work_reminder_settings(user_id uuid primary key, task_email boolean not null default false, enabled_at timestamptz default now());
create table work_reminder_jobs(id uuid primary key default gen_random_uuid(), user_id uuid not null, task_id uuid references work_tasks(id) on delete cascade, kind text not null constraint work_reminder_jobs_kind_check check (kind in (${SOORTEN})), due_at timestamptz not null, status text not null default 'pending', attempts int not null default 0, available_at timestamptz not null default now(), last_error text, sent_at timestamptz, item_id uuid, unique(user_id,task_id,kind,due_at));
insert into work_tasks(titel,deadline,begin_tijd) values ('Oude taak','2099-01-01','10:00'); insert into work_reminder_settings(user_id) values ('${ik}');`);
let volgorde=false;try{await db.exec(sql);}catch(e){volgorde=/eerst HERINNERING/.test(e.message);await db.exec('rollback');}eis(volgorde,'weigert zonder v56');
await db.exec('alter table work_reminder_jobs add column nh_id uuid');
await db.exec(sql); await db.exec(sql); eis(true,'migratie twee keer');
const v56=readFileSync(APP+'/HERINNERING-MIGRATIE.sql','utf8').match(/kind in \(([\s\S]*?)\)\)/)[1].match(/'\w+'/g);
eis(v56.every(k=>sql.includes(k)),'alle soorten van v56 blijven toegestaan');
const q=async(s,p)=>(await db.query(s,p)).rows;
eis(!(await q(`select has_function_privilege('authenticated','work_claim_outlook(uuid,uuid)','execute') x`))[0].x,'app mag niet zelf claimen');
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
{props['blok_'+randomUUID()]='klaar 1000';script(basis());eis(!Object.values(props).includes('klaar 1000'),'oude nummers opgeruimd');}

// ---- Server, gekoppeld aan proefdatabase en script ----
const env={SUPABASE_URL:'https://db.test',SUPABASE_SERVICE_ROLE_KEY:'k',SUPABASE_ANON_KEY:'a',REMINDER_OWNER_ID:ik,REMINDER_CRON_SECRET:'cron',RESEND_API_KEY:'r',REMINDER_EMAIL_FROM:'f',OUTLOOK_SCRIPT_URL:'https://script.google.com/macros/s/AbC-1/exec',OUTLOOK_SCRIPT_KEY:props.SLEUTEL};
let handler, resend=0, google='ok', oudeClaim=[], user=ik, patchFout=false, tijdens=null;
const J=(d,s=200)=>new Response(d===null?null:JSON.stringify(d),{status:s,headers:{'content-type':'application/json'}});
const nepFetch=async(u,o={})=>{ u=String(u); const url=new URL(u), b=o.body?JSON.parse(o.body):null;
 if(url.host==='script.google.com'){ if(tijdens&&!b.proef){await tijdens();tijdens=null;} if(google==='plat') throw new Error('net'); if(google==='html') return new Response('<html>fout</html>'); const r=script(b); if(google==='kwijt') throw new Error('timeout'); return J(r); }
 if(url.host==='api.resend.com'){resend++;return J({});}
 if(url.pathname.includes('/auth/')) return J({id:user,email:'x@y.test'});
 const t=url.pathname.split('/').pop();
 if(t==='work_claim_outlook') return J(await q('select * from work_claim_outlook($1,$2)',[b.p_user_id,b.p_task_id]).then(r=>r.map(x=>({...x,due_at:x.due_at.toISOString()}))));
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
const roep=async(actie,b)=>{const r=await handler(new Request('https://f.test/werkhub-reminders/'+actie,{method:'POST',headers:{authorization:'Bearer t','content-type':'application/json',origin:'https://remyster.github.io'},body:JSON.stringify(b)}));return [r.status,await r.json()];};
const klok=async()=>{const r=await handler(new Request('https://f.test/werkhub-reminders/dispatch',{method:'POST',headers:{'x-reminder-secret':'cron'},body:'{}'}));return [r.status,await r.json()];};
const taak=async(x={})=>{const v={titel:'Filter spoelen',deadline:'2099-01-05',begin_tijd:'13:00',outlook_blok:true,outlook_naam:'Meting',updated_at:'2020-01-01',...x};const k=Object.keys(v);return (await q(`insert into work_tasks(${k}) values (${k.map((_,i)=>'$'+(i+1))}) returning id`,Object.values(v)))[0].id;};
const jobs=id=>q('select * from work_reminder_jobs where task_id=$1 order by due_at',[id]); const zet=(id,s)=>db.query(`update work_tasks set ${s} where id=$1`,[id]);
const nu=()=>db.exec(`update work_reminder_jobs set available_at=now()-interval '1 minute'`);
let n=mails.length;
{const id=await taak();eis((await roep('outlook',{taak:id}))[0]===200&&!(await jobs(id)).length&&mails.length===n,'schakelaar uit: niets');
 env.OUTLOOK_SCRIPT_URL='https://kwaad.test/exec';eis((await roep('outlook-aan',{aan:true}))[0]===503,'verkeerd adres geweigerd');env.OUTLOOK_SCRIPT_URL='https://script.google.com/macros/s/AbC-1/exec';
 env.OUTLOOK_SCRIPT_KEY='anders';eis((await roep('outlook-aan',{aan:true}))[0]===503&&!(await q('select outlook_aan a from work_reminder_settings'))[0].a,'aanzetten met foute sleutel: blijft uit');env.OUTLOOK_SCRIPT_KEY=props.SLEUTEL;
 const [s,d]=await roep('outlook-aan',{aan:true});eis(s===200&&d.aan===true&&mails.length===n,'aanzetten stuurt geen mail');
 user=randomUUID();eis((await roep('outlook',{taak:id}))[0]>=400&&mails.length===n,'iemand anders mag niet');user=ik;
 await Promise.all([roep('outlook',{taak:id}),roep('outlook',{taak:id})]);await klok();eis(mails.length===n+1&&(await jobs(id))[0].status==='sent','dubbel opslaan: één mail');
 eis(mails.at(-1).onderwerp==='AGENDA | 2099-01-05 13:00 | 2099-01-05 14:00 | Meting'&&mails.at(-1).tekst==='Filter spoelen','geen eindtijd is 1 uur');
 await zet(id,`eind_tijd='16:00', outlook_naam='Overleg', notitie='nieuw'`);await roep('outlook',{taak:id});eis(mails.length===n+1,'andere eindtijd of naam: geen tweede mail');
 await zet(id,`deadline='2099-01-12'`);await roep('outlook',{taak:id});eis(mails.length===n+2,'nieuwe datum: nieuwe mail');
 await zet(id,`deadline='2099-01-05'`);await roep('outlook',{taak:id});eis(mails.length===n+2,'terug naar oude datum: niet nog eens');}
eis(!(await q(`select 1 from work_reminder_jobs j join work_tasks t on t.id=j.task_id where t.titel='Oude taak'`)).length,'bestaande taak blijft uit');
n=mails.length;
{const mail='Zelf getypt\n\n📧 Mail van Iemand <a@b.test> · ma\nOnderwerp: Geheim\n\ninhoud';
 let id=await taak({waar:'Hal 2',notitie:mail});await roep('outlook',{taak:id});eis(mails.at(-1).tekst==='Filter spoelen\nWaar: Hal 2\nZelf getypt','mailtekst weggelaten: '+mails.at(-1).tekst);
 id=await taak({outlook_naam:'Bezet',waar:'Hal 2',notitie:'x'});await roep('outlook',{taak:id});eis(/\| Bezet$/.test(mails.at(-1).onderwerp)&&mails.at(-1).tekst===' ','Bezet zonder details');
 id=await taak({team_id:randomUUID(),waar:'Hal 2'});await roep('outlook',{taak:id});eis(/\| Bezet$/.test(mails.at(-1).onderwerp)&&mails.at(-1).tekst===' ','teamtaak zonder details');
 id=await taak({deadline:'2099-01-31',begin_tijd:'23:30'});await roep('outlook',{taak:id});eis(mails.at(-1).onderwerp.includes('2099-01-31 23:30 | 2099-02-01 00:30'),'over middernacht');
 id=await taak({deadline:'2098-07-01',begin_tijd:'09:00'});await roep('outlook',{taak:id});eis(mails.at(-1).onderwerp.includes('2098-07-01 09:00 | 2098-07-01 10:00')&&(await jobs(id))[0].due_at.toISOString()==='2098-07-01T07:00:00.000Z','zomertijd');
 for(const d of ['2098-03-30','2098-10-26']){id=await taak({deadline:d,begin_tijd:'08:00'});await roep('outlook',{taak:id});eis((await jobs(id))[0].status==='sent','rond klokwissel '+d);}}
n=mails.length;
{let id=await taak({deadline:'2020-01-01'});await roep('outlook',{taak:id});eis(!(await jobs(id)).length&&mails.length===n,'verleden: niets');
 id=await taak({updated_at:new Date().toISOString()});await klok();eis(!(await jobs(id)).length,'net opgeslagen: klok wacht op Ongedaan');await zet(id,`updated_at=now()-interval '31 seconds'`);await klok();eis((await jobs(id))[0]?.status==='sent','klok als vangnet');}
n=mails.length;
{const id=await taak();await roep('outlook',{taak:id});const rij=(await q('select * from work_tasks where id=$1',[id]))[0];await db.query('delete from work_tasks where id=$1',[id]);eis(!(await jobs(id)).length,'opdracht weg met taak');
 await db.query(`insert into work_tasks(id,titel,deadline,begin_tijd,outlook_blok,outlook_naam) values ($1,$2,'2099-01-05','13:00',true,'Meting')`,[id,rij.titel]);await roep('outlook',{taak:id});eis(mails.length===n+1&&(await jobs(id))[0].status==='sent','verwijderd en teruggezet: geen tweede mail');
 const b=await taak();google='plat';tijdens=()=>db.query(`update work_reminder_jobs set status='cancelled' where task_id=$1`,[b]);await roep('outlook',{taak:b});google='ok';eis((await jobs(b))[0].status==='cancelled','tijdens verzenden geannuleerd: blijft geannuleerd');await zet(b,`outlook_blok=false`);
 const c=await taak();patchFout=true;eis((await roep('outlook',{taak:c}))[0]===200,'stand bewaren mislukt: geen crash');patchFout=false;await nu();await klok();eis(mails.length===n+2&&(await jobs(c))[0].status==='sent','daarna niet dubbel');}
n=mails.length;
{let id=await taak();google='plat';await roep('outlook',{taak:id});let j=(await jobs(id))[0];eis(j.status==='pending'&&j.last_error==='outlook_geen_antwoord','storing: wacht');
 google='html';await nu();await klok();eis((await jobs(id))[0].attempts===2,'geen JSON telt als mislukt');google='ok';await nu();await klok();eis((await jobs(id))[0].status==='sent'&&mails.length===n+1,'storing voorbij: één mail');
 id=await taak();google='kwijt';await roep('outlook',{taak:id});google='ok';await nu();await klok();eis((await jobs(id))[0].status==='sent'&&mails.length===n+2,'antwoord kwijt na verzenden: niet dubbel');
 id=await taak();google='plat';for(let i=0;i<6;i++){await nu();await klok();}j=(await jobs(id))[0];eis(j.status==='failed'&&j.attempts===5,'na vijf keer mislukt');google='ok';await nu();await klok();eis((await jobs(id))[0].status==='failed'&&mails.length===n+2,'mislukt blijft mislukt');
 id=await taak();props['blok_x']='';google='plat';await roep('outlook',{taak:id});google='ok';props['blok_'+id+'_209901051300']='bezig 1';await nu();await klok();j=(await jobs(id))[0];eis(j.status==='failed'&&j.last_error==='outlook_onzeker','onzeker: stopt meteen');delete props['blok_x'];
 id=await taak();google='plat';await roep('outlook',{taak:id});await db.query(`update work_reminder_jobs set due_at=now()-interval '1 minute' where task_id=$1`,[id]);google='ok';await zet(id,`deadline='2020-01-01'`);await nu();await klok();eis((await jobs(id))[0].status==='cancelled'&&mails.length===n+2,'begintijd voorbij na storing: vervalt');
 id=await taak();google='plat';await roep('outlook',{taak:id});google='ok';await zet(id,`status='klaar'`);await nu();await klok();eis((await jobs(id))[0].status==='cancelled','klaar: vervalt');await zet(id,`status='backlog'`);await klok();eis((await jobs(id))[0].status==='sent','weer open: alsnog');n=mails.length;}
{const id=await taak();await roep('outlook',{taak:id});n=mails.length;await zet(id,`deadline='2099-02-05'`);await klok();eis(mails.length===n+1,'vaste taak: nieuwe datum, nieuwe mail');n=mails.length;
 oudeClaim=[{id:(await jobs(id))[0].id,kind:'outlook_blok',task_id:id,attempts:1}];await klok();eis(resend===0,'nooit via Resend');oudeClaim=[];
 await roep('outlook-aan',{aan:false});await zet(id,`deadline='2099-03-05'`);await klok();eis(mails.length===n,'uitgezet: niets');
 eis((await roep('outlook-aan',{aan:'ja'}))[0]===400&&(await roep('outlook',{taak:'x'}))[0]===400,'ongeldige invoer');
 const echt=await q("select set_config('test.uid',$1,false)",[ik]);const s=(await q('select work_outlook_stand() s'))[0].s;eis(s.aan===false&&s.blokken.some(b=>b.status==='sent')&&!JSON.stringify(s).includes('Filter'),'stand zonder inhoud');
 await q("select set_config('test.uid',$1,false)",[randomUUID()]);eis((await q('select work_outlook_stand() s'))[0].s.blokken.length===0,'ander ziet niets');
 await db.exec('drop function work_claim_outlook(uuid,uuid)');const [st,d]=await klok();eis(st===200&&d.reminder&&d.outlook===null,'zonder migratie gaan herinneringen door');
 const m=(await q('select count(*) c from work_tasks'))[0].c;await db.exec(readFileSync(APP+'/OUTLOOK-TERUGDRAAIEN.sql','utf8'));eis((await q('select count(*) c from work_tasks'))[0].c===m,'terugdraaien wist niets');}
console.log(`${goed} goed, ${fout} fout`);process.exit(fout?1:0);
