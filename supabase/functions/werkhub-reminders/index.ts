import webpush from "npm:web-push@3.6.7";

const APP_URL = "https://remyster.github.io/solo-leveling/";
const APP_ORIGIN = new URL(APP_URL).origin;
const cors = {
  "Access-Control-Allow-Origin": APP_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

class HttpError extends Error {
  constructor(status, code) { super(code); this.status = status; }
}

function required(name) {
  const value = Deno.env.get(name);
  if (!value) throw new HttpError(503, `missing_${name}`);
  return value;
}

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status, headers: { ...cors, "Content-Type": "application/json" },
  });
}

async function database(path, options = {}) {
  const response = await fetch(`${required("SUPABASE_URL")}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: required("SUPABASE_SERVICE_ROLE_KEY"),
      Authorization: `Bearer ${required("SUPABASE_SERVICE_ROLE_KEY")}`,
      "Content-Type": "application/json", Prefer: "return=representation",
      ...options.headers,
    },
  });
  if (!response.ok) throw new HttpError(503, `database_${response.status}`);
  const text = await response.text();
  return text ? JSON.parse(text) : [];
}

let ownerCache = null;
let ownerRequest = null;

async function loadOwner() {
  const response = await fetch(
    `${required("SUPABASE_URL")}/auth/v1/admin/users/${required("REMINDER_OWNER_ID")}`,
    { headers: { apikey: required("SUPABASE_SERVICE_ROLE_KEY"),
      Authorization: `Bearer ${required("SUPABASE_SERVICE_ROLE_KEY")}` } },
  );
  if (!response.ok) throw new HttpError(503, "owner_lookup_failed");
  const user = await response.json();
  if (!user.email || !user.email_confirmed_at) throw new HttpError(503, "owner_email_unverified");
  return user;
}

async function owner() {
  const ownerId = required("REMINDER_OWNER_ID");
  if (ownerCache?.id === ownerId && ownerCache.expiresAt > Date.now())
    return ownerCache.user;
  if (!ownerRequest) {
    ownerRequest = loadOwner().then(user => {
      ownerCache = { id: ownerId, user, expiresAt: Date.now() + 15 * 60 * 1000 };
      return user;
    }).finally(() => { ownerRequest = null; });
  }
  return ownerRequest;
}

async function authenticate(request) {
  const token = request.headers.get("Authorization");
  if (!token?.startsWith("Bearer ")) throw new HttpError(401, "login_required");
  const response = await fetch(`${required("SUPABASE_URL")}/auth/v1/user`, {
    headers: { apikey: required("SUPABASE_SERVICE_ROLE_KEY"), Authorization: token },
  });
  if (!response.ok) throw new HttpError(401, "login_required");
  const user = await response.json();
  if (user.id !== required("REMINDER_OWNER_ID")) throw new HttpError(403, "owner_only");
  return user;
}

function subscriptionValid(subscription) {
  if (!subscription || typeof subscription.endpoint !== "string" ||
      subscription.endpoint.length > 4096) return false;
  let url;
  try { url = new URL(subscription.endpoint); } catch { return false; }
  const allowed = url.hostname === "web.push.apple.com" ||
    url.hostname.endsWith(".push.apple.com") || url.hostname === "fcm.googleapis.com" ||
    url.hostname === "updates.push.services.mozilla.com";
  return allowed && url.protocol === "https:" && !url.username && !url.password &&
    ["p256dh", "auth"].every(key => typeof subscription.keys?.[key] === "string" &&
      /^[A-Za-z0-9_-]+={0,2}$/.test(subscription.keys[key]) &&
      subscription.keys[key].length >= 20 && subscription.keys[key].length <= 256);
}

function tomorrowDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Amsterdam", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const part = name => parts.find(p => p.type === name).value;
  const today = `${part("year")}-${part("month")}-${part("day")}`;
  const date = new Date(`${today}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

const hhmm = value => String(value || "").slice(0, 5);
const dayLabel = date => new Intl.DateTimeFormat("nl-NL", {
  timeZone: "Europe/Amsterdam", weekday: "long", day: "numeric", month: "long",
}).format(new Date(`${date}T12:00:00Z`));
const short = (value, max = 90) => {
  const text = String(value || "").trim().replace(/\s+/g, " ");
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

// Haalt de taak, het lijstje of de planning van morgen op, zodat mail en push de naam tonen.
// Teamacties (team_id) blijven bewust neutraal: daar staan geen namen of details in.
async function details(job) {
  if (job.nh_id) {
    const rows = await database(`nh_taken?id=eq.${job.nh_id}&select=titel,datum,tijd`);
    return { prive: rows[0] || null };
  }
  if (job.task_id) {
    const rows = await database(`work_tasks?id=eq.${job.task_id}&select=titel,waar,begin_tijd,eind_tijd,deadline,team_id`);
    return { task: rows[0] || null };
  }
  if (job.item_id) {
    const rows = await database(`work_items?id=eq.${job.item_id}&select=tekst,categorie`);
    return { item: rows[0] || null };
  }
  if (job.kind === "daily_email" || job.kind === "daily_telegram") {
    const date = tomorrowDate();
    const tasks = await database(`work_tasks?project=eq.pwn&status=neq.klaar&deadline=eq.${date}&select=titel,waar,begin_tijd,eind_tijd,team_id&order=begin_tijd.asc.nullslast`);
    return { date, tasks };
  }
  return {};
}

const itemTab = info => info.item?.categorie === "kopen" ? "docs" : "taken";
// Herinnering op een zelf gekozen moment (v56), bij een werktaak of een privétaak.
const isHerinner = kind => kind.startsWith("herinner_");

function message(kind, info = {}) {
  if (isHerinner(kind)) {
    if (info.task?.team_id) return {
      title: "🔔 WerkHub: herinnering aan een teamactie",
      text: `Open WerkHub voor de details.\n\nOpen in WerkHub: ${APP_URL}?tab=taken`,
    };
    const task = info.task || info.prive;
    const titel = short(task?.titel, 200) || "Je hebt een herinnering ingesteld.";
    const datum = task?.deadline || task?.datum, tijd = task?.begin_tijd || task?.tijd;
    const extra = [datum ? `📅 ${dayLabel(datum)}${tijd ? ` om ${hhmm(tijd)}` : ""}` : "",
      task?.waar ? `📍 ${short(task.waar, 120)}` : ""].filter(Boolean).join("\n");
    return { title: `🔔 ${short(titel, 70)}`, text: `${titel}${extra ? `\n${extra}` : ""}\n\nOpen in WerkHub: ${APP_URL}?tab=taken` };
  }
  if (kind === "item_email" || kind === "item_push" || kind === "item_telegram") {
    const text = short(info.item?.tekst, 300);
    return {
      title: text ? `🔔 ${short(text, 70)}` : "WerkHub: herinnering aan je lijstje",
      text: `${text || "Je hebt een herinnering ingesteld bij een notitie."}\n\nOpen in WerkHub: ${APP_URL}?tab=${itemTab(info)}`,
    };
  }
  if (kind === "test_email" || kind === "test_push" || kind === "test_telegram") return {
    title: "WerkHub: testherinnering",
    text: `Dit is een test, geen geplande taakherinnering. ${APP_URL}?tab=taken`,
  };
  if (kind === "daily_email" || kind === "daily_telegram") {
    const tasks = info.tasks || [];
    const date = info.date || tomorrowDate();
    const lines = tasks.map(task => {
      const name = task.team_id ? "Teamactie (details in WerkHub)" : short(task.titel, 120);
      const when = task.begin_tijd ? `${hhmm(task.begin_tijd)}${task.eind_tijd ? `–${hhmm(task.eind_tijd)}` : ""}` : "hele dag";
      const where = !task.team_id && task.waar ? ` · ${short(task.waar, 60)}` : "";
      return `• ${when}  ${name}${where}`;
    });
    return {
      title: tasks.length ? `📅 Morgen: ${tasks.length === 1 ? (tasks[0].team_id ? "1 taak" : short(tasks[0].titel, 60)) : `${tasks.length} taken`}` : "📅 Morgen: niks gepland",
      text: `Planning voor ${dayLabel(date)}:\n\n${lines.length ? lines.join("\n") : "Geen taken met deze datum."}\n\nControleer ook je echte agenda.\nOpen in WerkHub: ${APP_URL}?tab=taken&datum=${date}`,
    };
  }
  const task = info.task;
  if (!task || task.team_id) return {
    title: "⏰ WerkHub: een taak begint over 45 minuten",
    text: `Een geplande taak begint binnenkort. Open WerkHub voor de details. ${APP_URL}?tab=taken`,
  };
  const when = `${hhmm(task.begin_tijd)}${task.eind_tijd ? `–${hhmm(task.eind_tijd)}` : ""}`;
  return {
    title: `⏰ ${hhmm(task.begin_tijd)} ${short(task.titel, 70)}`,
    text: `${short(task.titel, 200)}\nOm ${when}${task.waar ? `\nWaar: ${short(task.waar, 120)}` : ""}\n\nBegint over ongeveer 45 minuten.\nOpen in WerkHub: ${APP_URL}?tab=taken`,
  };
}

async function sendEmail(user, job) {
  const content = message(job.kind, await details(job));
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${required("RESEND_API_KEY")}`,
      "Content-Type": "application/json", "Idempotency-Key": `werkhub-${job.id}` },
    body: JSON.stringify({
      from: required("REMINDER_EMAIL_FROM"), to: [user.email],
      subject: content.title, text: content.text,
    }),
  });
  if (!response.ok) throw new HttpError(503, `email_${response.status}`);
}

async function sendPush(userId, job) {
  webpush.setVapidDetails(required("VAPID_SUBJECT"),
    required("VAPID_PUBLIC_KEY"), required("VAPID_PRIVATE_KEY"));
  const subscriptions = await database(`work_push_subscriptions?user_id=eq.${userId}`);
  if (!subscriptions.length) throw new HttpError(503, "push_no_subscription");
  const info = await details(job);
  const content = message(job.kind, info);
  let delivered = 0;
  let retry = false;
  for (const subscription of subscriptions) {
    try {
      await webpush.sendNotification({
        endpoint: subscription.endpoint,
        keys: { p256dh: subscription.p256dh, auth: subscription.auth },
      }, JSON.stringify({ title: content.title, body: content.text,
        tab: job.kind === "item_push" ? itemTab(info) : "taken",
        tag: `werkhub-${job.id}` }), { TTL: 3600, timeout: 10000 });
      delivered++;
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) {
        await database(`work_push_subscriptions?id=eq.${subscription.id}`, { method: "DELETE" });
      } else {
        retry = true;
      }
    }
  }
  if (retry || !delivered) throw new HttpError(503, "push_delivery_failed");
}

// ============ OUTLOOK (v57) ============
// Een taak met begintijd gaat via een Google Apps Script (mailt vanaf Remy's Gmail) naar de
// Power Automate-stroom die er een blok in Outlook van maakt. Nooit via Resend.
const plusUur = (datum, tijd) => {
  const d = new Date(`${datum}T${tijd}:00Z`);
  d.setUTCHours(d.getUTCHours() + 1);
  return d.toISOString().slice(0, 16).replace("T", " ");
};
// Kloktijden zijn Nederlandse tijd en gaan ongewijzigd mee. Pure functie, ook getest in Node.
function outlookInhoud(task) {
  const begin = hhmm(task.begin_tijd), eind = hhmm(task.eind_tijd);
  const eigen = String(task.outlook_naam || "").replace(/[|\s]+/g, " ").trim().slice(0, 60).trim();
  const kaal = !!task.team_id || !eigen || eigen.toLowerCase() === "bezet";
  // Een toegevoegde werkmail staat onderaan de notitie, vanaf deze regel (mailNotitieBlok in js/mail.js).
  const notitie = String(task.notitie || "").split(/^📧 Mail van /m)[0].trim();
  return {
    naam: kaal ? "Bezet" : eigen,
    beschrijving: kaal ? "" : [short(task.titel, 200), task.waar ? `Waar: ${short(task.waar, 200)}` : "", notitie]
      .filter(Boolean).join("\n").slice(0, 1000),
    begin: `${task.deadline} ${begin}`,
    eind: eind > begin ? `${task.deadline} ${eind}` : plusUur(task.deadline, begin),
  };
}

async function outlookScript(inhoud, soort = "outlook") {
  const url = required("OUTLOOK_SCRIPT_URL"), sleutel = required("OUTLOOK_SCRIPT_KEY");
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) throw new HttpError(503, `${soort}_url_ongeldig`);
  let data = null;
  try {
    // Apps Script leest geen headers: de sleutel gaat in de body. Het antwoord komt via een omleiding.
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...inhoud, sleutel }), signal: AbortSignal.timeout(25_000) });
    data = JSON.parse(await response.text());
  } catch { throw new HttpError(503, `${soort}_geen_antwoord`); }
  // Het script van v57 kent de agenda niet en struikelt dan over het ontbrekende nummer.
  if (soort === "agenda" && inhoud.actie === "proef" && data?.fout === "nummer_ongeldig") throw new HttpError(503, "agenda_script_oud");
  // Ook bij een fout geeft Google vaak 200: alleen ok:true telt.
  if (data?.ok !== true) throw new HttpError(503, `${soort}_${/^[a-z_]{1,40}$/.test(data?.fout || "") ? data.fout : "geweigerd"}`);
  if (soort === "agenda" && data.agenda !== true) throw new HttpError(503, "agenda_script_oud");
}

async function deliverOutlook(taskId = null) {
  const jobs = await database("rpc/work_claim_outlook", { method: "POST",
    body: JSON.stringify({ p_user_id: required("REMINDER_OWNER_ID"), p_task_id: taskId }) });
  let sent = 0, failed = 0;
  for (const job of jobs) {
    let stand;
    try {
      const rows = await database(`work_tasks?id=eq.${job.task_id}&select=project,titel,waar,notitie,deadline,begin_tijd,eind_tijd,team_id,status,outlook_blok,outlook_naam`);
      const settings = await database(`work_reminder_settings?user_id=eq.${job.user_id}&select=outlook_aan`);
      const task = rows[0], moment = new Date(job.due_at).getTime();
      // Vlak voor versturen nog eens kijken: intussen kan hij verzet, klaar of begonnen zijn.
      const klopt = settings[0]?.outlook_aan && task && task.project === "pwn" && task.outlook_blok && task.status !== "klaar" && task.deadline && task.begin_tijd &&
        moment > Date.now() && amsterdamMoment(task.deadline, task.begin_tijd).getTime() === moment;
      if (!klopt) stand = { status: "cancelled" };
      else {
        // Nummer van de taak, niet van de opdracht: na verwijderen en Ongedaan is de opdracht nieuw,
        // maar taak plus begintijd blijven gelijk. Zo weigert het script een tweede blok.
        await outlookScript({ id: job.task_id, ...outlookInhoud(task) });
        stand = { status: "sent", sent_at: new Date().toISOString(), last_error: null };
        sent++;
      }
    } catch (error) {
      failed++;
      const code = error instanceof HttpError ? error.message : "delivery_failed";
      // "onzeker" niet herhalen: dat zou een tweede blok kunnen geven.
      stand = { status: code === "outlook_onzeker" || job.attempts >= 5 ? "failed" : "pending", last_error: code };
    }
    // Intussen geannuleerd of teruggedraaid? Dan mag alleen "verstuurd" dat nog overschrijven.
    const alleenBezig = stand.status === "sent" ? "" : "&status=eq.sending";
    try { await database(`work_reminder_jobs?id=eq.${job.id}${alleenBezig}`, { method: "PATCH", body: JSON.stringify(stand) }); }
    catch { console.error("werkhub-outlook", "stand_niet_bewaard"); } // volgende ronde antwoordt het script "dubbel"
  }
  return { sent, failed };
}

// ============ GOOGLE-AGENDA (v59) ============
// De database vergelijkt je taken met wat er in Google staat (work_claim_agenda). Hier alleen uitvoeren.
async function deliverAgenda() {
  let gedaan = 0, mislukt = 0;
  const stop = Date.now() + 60_000; // de rest pakt de volgende ronde
  for (let ronde = 0; ronde < 40 && Date.now() < stop; ronde++) {
    const werk = await database("rpc/work_claim_agenda", { method: "POST", body: JSON.stringify({ p_user_id: required("REMINDER_OWNER_ID") }) });
    if (!werk.length) break;
    for (const w of werk) {
      let fout = null;
      try {
        await outlookScript({ soort: "agenda", actie: w.actie, nr: w.id, titel: w.titel, waar: w.waar, begin: w.begin_op, eind: w.eind_op }, "agenda");
        gedaan++;
      } catch (error) { mislukt++; fout = error instanceof HttpError ? error.message : "agenda_mislukt"; }
      try { await database("rpc/work_klaar_agenda", { method: "POST", body: JSON.stringify({ p_id: w.id, p_hash: w.hash, p_begin: w.begin_op, p_fout: fout }) }); }
      catch { console.error("werkhub-agenda", "stand_niet_bewaard"); } // over 5 minuten opnieuw; het script maakt hem niet dubbel
      if (fout === "agenda_geen_antwoord") return { gedaan, mislukt }; // Google ligt eruit: niet blijven wachten
    }
  }
  return { gedaan, mislukt };
}

async function deliverJobs() {
  const userId = required("REMINDER_OWNER_ID");
  const jobs = await database("rpc/work_claim_reminders", {
    method: "POST", body: JSON.stringify({ p_user_id: userId }),
  });
  let sent = 0, failed = 0;
  for (const job of jobs) {
    // Een Outlook-blok waarvan de begintijd voorbij is, komt hier ook langs. Nooit mailen via Resend.
    if (job.kind === "outlook_blok") {
      try { await database(`work_reminder_jobs?id=eq.${job.id}`, { method: "PATCH", body: JSON.stringify({ status: "cancelled" }) }); }
      catch { console.error("werkhub-outlook", "annuleren_mislukt"); }
      continue;
    }
    try {
      if (job.kind.endsWith("_push")) await sendPush(userId, job);
      else if (job.kind.endsWith("_telegram")) await sendTelegramJob(userId, job);
      else await sendEmail(await owner(), job);
      await database(`work_reminder_jobs?id=eq.${job.id}`, {
        method: "PATCH", body: JSON.stringify({
          status: "sent", sent_at: new Date().toISOString(), last_error: null,
        }),
      });
      sent++;
    } catch (error) {
      failed++;
      // Alleen een foutcode bewaren, nooit adressen, pushkeys of taakinhoud.
      await database(`work_reminder_jobs?id=eq.${job.id}`, {
        method: "PATCH", body: JSON.stringify({
          status: job.attempts >= 5 ? "failed" : "pending",
          last_error: error instanceof HttpError ? error.message : "delivery_failed",
        }),
      });
    }
  }
  return { sent, failed };
}

// ============ TELEGRAM (v44, twee telefoons sinds v45) ============
// Eén bot van Remy zelf. Het token staat in work_telegram (alleen de server leest het).
// Twee chats: werk (chat_id) krijgt de taken overdag, privé (chat_id_prive) het overzicht
// voor morgen. Koppelen via /start <code> of door de code naar de bot te sturen.
// Knoppen onder een melding werken direct op WerkHub: ✅ Klaar, ⏰ later.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function tgCall(token, method, payload) {
  let response;
  try {
    response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(15_000),
    });
  } catch { throw new HttpError(503, "telegram_unreachable"); }
  let data = null;
  try { data = await response.json(); } catch { /* leeg */ }
  if (!response.ok || !data?.ok) {
    if (response.status === 401 || response.status === 404) throw new HttpError(400, "telegram_token_invalid");
    if (response.status === 403) throw new HttpError(503, "telegram_blocked_by_user");
    throw new HttpError(503, `telegram_${response.status}`);
  }
  return data.result;
}

async function telegramRow(userId) {
  const rows = await database(`work_telegram?user_id=eq.${userId}`);
  return rows[0] || null;
}

const randomHex = bytes => Array.from(crypto.getRandomValues(new Uint8Array(bytes)),
  b => b.toString(16).padStart(2, "0")).join("");

function amsterdamParts(date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Amsterdam", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  const p = name => parts.find(x => x.type === name).value;
  return { date: `${p("year")}-${p("month")}-${p("day")}`, time: `${p("hour")}:${p("minute")}` };
}
const todayDate = () => amsterdamParts(new Date()).date;
const klok = date => amsterdamParts(date).time;

// Datum + tijd in Nederlandse tijd -> echt moment (werkt ook rond zomer/wintertijd).
function amsterdamMoment(date, time) {
  const guess = new Date(`${date}T${hhmm(time)}:00Z`);
  const local = amsterdamParts(guess);
  const asUtc = new Date(`${local.date}T${local.time}:00Z`);
  return new Date(guess.getTime() - (asUtc.getTime() - guess.getTime()));
}

function plusRitme(iso, herhaling) {
  const d = new Date(`${iso}T12:00:00Z`);
  if (herhaling === "dagelijks") d.setUTCDate(d.getUTCDate() + 1);
  else if (herhaling === "wekelijks") d.setUTCDate(d.getUTCDate() + 7);
  else if (herhaling === "tweewekelijks") d.setUTCDate(d.getUTCDate() + 14);
  else if (herhaling === "maandelijks") d.setUTCMonth(d.getUTCMonth() + 1);
  else return null;
  return d.toISOString().slice(0, 10);
}
// Zelfde als volgendeInRitme() in js/projecten.js: in het ritme, eerste dag na vandaag.
function volgendeInRitme(task) {
  const today = todayDate();
  let d = plusRitme(task.ritme_datum || task.deadline || today, task.herhaling);
  for (let i = 0; i < 400 && d && d <= today; i++) d = plusRitme(d, task.herhaling);
  return d;
}

// Zelfde als schuifHerinnering() in js/projecten.js: schuift evenveel dagen mee, op dezelfde kloktijd.
function schuifHerinnering(task, nieuweDatum) {
  if (!task.herinner_at) return {};
  const dag = d => new Date(`${d}T12:00:00Z`).getTime();
  const h = amsterdamParts(new Date(task.herinner_at));
  const datum = new Date(dag(h.date) + dag(nieuweDatum) - dag(task.deadline || todayDate())).toISOString().slice(0, 10);
  return { herinner_at: amsterdamMoment(datum, h.time).toISOString() };
}

const openKnop = tab => [{ text: "📲 Open WerkHub", url: `${APP_URL}?tab=${tab}` }];
const zonderLink = text => text.split("\n").filter(line => !line.includes(APP_URL)).join("\n").trim();

function taskTelegram(taskId, task) {
  if (!task || task.team_id) return {
    text: "⏰ Er begint zo een geplande taak. Open WerkHub voor de details.",
    keyboard: [openKnop("taken")],
  };
  const start = amsterdamMoment(task.deadline, task.begin_tijd);
  const min = Math.round((start.getTime() - Date.now()) / 60000);
  const wanneer = min > 1 ? `Over ${min} min` : min >= -1 ? "Nu" : `Al ${-min} min bezig`;
  const tijd = `${hhmm(task.begin_tijd)}${task.eind_tijd ? `–${hhmm(task.eind_tijd)}` : ""}`;
  return {
    text: `⏰ ${wanneer}: ${short(task.titel, 200)}\n🕐 ${tijd}${task.waar ? `\n📍 ${short(task.waar, 120)}` : ""}`,
    keyboard: [
      [{ text: "✅ Klaar", callback_data: `k:${taskId}` },
       { text: "⏰ 15 min", callback_data: `s:${taskId}:15` },
       { text: "⏰ 1 uur", callback_data: `s:${taskId}:60` }],
      openKnop("taken"),
    ],
  };
}

// Privé valt terug op werk en andersom, zodat er nooit iets in het niets verdwijnt.
const chatVoor = (tg, doel) => doel === "prive"
  ? (tg?.chat_id_prive || tg?.chat_id) : (tg?.chat_id || tg?.chat_id_prive);
const mijnChats = tg => [tg?.chat_id, tg?.chat_id_prive].filter(Boolean).map(Number);

async function sendTelegram(userId, text, keyboard, doel = "werk") {
  const tg = await telegramRow(userId);
  const chat = chatVoor(tg, doel);
  if (!tg?.bot_token || !chat) throw new HttpError(503, "telegram_not_linked");
  await tgCall(tg.bot_token, "sendMessage", {
    chat_id: chat, text: text.slice(0, 4000),
    disable_web_page_preview: true,
    ...(keyboard ? { reply_markup: { inline_keyboard: keyboard } } : {}),
  });
}

async function sendTelegramJob(userId, job) {
  const info = await details(job);
  if (job.kind === "task_telegram") {
    const { text, keyboard } = taskTelegram(job.task_id, info.task);
    return sendTelegram(userId, text, keyboard);
  }
  const content = message(job.kind, info);
  if (isHerinner(job.kind)) {
    const id = job.task_id || job.nh_id, p = job.nh_id ? "p" : "w";
    return sendTelegram(userId, info.task?.team_id ? content.title : `🔔 ${zonderLink(content.text)}`, [
      [{ text: "✅ Klaar", callback_data: `${p === "p" ? "kp" : "k"}:${id}` },
       { text: "⏰ 15 min", callback_data: `h${p}:${id}:15` },
       { text: "⏰ 1 uur", callback_data: `h${p}:${id}:60` }],
      openKnop("taken"),
    ], job.nh_id ? "prive" : "werk");
  }
  const keyboard = job.kind === "item_telegram"
    ? [[{ text: "⏰ 15 min", callback_data: `i:${job.item_id}:15` },
        { text: "⏰ 1 uur", callback_data: `i:${job.item_id}:60` }], openKnop(itemTab(info))]
    : [openKnop("taken")];
  return sendTelegram(userId, `${content.title}\n\n${zonderLink(content.text)}`, keyboard,
    job.kind === "daily_telegram" ? "prive" : "werk");
}

const CODE_TEKENS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const koppelCode = () => Array.from(crypto.getRandomValues(new Uint8Array(6)),
  b => CODE_TEKENS[b % CODE_TEKENS.length]).join("");

async function telegramSetup(userId, token, doel) {
  const existing = await telegramRow(userId);
  token = token || existing?.bot_token;
  if (!token || !/^\d{5,12}:[A-Za-z0-9_-]{30,60}$/.test(token)) throw new HttpError(400, "telegram_token_invalid");
  const me = await tgCall(token, "getMe", {});
  const secret = existing?.bot_token === token && existing.webhook_secret ? existing.webhook_secret : randomHex(24);
  await tgCall(token, "setWebhook", {
    url: `${required("SUPABASE_URL")}/functions/v1/werkhub-reminders/telegram`,
    secret_token: secret, allowed_updates: ["message", "callback_query"],
  });
  const code = koppelCode();
  const nu = new Date().toISOString();
  const sameBot = existing?.bot_username === me.username;
  const row = {
    user_id: userId, bot_token: token, bot_username: me.username, webhook_secret: secret, updated_at: nu,
    chat_id: sameBot ? existing.chat_id : null, linked_at: sameBot ? existing.linked_at : null,
    chat_id_prive: sameBot ? existing.chat_id_prive : null, linked_prive_at: sameBot ? existing.linked_prive_at : null,
  };
  if (doel === "prive") { row.link_code_prive = code; row.link_code_prive_at = nu; }
  else { row.link_code = code; row.link_code_at = nu; }
  await database("work_telegram?on_conflict=user_id", {
    method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(row),
  });
  return { bot: me.username, doel: doel === "prive" ? "prive" : "werk", code,
    link: `https://t.me/${me.username}?start=${code}` };
}

async function editAfter(tg, msg, regel) {
  if (!msg?.message_id || !msg.chat?.id) return;
  try {
    await tgCall(tg.bot_token, "editMessageText", {
      chat_id: msg.chat.id, message_id: msg.message_id,
      text: `${msg.text || ""}\n\n${regel}`.slice(0, 4000), disable_web_page_preview: true,
      reply_markup: { inline_keyboard: [openKnop("taken")] },
    });
  } catch { /* oud bericht: dan blijft het zoals het was */ }
}

async function handleCallback(tg, ownerId, cb) {
  const [soort, id, minuten] = String(cb.data || "").split(":");
  const min = Math.min(Math.max(Number(minuten) || 15, 5), 240);
  if (!UUID.test(id || "")) return "Onbekende knop";
  if (soort === "k") {
    const rows = await database(`work_tasks?id=eq.${id}&select=id,titel,status,herhaling,deadline,ritme_datum,team_id,herinner_at`);
    const task = rows[0];
    if (!task) return "Deze taak bestaat niet meer";
    if (task.team_id) return "Teamactie: vink hem af in WerkHub";
    if (task.status === "klaar") { await editAfter(tg, cb.message, "✅ Was al klaar"); return "Was al klaar"; }
    const vast = task.herhaling && task.herhaling !== "eenmalig";
    if (vast) {
      const volgende = volgendeInRitme(task);
      await database(`work_tasks?id=eq.${id}`, { method: "PATCH", headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ deadline: volgende, ritme_datum: null, ...schuifHerinnering(task, volgende), status: "backlog", updated_at: new Date().toISOString() }) });
      await editAfter(tg, cb.message, `✅ Gedaan om ${klok(new Date())}. Volgende keer ${dayLabel(volgende)}.`);
      return "Gedaan!";
    }
    await database(`work_tasks?id=eq.${id}`, { method: "PATCH", headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ status: "klaar", updated_at: new Date().toISOString() }) });
    await editAfter(tg, cb.message, `✅ Klaar om ${klok(new Date())}`);
    return "Klaar! 💪";
  }
  if (soort === "kp") {
    const rows = await database(`nh_taken?id=eq.${id}`, { method: "PATCH",
      body: JSON.stringify({ klaar: true, klaar_op: new Date().toISOString(), updated_at: new Date().toISOString() }) });
    if (!rows.length) return "Deze taak bestaat niet meer";
    await editAfter(tg, cb.message, `✅ Klaar om ${klok(new Date())}`);
    return "Klaar! 💪";
  }
  if (soort === "hw" || soort === "hp") {
    const tot = new Date(Date.now() + min * 60000);
    const open = soort === "hp" ? "nh_taken?klaar=is.false" : "work_tasks?status=neq.klaar";
    const rows = await database(`${open}&id=eq.${id}&select=id`);
    if (!rows.length) return "Deze taak is al klaar of bestaat niet meer";
    // Een losse extra melding. Het gekozen moment op de taak blijft staan, anders schuift een
    // vaste taak elke keer een kwartier op.
    await database("work_reminder_jobs", { method: "POST", headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ user_id: ownerId, [soort === "hp" ? "nh_id" : "task_id"]: id, kind: "herinner_telegram", due_at: tot.toISOString() }) });
    await editAfter(tg, cb.message, `⏰ Ik meld me weer rond ${klok(tot)}`);
    return `Oké, rond ${klok(tot)}`;
  }
  if (soort === "s") {
    const tot = new Date(Date.now() + min * 60000);
    await database("work_reminder_jobs", { method: "POST", headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ user_id: ownerId, task_id: id, kind: "task_telegram", due_at: tot.toISOString() }) });
    await editAfter(tg, cb.message, `⏰ Ik meld me weer rond ${klok(tot)}`);
    return `Oké, rond ${klok(tot)}`;
  }
  if (soort === "i") {
    const tot = new Date(Date.now() + min * 60000);
    await database(`work_items?id=eq.${id}&herinner_user_id=eq.${ownerId}`, { method: "PATCH",
      headers: { Prefer: "return=minimal" }, body: JSON.stringify({ herinner_at: tot.toISOString() }) });
    await editAfter(tg, cb.message, `⏰ Ik meld me weer rond ${klok(tot)}`);
    return `Oké, rond ${klok(tot)}`;
  }
  return "Onbekende knop";
}

async function handleTelegram(request) {
  const ownerId = required("REMINDER_OWNER_ID");
  const tg = await telegramRow(ownerId);
  if (!tg?.webhook_secret || request.headers.get("x-telegram-bot-api-secret-token") !== tg.webhook_secret)
    return new Response("forbidden", { status: 401 });
  let update = null;
  try { update = await request.json(); } catch { return new Response("ok"); }
  try {
    const chats = mijnChats(tg);
    if (update?.callback_query) {
      const cb = update.callback_query;
      const chatId = Number(cb.message?.chat?.id);
      const vanRemy = chats.includes(chatId) && Number(cb.from?.id) === chatId;
      const antwoord = vanRemy ? await handleCallback(tg, ownerId, cb) : "Niet gekoppeld";
      await tgCall(tg.bot_token, "answerCallbackQuery", { callback_query_id: cb.id, text: antwoord });
    } else if (update?.message?.chat?.type === "private") {
      const msg = update.message;
      const text = String(msg.text || "").trim();
      const chatId = Number(msg.chat.id);
      // Koppelen: "/start CODE" via de link, of de code los intypen op de andere telefoon.
      const code = (text.startsWith("/start") ? (text.split(/\s+/)[1] || "") : text).toUpperCase();
      const vers = at => at && Date.now() - new Date(at).getTime() < 60 * 60000;
      const doel = code && code === String(tg.link_code || "").toUpperCase() && vers(tg.link_code_at) ? "werk"
        : code && code === String(tg.link_code_prive || "").toUpperCase() && vers(tg.link_code_prive_at) ? "prive" : null;
      if (doel) {
        const nu = new Date().toISOString();
        await database(`work_telegram?user_id=eq.${ownerId}`, { method: "PATCH", headers: { Prefer: "return=minimal" },
          body: JSON.stringify(doel === "prive"
            ? { chat_id_prive: chatId, linked_prive_at: nu, link_code_prive: null, updated_at: nu }
            : { chat_id: chatId, linked_at: nu, link_code: null, updated_at: nu }) });
        // Koppelen = de bijbehorende meldingen aan. Niet afhankelijk van een open scherm in de app.
        await database(`work_reminder_settings?user_id=eq.${ownerId}`, { method: "PATCH", headers: { Prefer: "return=minimal" },
          body: JSON.stringify(doel === "prive" ? { daily_telegram: true } : { task_telegram: true }) });
        await tgCall(tg.bot_token, "sendMessage", { chat_id: chatId,
          text: doel === "prive"
            ? "✅ Gekoppeld als je privé-telefoon.\n\nHier komt elke avond om 20:00 je overzicht voor morgen.\n\nStuur je mij een bericht, dan zet ik het bij Taken in Nog te sorteren."
            : "✅ Gekoppeld als je werk-telefoon.\n\nHier krijg je je taken overdag, met knoppen om meteen af te vinken of uit te stellen.\n\nStuur je mij een bericht, dan zet ik het bij Taken in Nog te sorteren." });
      } else if (text.startsWith("/start")) {
        if (chats.includes(chatId)) await tgCall(tg.bot_token, "sendMessage", { chat_id: chatId, text: "Je bent al gekoppeld. 👍" });
      } else if (chats.includes(chatId) && text) {
        await database("work_items", { method: "POST", headers: { Prefer: "return=minimal" },
          body: JSON.stringify({ type: "tekst", tekst: text.slice(0, 4000), urgent: false, categorie: "inbox", gesorteerd: false }) });
        await tgCall(tg.bot_token, "sendMessage", { chat_id: chatId, reply_to_message_id: msg.message_id,
          text: "📥 Staat bij Nog te sorteren.", reply_markup: { inline_keyboard: [openKnop("taken")] } });
      } else if (chats.includes(chatId)) {
        await tgCall(tg.bot_token, "sendMessage", { chat_id: chatId, text: "Ik kan alleen tekst bewaren." });
      }
    }
  } catch (error) {
    console.error("werkhub-telegram", error instanceof HttpError ? error.message : "update_failed");
  }
  // Altijd 200: anders blijft Telegram dezelfde update opnieuw sturen.
  return new Response("ok");
}

Deno.serve(async request => {
  if (request.method === "OPTIONS") return new Response(null, { headers: cors });
  try {
    const action = new URL(request.url).pathname.split("/").pop();
    if (action === "telegram" && request.method === "POST") return await handleTelegram(request);
    if (action === "dispatch") {
      if (request.method !== "POST") throw new HttpError(405, "method_not_allowed");
      if (request.headers.get("x-reminder-secret") !== required("REMINDER_CRON_SECRET"))
        throw new HttpError(401, "scheduler_only");
      const reminder = await deliverJobs();
      // Los van de herinneringen: ontbreekt de Outlook-migratie, dan gaan die gewoon door.
      let outlook = null;
      try { outlook = await deliverOutlook(); }
      catch (error) { console.error("werkhub-outlook", error instanceof HttpError ? error.message : "failed"); }
      let agenda = null;
      try { agenda = await deliverAgenda(); }
      catch (error) { console.error("werkhub-agenda", error instanceof HttpError ? error.message : "failed"); }
      return json({ reminder, outlook, agenda });
    }
    const user = await authenticate(request);
    if (action === "status" && request.method === "GET") {
      const settings = await database(`work_reminder_settings?user_id=eq.${user.id}`);
      const subscriptions = await database(
        `work_push_subscriptions?user_id=eq.${user.id}&select=id`,
      );
      const failures = await database(
        `work_reminder_jobs?user_id=eq.${user.id}&status=eq.failed&select=kind,last_error&limit=5`,
      );
      const tg = await telegramRow(user.id);
      return json({ settings: settings[0] || null,
        subscriptions: subscriptions.length, failures,
        vapidPublicKey: Deno.env.get("VAPID_PUBLIC_KEY") || null,
        emailConfigured: !!Deno.env.get("RESEND_API_KEY") && !!Deno.env.get("REMINDER_EMAIL_FROM"),
        telegram: { hasBot: !!tg?.bot_token, bot: tg?.bot_username || null,
          linked: !!tg?.chat_id, linkedPrive: !!tg?.chat_id_prive },
      });
    }
    if (request.method !== "POST") throw new HttpError(405, "method_not_allowed");
    let body;
    try { body = await request.json(); }
    catch { throw new HttpError(400, "invalid_json"); }
    if (!body || typeof body !== "object" || Array.isArray(body))
      throw new HttpError(400, "invalid_body");
    if (action === "outlook") {
      if (body.taak !== undefined && !UUID.test(String(body.taak))) throw new HttpError(400, "invalid_task");
      return json(await deliverOutlook(body.taak || null));
    }
    if (action === "agenda") return json(await deliverAgenda());
    if (action === "agenda-aan") {
      if (typeof body.aan !== "boolean") throw new HttpError(400, "invalid_settings");
      if (body.aan) await outlookScript({ soort: "agenda", actie: "proef" }, "agenda");
      await database("rpc/work_zet_agenda", { method: "POST", body: JSON.stringify({ p_user_id: user.id, p_aan: body.aan }) });
      return json({ aan: body.aan });
    }
    if (action === "outlook-aan") {
      if (typeof body.aan !== "boolean") throw new HttpError(400, "invalid_settings");
      if (body.aan) await outlookScript({ proef: true }); // controleert adres en sleutel, stuurt geen mail
      await database("work_reminder_settings?on_conflict=user_id", {
        method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({ user_id: user.id, outlook_aan: body.aan }),
      });
      return json({ aan: body.aan });
    }
    if (action === "settings") {
      const reminderKeys = ["daily_email", "task_email", "task_push", "task_telegram", "daily_telegram"];
      for (const key of reminderKeys) {
        if (Object.prototype.hasOwnProperty.call(body, key) && typeof body[key] !== "boolean")
          throw new HttpError(400, "invalid_settings");
      }
      if (body.daily_email || body.task_email) {
        required("RESEND_API_KEY"); required("REMINDER_EMAIL_FROM");
        await owner();
      }
      if (body.task_push) {
        required("VAPID_PUBLIC_KEY"); required("VAPID_PRIVATE_KEY"); required("VAPID_SUBJECT");
        const subscriptions = await database(`work_push_subscriptions?user_id=eq.${user.id}&select=id`);
        if (!subscriptions.length) throw new HttpError(400, "enable_push_on_device_first");
      }
      if (body.task_telegram || body.daily_telegram) {
        const tg = await telegramRow(user.id);
        if (!chatVoor(tg, "werk")) throw new HttpError(400, "telegram_not_linked");
      }
      const row = { user_id: user.id,
        daily_email: !!body.daily_email, task_email: !!body.task_email, task_push: !!body.task_push };
      // Telegram alleen meesturen als het in het verzoek staat, zodat de oude
      // "push registreren"-knop de Telegram-keuze niet stil uitzet.
      for (const key of ["task_telegram", "daily_telegram"])
        if (Object.prototype.hasOwnProperty.call(body, key)) row[key] = body[key];
      const reminderSettings = await database("work_reminder_settings?on_conflict=user_id", {
        method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=representation" },
        body: JSON.stringify(row),
      });
      return json({ reminder: reminderSettings });
    }
    if (action === "telegram-setup") {
      if (body.token !== undefined && typeof body.token !== "string") throw new HttpError(400, "telegram_token_invalid");
      return json(await telegramSetup(user.id, (body.token || "").trim(), body.doel === "prive" ? "prive" : "werk"));
    }
    if (action === "test-telegram") {
      const doel = body.doel === "prive" ? "prive" : "werk";
      await sendTelegram(user.id, doel === "prive"
        ? "✅ WerkHub-test (privé): hier komt om 20:00 je overzicht voor morgen."
        : "✅ WerkHub-test (werk): hier komen je taken overdag.", [openKnop("taken")], doel);
      return json({ accepted: true });
    }
    if (action === "subscribe") {
      if (!subscriptionValid(body)) throw new HttpError(400, "invalid_subscription");
      await database("work_push_subscriptions?on_conflict=endpoint", {
        method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=representation" },
        body: JSON.stringify({ user_id: user.id, endpoint: body.endpoint,
          p256dh: body.keys.p256dh, auth: body.keys.auth }),
      });
      return json({ saved: true });
    }
    if (action === "unsubscribe") {
      if (typeof body.endpoint !== "string") throw new HttpError(400, "invalid_subscription");
      await database(`work_push_subscriptions?user_id=eq.${user.id}&endpoint=eq.${encodeURIComponent(body.endpoint)}`,
        { method: "DELETE" });
      return json({ removed: true });
    }
    if (action === "test-email") {
      const userDetails = await owner();
      await sendEmail(userDetails, { id: crypto.randomUUID(), kind: "test_email" });
      return json({ accepted: true });
    }
    if (action === "test-push") {
      await sendPush(user.id, { id: crypto.randomUUID(), kind: "test_push" });
      return json({ accepted: true });
    }
    throw new HttpError(404, "unknown_action");
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    const code = error instanceof HttpError ? error.message : "request_failed";
    console.error("werkhub-reminders", status, code);
    return json({ error: code }, status);
  }
});
