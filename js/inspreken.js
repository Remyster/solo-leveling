// ============ INSPREKEN ============
// Zelfde weg als de iPad Werkplek: opname wordt WAV (16 kHz mono) en gaat via werkplek-ai naar
// Gemini, die hem uitschrijft. Werkt ook op de iPhone vanaf het beginscherm. Maximaal 2 minuten.
const INSPREEK_MAX = 120, INSPREEK_RATE = 16000;
const INSPREEK_AKKOORD = 'remy-ipad-ai-voice-consent'; // zelfde akkoord als in de Werkplek
let inspreekStop = null;

function inspreekAkkoord(){
  try{ if(localStorage.getItem(INSPREEK_AKKOORD) === '1') return true; }catch(e){}
  const ok = confirm('Inspreken stuurt je opname naar Gemini (Google, buiten PWN) om hem uit te schrijven. De opname wordt niet bewaard. Akkoord? (wordt onthouden)');
  if(ok) try{ localStorage.setItem(INSPREEK_AKKOORD, '1'); }catch(e){}
  return ok;
}
function inspreekOmlaag(buffer, rate){
  if(rate === INSPREEK_RATE) return buffer;
  const ratio = rate / INSPREEK_RATE, uit = new Float32Array(Math.floor(buffer.length / ratio));
  for(let i=0; i<uit.length; i++){
    const van = Math.floor(i*ratio), tot = Math.min(buffer.length, Math.floor((i+1)*ratio));
    let som = 0; for(let k=van; k<tot; k++) som += buffer[k];
    uit[i] = tot > van ? som/(tot-van) : 0;
  }
  return uit;
}
function inspreekWav(samples){
  const v = new DataView(new ArrayBuffer(44 + samples.length*2));
  const t = (o,s)=>{ for(let i=0;i<s.length;i++) v.setUint8(o+i, s.charCodeAt(i)); };
  t(0,'RIFF'); v.setUint32(4, 36+samples.length*2, true); t(8,'WAVEfmt '); v.setUint32(16,16,true); v.setUint16(20,1,true); v.setUint16(22,1,true);
  v.setUint32(24,INSPREEK_RATE,true); v.setUint32(28,INSPREEK_RATE*2,true); v.setUint16(32,2,true); v.setUint16(34,16,true);
  t(36,'data'); v.setUint32(40, samples.length*2, true);
  samples.forEach((x,i)=>{ const s = Math.max(-1, Math.min(1, x)); v.setInt16(44+i*2, s<0 ? s*0x8000 : s*0x7fff, true); });
  const b = new Uint8Array(v.buffer); let bin = '';
  for(let i=0; i<b.length; i+=0x8000) bin += String.fromCharCode.apply(null, b.subarray(i, i+0x8000));
  return btoa(bin);
}

// Neemt op tot inspreekStop() of 2 minuten. Geeft de samples terug.
async function inspreekOpnemen(tik){
  if(!navigator.mediaDevices?.getUserMedia) throw new Error('Deze browser laat geen microfoon toe. Gebruik Safari of Chrome.');
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx(); // vóór de microfoonvraag: iOS wil dit direct na je tik
  let stream;
  try{
    stream = await navigator.mediaDevices.getUserMedia({audio:{channelCount:1, echoCancellation:true, noiseSuppression:true}});
    if(ctx.state === 'suspended') await ctx.resume();
  }catch(error){
    stream?.getTracks().forEach(x=>x.stop());
    ctx.close().catch(()=>{});
    throw error.name === 'NotAllowedError' ? new Error('Microfoon geweigerd. Sta de microfoon toe voor deze site (Instellingen > Safari > Microfoon).') : error;
  }
  const bron = ctx.createMediaStreamSource(stream), proc = ctx.createScriptProcessor(4096,1,1), stukken = [];
  proc.onaudioprocess = e => stukken.push(new Float32Array(e.inputBuffer.getChannelData(0)));
  bron.connect(proc); proc.connect(ctx.destination);
  const start = Date.now();
  return new Promise(resolve=>{
    const klok = setInterval(()=>{
      const s = Math.floor((Date.now()-start)/1000);
      tik(s);
      if(s >= INSPREEK_MAX) inspreekStop?.();
    }, 250);
    inspreekStop = ()=>{
      inspreekStop = null; clearInterval(klok);
      proc.disconnect(); bron.disconnect(); stream.getTracks().forEach(x=>x.stop());
      const rate = ctx.sampleRate; ctx.close().catch(()=>{});
      const alles = new Float32Array(stukken.reduce((n,x)=>n+x.length, 0));
      let o = 0; for(const x of stukken){ alles.set(x, o); o += x.length; }
      resolve({samples: inspreekOmlaag(alles, rate), seconden: alles.length/rate});
    };
    // Een belletje of een andere app pakt de microfoon af: bewaar wat er al is.
    stream.getAudioTracks()[0]?.addEventListener('ended', ()=>inspreekStop?.());
  });
}
async function inspreekUitschrijven(samples){
  if(!await requireAuth()){ toonLogin(); throw new Error('Je was uitgelogd. Log in en tik op Opnieuw proberen.'); }
  const stopper = new AbortController(), timer = setTimeout(()=>stopper.abort(), 90000);
  try{
    const res = await fetch(`${SB_URL}/functions/v1/werkplek-ai`, {method:'POST', cache:'no-store', signal:stopper.signal,
      headers:{'Content-Type':'application/json', apikey:SB_KEY, Authorization:`Bearer ${getAccessToken()}`},
      body: JSON.stringify({provider:'gemini', task:'dictation', audio:{mimeType:'audio/wav', data:inspreekWav(samples)}})});
    if(!res.ok) throw new Error(res.status === 429 ? 'Te veel verzoeken, probeer het zo nog eens.' : `Uitschrijven mislukt (${res.status}).`);
    const tekst = String((await res.json()).answer || '').trim();
    if(!tekst || tekst === '[niets verstaan]') throw new Error('Niets verstaan.');
    return tekst;
  }catch(error){
    throw error.name === 'AbortError' ? new Error('Uitschrijven duurde te lang.') : error instanceof TypeError ? new Error('Geen verbinding.') : error;
  }finally{ clearTimeout(timer); }
}
