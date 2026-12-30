// WerkHub > Outlook: mailt vanaf je eigen Gmail een AGENDA-regel naar je werkadres.
// Plak dit in script.google.com. Zet in Projectinstellingen > Scripteigenschappen:
//   SLEUTEL    een lange willekeurige tekst (dezelfde als het secret OUTLOOK_SCRIPT_KEY in Supabase)
//   ONTVANGER  je werkadres. WerkHub kan de ontvanger niet kiezen.
// Zet die twee nooit in deze code: de repo is openbaar.
var NAMEN_MAX = 60, TEKST_MAX = 1000, BEWAAR_DAGEN = 400;

function doPost(e) {
  var uit;
  try { uit = verwerk(JSON.parse(e.postData.contents)); }
  catch (fout) { uit = { ok: false, fout: 'ongeldig_verzoek' }; }
  return ContentService.createTextOutput(JSON.stringify(uit)).setMimeType(ContentService.MimeType.JSON);
}

function verwerk(v) {
  var props = PropertiesService.getScriptProperties();
  var sleutel = props.getProperty('SLEUTEL'), ontvanger = props.getProperty('ONTVANGER');
  if (!sleutel || sleutel.length < 24 || !ontvanger) return { ok: false, fout: 'script_niet_ingesteld' };
  if (!v || v.sleutel !== sleutel) return { ok: false, fout: 'sleutel_onjuist' };
  if (v.proef === true) return { ok: true, proef: true }; // controle van de koppeling, stuurt niets

  if (!/^[0-9a-f-]{36}$/i.test(String(v.id || ''))) return { ok: false, fout: 'nummer_ongeldig' };
  var tijd = /^\d{4}-\d{2}-\d{2} ([01]\d|2[0-3]):[0-5]\d$/;
  if (!tijd.test(String(v.begin)) || !tijd.test(String(v.eind)) || v.eind <= v.begin) return { ok: false, fout: 'tijd_ongeldig' };
  var naam = String(v.naam || '').replace(/[|\s\u0000-\u001f\u2028\u2029]+/g, ' ').trim().slice(0, NAMEN_MAX).trim() || 'Bezet';
  var tekst = String(v.beschrijving || '').slice(0, TEKST_MAX);

  var slot = LockService.getScriptLock();
  if (!slot.tryLock(10000)) return { ok: false, fout: 'bezig' };
  try {
    // Eén mail per taak per begintijd.
    var kenmerk = 'blok_' + v.id + '_' + v.begin.replace(/\D/g, ''), eerder = props.getProperty(kenmerk);
    if (eerder && eerder.indexOf('klaar') === 0) return { ok: true, dubbel: true };
    // Een vorige keer is hij midden in het versturen gestopt. Niet gokken: liever geen dan twee.
    if (eerder) return { ok: false, fout: 'onzeker' };
    props.setProperty(kenmerk, 'bezig ' + Date.now());
    try { MailApp.sendEmail(ontvanger, ['AGENDA', v.begin, v.eind, naam].join(' | '), tekst || ' '); }
    catch (fout) { props.deleteProperty(kenmerk); return { ok: false, fout: 'gmail_weigert' }; }
    props.setProperty(kenmerk, 'klaar ' + Date.now());
    ruimOp(props);
    return { ok: true };
  } finally { slot.releaseLock(); }
}

// Oude nummers weg, anders raakt de opslag van het script ooit vol.
function ruimOp(props) {
  var alles = props.getProperties(), grens = Date.now() - BEWAAR_DAGEN * 864e5;
  Object.keys(alles).forEach(function (k) {
    if (k.indexOf('blok_') === 0 && Number(alles[k].split(' ')[1]) < grens) props.deleteProperty(k);
  });
}

// Eén keer zelf uitvoeren in de editor: dan vraagt Google om toestemming. Stuurt niets.
function toestemming() { Logger.log('Mails over vandaag: ' + MailApp.getRemainingDailyQuota()); }
