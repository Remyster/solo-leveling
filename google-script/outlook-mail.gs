// WerkHub > Outlook: mailt vanaf je eigen Gmail een AGENDA-regel (blok erin) of een
// BLOKWEG-regel (blok weg, v61) naar je werkadres.
// WerkHub > Google-agenda: zet je taken in je eigen agenda en houdt ze bij (v59).
// Plak dit in script.google.com. Zet in Projectinstellingen > Scripteigenschappen:
//   SLEUTEL    een lange willekeurige tekst (dezelfde als het secret OUTLOOK_SCRIPT_KEY in Supabase)
//   ONTVANGER  je werkadres. WerkHub kan de ontvanger niet kiezen.
//   AGENDA     naam van de Google-agenda voor je taken. Leeg laten mag: dan is het "Werk".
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
  if (v.soort === 'agenda') return agenda(v, props);
  if (v.proef === true) return { ok: true, proef: true }; // controle van de koppeling, stuurt niets

  // Een weghaalmail heeft een nr en geen id. Zo maakt een oude versie van dit script er nooit een nieuw blok van.
  var weg = v.soort === 'blokweg', nummer = String((weg ? v.nr : v.id) || '');
  if (!/^[0-9a-f-]{36}$/i.test(nummer)) return { ok: false, fout: 'nummer_ongeldig' };
  var tijd = /^\d{4}-\d{2}-\d{2} ([01]\d|2[0-3]):[0-5]\d$/;
  if (!tijd.test(String(v.begin)) || !tijd.test(String(v.eind)) || v.eind <= v.begin) return { ok: false, fout: 'tijd_ongeldig' };
  var naam = String(v.naam || '').replace(/[|\s\u0000-\u001f\u2028\u2029]+/g, ' ').trim().slice(0, NAMEN_MAX).trim() || 'Bezet';
  var tekst = String(v.beschrijving || '').slice(0, TEKST_MAX);

  var slot = LockService.getScriptLock();
  if (!slot.tryLock(20000)) return { ok: false, fout: 'bezig' };
  try {
    // Eén mail per nummer per begintijd.
    var kenmerk = (weg ? 'weg_' : 'blok_') + nummer + '_' + v.begin.replace(/\D/g, ''), eerder = props.getProperty(kenmerk);
    if (eerder && eerder.indexOf('klaar') === 0) return { ok: true, dubbel: true, blokweg: weg };
    // Een vorige keer is hij midden in het versturen gestopt. Niet gokken: liever geen dan twee.
    if (eerder) return { ok: false, fout: 'onzeker' };
    props.setProperty(kenmerk, 'bezig ' + Date.now());
    try { MailApp.sendEmail(ontvanger, [weg ? 'BLOKWEG' : 'AGENDA', v.begin, v.eind, naam].join(' | '), weg ? ' ' : tekst || ' '); }
    catch (fout) { props.deleteProperty(kenmerk); return { ok: false, fout: 'gmail_weigert' }; }
    props.setProperty(kenmerk, 'klaar ' + Date.now());
    ruimOp(props);
    return { ok: true, blokweg: weg };
  } finally { slot.releaseLock(); }
}

// ---- Google-agenda ----
// v.actie: 'proef' (bestaat de agenda?), 'zet' (maken of bijwerken) of 'weg'.
// v.nr is het vaste nummer van de afspraak: twee keer hetzelfde vragen geeft nooit twee afspraken.
// Het script raakt alleen afspraken aan die het zelf heeft gemaakt.
function agenda(v, props) {
  var slot = LockService.getScriptLock();
  if (!slot.tryLock(10000)) return { ok: false, fout: 'bezig' };
  try {
    var naam = String(props.getProperty('AGENDA') || 'Werk').trim().toLowerCase();
    var lijst = CalendarApp.getAllOwnedCalendars().filter(function (k) { return k.getName().trim().toLowerCase() === naam; });
    if (lijst.length !== 1) return { ok: false, fout: lijst.length ? 'naam_dubbel' : 'niet_gevonden' };
    if (v.actie === 'proef') return { ok: true, agenda: true };
    var nr = String(v.nr || '');
    if (!/^[0-9a-f-]{36}$/i.test(nr)) return { ok: false, fout: 'nummer_ongeldig' };
    var kal = lijst[0], kenmerk = 'cal_' + nr;
    var oud = String(props.getProperty(kenmerk) || '').split(' ');
    // "nieuw" = vorige keer gestopt tijdens het maken: zoek op die tijd of hij er toch staat.
    var ev = oud[0] === 'nieuw' ? zoekOpNummer(kal, new Date(Number(oud[2])), new Date(Number(oud[1])), nr) : zoekAfspraak(kal, oud[0]);
    if (v.actie === 'weg') {
      if (ev && ev.getStartTime().getTime() > Date.now()) ev.deleteEvent(); // wat al geweest is blijft staan
      props.deleteProperty(kenmerk);
      return { ok: true, agenda: true };
    }
    var tijd = /^\d{4}-\d{2}-\d{2} ([01]\d|2[0-3]):[0-5]\d$/;
    if (v.actie !== 'zet' || !tijd.test(String(v.begin)) || !tijd.test(String(v.eind)) || v.eind <= v.begin) return { ok: false, fout: 'tijd_ongeldig' };
    var begin = Utilities.parseDate(v.begin, 'Europe/Amsterdam', 'yyyy-MM-dd HH:mm'), eind = Utilities.parseDate(v.eind, 'Europe/Amsterdam', 'yyyy-MM-dd HH:mm');
    var titel = String(v.titel || 'Taak').slice(0, 200), waar = String(v.waar || '').slice(0, 200);
    // Aan deze tekst met nummer herkent WerkHub hem, zodat je taak op Vandaag niet dubbel staat.
    var tekst = 'WerkHub-taak\nAanpassen doe je in WerkHub, dan verandert het hier vanzelf mee.\nnr ' + nr;
    if (!ev) ev = zoekOpNummer(kal, begin, eind, nr);
    if (ev) {
      ev.setTime(begin, eind); ev.setTitle(titel); ev.setLocation(waar);
      // Wat je zelf in de beschrijving typte blijft staan.
      var had = String(ev.getDescription() || '');
      if (had.indexOf('nr ' + nr) < 0 || had.indexOf('WerkHub-taak') < 0) ev.setDescription(had ? tekst + '\n\n' + had : tekst);
    } else {
      props.setProperty(kenmerk, 'nieuw ' + eind.getTime() + ' ' + begin.getTime());
      ev = kal.createEvent(titel, begin, eind, { location: waar, description: tekst });
    }
    props.setProperty(kenmerk, ev.getId() + ' ' + eind.getTime());
    ruimOp(props);
    return { ok: true, agenda: true };
  } catch (fout) {
    return { ok: false, fout: /permission|authori[sz]|toestemming|rechten/i.test(String(fout)) ? 'toestemming' : 'google_weigert' };
  } finally { slot.releaseLock(); }
}

function zoekOpNummer(kal, begin, eind, nr) {
  return kal.getEvents(begin, eind).filter(function (x) { return x.getDescription().indexOf('nr ' + nr) >= 0; })[0] || null;
}

// Google geeft een weggegooide afspraak soms nog terug: daarom kijken of hij echt in de agenda staat.
function zoekAfspraak(kal, id) {
  if (!id) return null;
  var ev = kal.getEventById(id);
  if (!ev) return null;
  var er = kal.getEvents(ev.getStartTime(), ev.getEndTime()).some(function (x) { return x.getId() === id; });
  return er ? ev : null;
}

// Oude nummers weg, anders raakt de opslag van het script ooit vol.
function ruimOp(props) {
  var alles = props.getProperties(), grens = Date.now() - BEWAAR_DAGEN * 864e5;
  Object.keys(alles).forEach(function (k) {
    if (/^(blok|weg|cal)_/.test(k) && Number(alles[k].split(' ')[1]) < grens) props.deleteProperty(k);
  });
}

// Eén keer zelf uitvoeren in de editor: dan vraagt Google om toestemming. Stuurt niets.
function toestemming() {
  Logger.log('Mails over vandaag: ' + MailApp.getRemainingDailyQuota());
  Logger.log("Je agenda's: " + CalendarApp.getAllOwnedCalendars().map(function (k) { return k.getName(); }).join(', '));
}
