// ============ SETTINGS ============
async function reminderApi(action, body){
  if(!await requireAuth()) throw new Error('Log opnieuw in om herinneringen in te stellen');
  const response = await fetch(`${SB_URL}/functions/v1/werkhub-reminders/${action}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      apikey: SB_KEY,
      Authorization: `Bearer ${getAccessToken()}`,
      'Content-Type':'application/json'
    },
    ...(body === undefined ? {} : {body:JSON.stringify(body)})
  });
  const data = await response.json();
  if(!response.ok){
    if(response.status === 404) throw new Error('Herinneringenserver is nog niet gepubliceerd');
    throw new Error(`Herinneringenserver: ${data.error || response.status}`);
  }
  return data;
}

function vapidBytes(key){
  const padded = (key + '='.repeat((4-key.length%4)%4)).replace(/-/g,'+').replace(/_/g,'/');
  return Uint8Array.from(atob(padded), c=>c.charCodeAt(0));
}

async function openReminderSettings(){
  openSheet(`
    <button class="closex" onclick="closeSheet()">✕</button>
    <h2>Herinneringen</h2>
    <p style="font-size:13px">Nederlandse tijd. Meldingen tonen de taaknaam, tijd en locatie (teamacties blijven neutraal).</p>
    <div class="tg-blok">
      <h3 style="margin:0 0 6px">📨 Telegram</h3>
      <div id="tgStatus" style="font-size:13px">Laden…</div>
      <div id="tgSetup" style="display:none">
        <ol style="font-size:13px; padding-left:18px; margin:8px 0">
          <li>Open Telegram en zoek <b>@BotFather</b></li>
          <li>Stuur <b>/newbot</b>, kies een naam (bijv. <i>WerkHub Remy</i>) en een gebruikersnaam die op <b>bot</b> eindigt</li>
          <li>Kopieer het token dat je terugkrijgt en plak het hieronder</li>
        </ol>
        <div class="field"><input type="text" id="tgToken" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Bot-token, bijv. 123456789:AA…"></div>
        <div class="sheet-actions"><button class="btn primary" id="tgKoppel">Koppelen</button></div>
      </div>
      <div class="sheet-actions" id="tgLinkRij" style="display:none"><a class="btn primary" id="tgLink" target="_blank" rel="noopener" style="text-align:center">Open Telegram en druk op Start</a></div>
      <div class="field"><label><input type="checkbox" id="rTgTask"> Telegram 10 minuten voor een taak begint, en bij herinneringen uit je lijstjes (met ✅ Klaar en ⏰ Later)</label></div>
      <div class="field"><label><input type="checkbox" id="rTgDaily"> Telegram-overzicht om 20:00 voor morgen</label></div>
      <p style="font-size:12px">Stuur je de bot zelf een bericht, dan komt dat in je Dump.</p>
      <div class="sheet-actions"><button class="btn ghost" id="rTestTg" disabled>Test Telegram</button><button class="btn ghost" id="tgOpnieuw" style="display:none">Opnieuw koppelen</button></div>
    </div>
    <h3 style="margin:14px 0 6px">✉️ E-mail en push</h3>
    <div class="field"><label><input type="checkbox" id="rDaily"> Overzichtsmail om 20:00 voor morgen</label></div>
    <div class="field"><label><input type="checkbox" id="rEmail"> E-mail 45 minuten voor begintijd</label></div>
    <div class="field"><label><input type="checkbox" id="rPush"> Push 45 minuten voor begintijd</label></div>
    <div id="rStatus" role="status" style="font-size:13px; margin-bottom:12px">Serverstatus laden...</div>
    <div class="sheet-actions"><button class="btn ghost" id="rRegister" disabled>Meldingen op dit toestel toestaan</button></div>
    <div class="sheet-actions"><button class="btn primary" id="rSave" disabled>Herinneringen opslaan</button></div>
    <div class="sheet-actions"><button class="btn ghost" id="rTestEmail" disabled>Testmail</button><button class="btn ghost" id="rTestPush" disabled>Testmelding</button></div>
  `);
  const status = document.getElementById('rStatus');
  const daily = document.getElementById('rDaily');
  const email = document.getElementById('rEmail');
  const push = document.getElementById('rPush');
  const tgTask = document.getElementById('rTgTask');
  const tgDaily = document.getElementById('rTgDaily');
  const save = document.getElementById('rSave');
  const register = document.getElementById('rRegister');
  const testEmail = document.getElementById('rTestEmail');
  const testPush = document.getElementById('rTestPush');
  const testTg = document.getElementById('rTestTg');
  let publicKey;
  let tgGekoppeld = false;
  const tgStatus = document.getElementById('tgStatus');
  const tgSetup = document.getElementById('tgSetup');
  const tgLinkRij = document.getElementById('tgLinkRij');
  const tgOpnieuw = document.getElementById('tgOpnieuw');
  const zien = (el, aan) => { el.style.display = aan ? '' : 'none'; };
  function toonTelegram(tg){
    tgGekoppeld = !!tg?.linked;
    tgStatus.textContent = tgGekoppeld
      ? `✅ Gekoppeld met @${tg.bot}.`
      : tg?.hasBot ? `Bot @${tg.bot} gevonden, maar nog niet gestart in Telegram.` : 'Nog niet gekoppeld. Duurt 2 minuten:';
    zien(tgSetup, !tgGekoppeld);
    zien(tgOpnieuw, tgGekoppeld);
    testTg.disabled = !tgGekoppeld;
    tgTask.disabled = tgDaily.disabled = !tgGekoppeld;
  }
  function telegramKnoppen(){
    tgOpnieuw.addEventListener('click', ()=>{ zien(tgSetup, true); zien(tgOpnieuw, false); });
    document.getElementById('tgKoppel').addEventListener('click', async ()=>{
      const knop = document.getElementById('tgKoppel');
      const token = document.getElementById('tgToken').value.trim();
      knop.disabled = true;
      tgStatus.textContent = 'Bot controleren…';
      try{
        const res = await reminderApi('telegram-setup', token ? {token} : {});
        document.getElementById('tgToken').value = '';
        const link = document.getElementById('tgLink');
        link.href = res.link;
        zien(tgLinkRij, true);
        zien(tgSetup, false);
        tgStatus.textContent = `Bot @${res.bot} klaar. Tik op de knop, Telegram opent, druk daar op Start.`;
        wachtOpKoppeling();
      }catch(error){
        tgStatus.textContent = /token_invalid/.test(error.message)
          ? 'Dat token klopt niet. Kopieer het opnieuw uit BotFather (het hele ding, met de dubbele punt).'
          : error.message;
      }finally{ knop.disabled = false; }
    });
    testTg.addEventListener('click', async ()=>{
      testTg.disabled = true;
      try{ await reminderApi('test-telegram', {}); tgStatus.textContent = '✅ Test verstuurd. Kijk in Telegram.'; }
      catch(error){ tgStatus.textContent = error.message; }
      finally{ testTg.disabled = !tgGekoppeld; }
    });
  }
  async function wachtOpKoppeling(){
    for(let i=0; i<60 && tgStatus.isConnected; i++){
      await new Promise(r=>setTimeout(r, 3000));
      if(!tgStatus.isConnected) return;
      try{
        const data = await reminderApi('status');
        if(data.telegram?.linked){
          zien(tgLinkRij, false);
          toonTelegram(data.telegram);
          tgTask.checked = true;
          await reminderApi('settings', {daily_email:daily.checked, task_email:email.checked, task_push:push.checked,
            task_telegram:true, daily_telegram:tgDaily.checked});
          tgStatus.textContent = `✅ Gekoppeld met @${data.telegram.bot}. Meldingen bij taakstart staan aan.`;
          return;
        }
      }catch(e){ /* volgende poging */ }
    }
  }
  telegramKnoppen();
  try{
    const data = await reminderApi('status');
    if(!status.isConnected) return;
    daily.checked = !!data.settings?.daily_email;
    email.checked = !!data.settings?.task_email;
    push.checked = !!data.settings?.task_push;
    tgTask.checked = !!data.settings?.task_telegram;
    tgDaily.checked = !!data.settings?.daily_telegram;
    toonTelegram(data.telegram);
    publicKey = data.vapidPublicKey;
    const checked = data.settings?.last_checked_at;
    const recent = checked && Date.now()-new Date(checked).getTime() < 20*60000; // cron draait elke 15 min
    status.textContent = recent
      ? `Servercontrole: ${new Date(checked).toLocaleTimeString('nl-NL')}. ${data.subscriptions} toestel(len) geregistreerd.`
      : 'Nog geen recente servercontrole. Herinneringen zijn niet bewezen actief; controleer de cron-instelling.';
    if(data.failures.length) status.textContent += ` ${data.failures.length} verzending(en) mislukt; controleer de server.`;
    if(!data.emailConfigured) status.textContent += ' Maildienst nog niet ingesteld.';
    save.disabled = false;
    register.disabled = !publicKey || !('PushManager' in window) || !('Notification' in window);
    testEmail.disabled = !data.emailConfigured;
    const registration = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
    const subscription = registration?.pushManager ? await registration.pushManager.getSubscription() : null;
    const onIphone = /iPad|iPhone|iPod/.test(navigator.userAgent);
    const beginscherm = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    const toegestaan = 'Notification' in window && Notification.permission === 'granted';
    const ditToestel = !!subscription && toegestaan;
    testPush.disabled = !publicKey || data.subscriptions === 0 || !ditToestel;
    if(onIphone && !beginscherm){
      register.disabled = true;
      status.textContent += ' Open WerkHub via het beginscherm, niet als Safari-tabblad. Safari > Deel > Zet op beginscherm.';
    }else if(!ditToestel){
      status.textContent += ' Dit toestel is nog niet aangemeld of meldingen zijn geblokkeerd. Gebruik de registratieknop.';
    }else{
      status.textContent += ' Dit toestel heeft meldingstoestemming. Registreer opnieuw als een test niet aankomt.';
    }
    if(data.failures.length) status.textContent += ' Foutcode: ' + data.failures.map(f=>f.last_error||'onbekend').join(', ');
    if(register.disabled) status.textContent += ' Push niet beschikbaar: controleer serverinstellingen en open op iPhone vanuit het beginscherm.';
  }catch(error){
    status.textContent = error.message;
    return;
  }
  save.addEventListener('click', async ()=>{
    save.disabled = true;
    try{
      await reminderApi('settings', {
        daily_email: daily.checked,
        task_email: email.checked,
        task_push: push.checked,
        task_telegram: tgTask.checked,
        daily_telegram: tgDaily.checked,
      });
      status.textContent = 'Instellingen opgeslagen. Gebruik de tests en controleer daarna of de servercontrole recent is.';
    }catch(error){ status.textContent = error.message; }
    finally{ save.disabled = false; }
  });
  register.addEventListener('click', async ()=>{
    register.disabled = true;
    try{
      const permission = await Notification.requestPermission();
      if(permission !== 'granted') throw new Error('Meldingen niet toegestaan. Zet WerkHub aan bij iPhone > Instellingen > Meldingen en probeer opnieuw vanuit het beginscherm.');
      const registration = await navigator.serviceWorker.getRegistration();
      if(!registration?.active) throw new Error('Service worker nog niet actief. Heropen WerkHub vanaf het beginscherm.');
      let subscription = await registration.pushManager.getSubscription();
      if(subscription){
        const key = subscription.options.applicationServerKey;
        const expected = vapidBytes(publicKey);
        const actual = key ? new Uint8Array(key) : null;
        if(!actual || actual.length!==expected.length || actual.some((value,i)=>value!==expected[i])){
          const endpoint = subscription.endpoint;
          if(!await subscription.unsubscribe()) throw new Error('Oude toestelregistratie kon niet worden verwijderd');
          await reminderApi('unsubscribe', {endpoint});
          subscription = null;
        }
      }
      if(!subscription) subscription = await registration.pushManager.subscribe({
        userVisibleOnly:true, applicationServerKey:vapidBytes(publicKey)
      });
      await reminderApi('subscribe', subscription.toJSON());
      push.checked = true;
      testPush.disabled = false;
      await reminderApi('settings', {daily_email:daily.checked, task_email:email.checked, task_push:true});
      status.textContent = 'Dit toestel geregistreerd en push ingeschakeld. Stuur nu een testmelding en controleer ontvangst (ook Focus/Niet storen).';
    }catch(error){ status.textContent = error.message; }
    finally{ register.disabled = false; }
  });
  [[testEmail,'test-email'],[testPush,'test-push']].forEach(([button,action])=>{
    button.addEventListener('click', async ()=>{
      button.disabled = true;
      try{
        await reminderApi(action, {});
        status.textContent = 'Test verstuurd. Controleer je inbox of meldingen.';
      }catch(error){ status.textContent = error.message; }
      finally{ button.disabled = false; }
    });
  });
}

document.getElementById('btnSettings').addEventListener('click', ()=>{
  openSheet(`
    <button class="closex" onclick="closeSheet()">✕</button>
    <h2>⚙️ Instellingen</h2>
    <div class="field"><button class="btn ghost" id="btnReminders" style="width:100%">🔔 Meldingen: Telegram, e-mail, push</button></div>
    <div class="field">
      <label>Anthropic API-key — reserve, meestal niet nodig</label>
      <input type="text" id="fAiKey" value="${escapeHtml(getAiKey())}" placeholder="sk-ant-...">
      <div style="font-size:12px; color:var(--sub); margin-top:6px">
        De AI loopt via de Supabase-proxy, dus dit hoeft normaal niet ingevuld.
        Vul je hier wel iets in, dan wordt dat alleen gebruikt als de proxy niet reageert.
        Blijft dan lokaal op dit toestel.
      </div>
    </div>
    <div class="field">
      <label>🔒 Pincode op Offertes &amp; bonnen</label>
      <input type="password" inputmode="numeric" id="fDocsPin" placeholder="${getDocsPinHash() ? 'ingesteld — leeg laten = ongewijzigd' : 'bijv. 4 cijfers'}">
      <div style="font-size:12px; color:var(--sub); margin-top:6px">
        Schermt de tab af op dit toestel. Je documenten staan in een privé-opslag; losse links werken niet meer.
        ${getDocsPinHash() ? '<a href="#" id="lnkPinWeg" style="color:var(--blue); font-weight:600"> Pincode verwijderen</a>' : ''}
      </div>
    </div>
    <div class="sheet-actions">
      <button class="btn primary" id="btnSaveKey" style="width:100%">Opslaan</button>
      <button class="btn" id="btnLogout" style="width:100%; margin-top:8px;">Uitloggen</button>
    </div>
  `);
  document.getElementById('btnReminders').addEventListener('click', openReminderSettings);
  document.getElementById('btnLogout').addEventListener('click', authLogout);
  const lnk = document.getElementById('lnkPinWeg');
  if(lnk) lnk.addEventListener('click', e=>{
    e.preventDefault(); setDocsPinHash(''); docsOntgrendeld = true;
    closeSheet(); toast('Pincode verwijderd'); toonDocsSlot();
  });
  document.getElementById('btnSaveKey').addEventListener('click', async ()=>{
    setAiKey(document.getElementById('fAiKey').value);
    const pin = document.getElementById('fDocsPin').value.trim();
    if(pin){ setDocsPinHash(await hashPin(pin)); docsOntgrendeld = true; }
    closeSheet(); toast('Instellingen opgeslagen');
  });
});
