/* Chopper: Edison-style recorder and slicer, keyboard chops, and a slash command line. Standalone, no globals used by other modules. */
(function(){
"use strict";
var $=function(id){ return document.getElementById(id); };
var AC=window.AudioContext||window.webkitAudioContext;
var ctx=null, buffer=null, slices=[], keyMap={}, inserts=[], bpm=120, gridOn=false, gridTimer=null, gridStep=0, gridNext=0;
var rec=null, recChunks=[], recStream=null;
var KEYS="asdfghjkl".split("");
var sayEl=$("chop-live"), logEl=$("chop-log"), inputEl=$("chop-cmd"), statusEl=$("chop-status");
var sayT=null;

function ensure(){ if(!ctx&&AC){ ctx=new AC({latencyHint:"interactive"}); } if(ctx&&ctx.state!=="running"&&ctx.resume){ ctx.resume(); } return ctx; }

/* Announce via the polite live region and keep a readable log. */
function say(msg){
  clearTimeout(sayT);
  sayEl.textContent="";
  sayT=setTimeout(function(){ sayEl.textContent=msg; },50);
  var li=document.createElement("li"); li.textContent=msg; logEl.appendChild(li);
  while(logEl.children.length>60) logEl.removeChild(logEl.firstChild);
}

function dur(){ return buffer?buffer.duration:0; }
function sliceBounds(i){
  var s=slices[i]; var e=(i+1<slices.length)?slices[i+1]:dur();
  return {start:s, len:Math.max(0.001,e-s)};
}
function setBuffer(buf,label){
  buffer=buf; slices=[0]; keyMap={}; inserts=[];
  autoMap(); renderSlices(); renderGrid(); updateStatus();
  say((label||"Audio")+" loaded, "+dur().toFixed(2)+" seconds, one slice. Use slash chop or slash slice to cut it.");
}
function autoMap(){ keyMap={}; for(var i=0;i<KEYS.length&&i<slices.length;i++) keyMap[KEYS[i]]=i; }

function trigger(i,opt){
  if(!buffer||!ensure()) return false;
  if(i<0||i>=slices.length) return false;
  var b=sliceBounds(i);
  var src=ctx.createBufferSource(); src.buffer=buffer;
  var g=ctx.createGain(); g.gain.value=1; src.connect(g); g.connect(ctx.destination);
  var when=(opt&&opt.when)||ctx.currentTime;
  src.start(when, b.start, b.len);
  return true;
}
function playKey(k){
  var i=keyMap[k]; if(i===undefined) return false;
  trigger(i); say("Slice "+(i+1)+", key "+k.toUpperCase()); return true;
}

/* Slicing */
function chopEqual(n){
  if(!buffer) return say("Load or record audio first.");
  n=Math.floor(Number(n)); if(!(n>=1&&n<=64)) return say("Give a slice count from 1 to 64, like slash chop 8.");
  slices=[]; for(var i=0;i<n;i++) slices.push(i*dur()/n);
  autoMap(); renderSlices(); updateStatus(); say("Chopped into "+n+" equal slices. Keys A to L play slices 1 to "+Math.min(n,9)+".");
}
function chopTransients(){
  if(!buffer) return say("Load or record audio first.");
  var data=buffer.getChannelData(0), sr=buffer.sampleRate, win=Math.floor(sr*0.01);
  var env=[], max=0;
  for(var p=0;p+win<=data.length;p+=win){ var s=0; for(var j=0;j<win;j++){ var v=data[p+j]; s+=v*v; } var r=Math.sqrt(s/win); env.push(r); if(r>max) max=r; }
  if(max===0) return say("That audio is silent, nothing to slice.");
  var out=[0], prev=0, minGap=0.06, last=0;
  for(var k=1;k<env.length;k++){
    var rise=env[k]-prev;
    if(env[k]>max*0.2 && rise>max*0.12){ var t=k*win/sr; if(t-last>=minGap){ out.push(t); last=t; } }
    prev=env[k];
  }
  if(out.length<2) return say("No clear transients found. Try slash chop with a number instead.");
  slices=out.slice(0,KEYS.length*4); autoMap(); renderSlices(); updateStatus();
  say("Found "+slices.length+" transient slices. Keys A to L play the first "+Math.min(slices.length,9)+".");
}

/* Recording */
function startRecord(){
  if(rec) return say("Already recording. Type slash stop to finish.");
  if(!navigator.mediaDevices||!window.MediaRecorder) return say("Recording is not supported in this browser.");
  ensure();
  navigator.mediaDevices.getUserMedia({audio:true}).then(function(stream){
    recStream=stream; recChunks=[];
    rec=new MediaRecorder(stream);
    rec.ondataavailable=function(e){ if(e.data&&e.data.size) recChunks.push(e.data); };
    rec.onstop=function(){
      var blob=new Blob(recChunks,{type:rec.mimeType||"audio/webm"});
      stream.getTracks().forEach(function(t){ t.stop(); });
      rec=null; recStream=null; updateStatus();
      blob.arrayBuffer().then(function(ab){ return ctx.decodeAudioData(ab); }).then(function(b){ setBuffer(b,"Recording"); })
        .catch(function(){ say("Could not decode the recording."); });
    };
    rec.start(); updateStatus(); say("Recording. Type slash stop when you are done.");
  }).catch(function(){ say("Microphone access was blocked or is unavailable."); });
}
function stopRecord(){
  if(rec){ rec.stop(); say("Stopping recording."); return; }
  if(gridOn){ stopGrid(); return; }
  say("Nothing is recording or playing.");
}
function loadFile(file){
  ensure(); if(!ctx) return say("Audio is not supported in this browser.");
  file.arrayBuffer().then(function(ab){ return ctx.decodeAudioData(ab); })
    .then(function(b){ setBuffer(b,"File"); }).catch(function(){ say("Could not decode that file."); });
}

/* Sequencer grid: 16 beats per bar, inserts fire on their beat, bar loops */
function stepDur(){ return 60/bpm/4; }
function gridTick(){
  if(!gridOn) return;
  while(gridNext<ctx.currentTime+0.12){
    var step=gridStep%16;
    inserts.forEach(function(ins){ if(ins.beat-1===step) trigger(ins.slice,{when:gridNext}); });
    gridNext+=stepDur(); gridStep++;
  }
}
function startGrid(){
  if(!buffer) return say("Load or record audio first.");
  if(!inserts.length) return say("Nothing in the grid yet. Try slash insert 1 --on 1.");
  ensure(); if(!ctx) return;
  gridOn=true; gridStep=0; gridNext=ctx.currentTime+0.05;
  gridTimer=setInterval(gridTick,25); updateStatus(); say("Playing grid at "+bpm+" BPM, one bar of 16 beats.");
}
function stopGrid(){ gridOn=false; clearInterval(gridTimer); gridTimer=null; updateStatus(); say("Grid stopped."); }

/* Built-in SFX, all synthesized live */
function noiseSrc(c,len){ var b=c.createBuffer(1,Math.floor(c.sampleRate*len),c.sampleRate), d=b.getChannelData(0); for(var i=0;i<d.length;i++) d[i]=Math.random()*2-1; var s=c.createBufferSource(); s.buffer=b; return s; }
function scream(){
  if(!ensure()) return say("Audio is not supported.");
  var t=ctx.currentTime, o=ctx.createOscillator(), g=ctx.createGain(), f=ctx.createBiquadFilter();
  o.type="sawtooth"; o.frequency.setValueAtTime(300,t); o.frequency.exponentialRampToValueAtTime(2200,t+0.5); o.frequency.exponentialRampToValueAtTime(900,t+0.9);
  f.type="bandpass"; f.frequency.value=1400; f.Q.value=2;
  g.gain.setValueAtTime(0.0001,t); g.gain.exponentialRampToValueAtTime(0.5,t+0.05); g.gain.exponentialRampToValueAtTime(0.0001,t+1);
  o.connect(f); f.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t+1);
  var n=noiseSrc(ctx,1), ng=ctx.createGain(); ng.gain.value=0.15; n.connect(ng); ng.connect(ctx.destination); n.start(t);
  say("Scream.");
}
function glitch(){
  if(!ensure()) return say("Audio is not supported.");
  var t=ctx.currentTime;
  for(var i=0;i<8;i++){
    var n=noiseSrc(ctx,0.03), g=ctx.createGain(); g.gain.value=0.35*(Math.random()*0.7+0.3);
    var bp=ctx.createBiquadFilter(); bp.type="bandpass"; bp.frequency.value=800+Math.random()*6000; bp.Q.value=4;
    n.connect(bp); bp.connect(g); g.connect(ctx.destination); n.start(t+i*0.03+Math.random()*0.01);
  }
  if(buffer&&slices.length){ var k=Math.floor(Math.random()*slices.length); trigger(k,{when:t+0.25}); }
  say("Glitch.");
}
function tapestop(){
  if(!ensure()) return say("Audio is not supported.");
  var t=ctx.currentTime;
  if(buffer){
    var src=ctx.createBufferSource(); src.buffer=buffer; var g=ctx.createGain(); src.connect(g); g.connect(ctx.destination);
    src.playbackRate.setValueAtTime(1,t); src.playbackRate.exponentialRampToValueAtTime(0.01,t+1.2);
    g.gain.setValueAtTime(0.9,t); g.gain.linearRampToValueAtTime(0,t+1.2);
    src.start(t,0,Math.min(dur(),2.5)); src.stop(t+1.25);
  } else {
    var o=ctx.createOscillator(), og=ctx.createGain(); o.type="triangle"; o.frequency.setValueAtTime(220,t); o.frequency.exponentialRampToValueAtTime(18,t+1.2);
    og.gain.setValueAtTime(0.5,t); og.gain.linearRampToValueAtTime(0,t+1.2); o.connect(og); og.connect(ctx.destination); o.start(t); o.stop(t+1.25);
  }
  say("Tape stop.");
}

/* Command parser */
var HELP=[
 "/record: start recording from the microphone.",
 "/stop: stop recording, or stop the grid.",
 "/chop N: cut the audio into N equal slices, 1 to 64.",
 "/slice: cut at detected transients, like drum hits.",
 "/map KEY N: play slice N from keyboard key KEY.",
 "/insert N --on B: put slice N on beat B of a 16 beat bar.",
 "/play: play the grid.",
 "/bpm N: set tempo, 60 to 200.",
 "/scream: scream sound effect.",
 "/glitch: glitch burst with a random slice.",
 "/tapestop: tape stop slide down.",
 "/help: list these commands."
];
function help(){ HELP.forEach(function(h){ var li=document.createElement("li"); li.textContent=h; logEl.appendChild(li); }); say("Help listed. "+HELP.length+" commands are in the log."); }

function run(raw){
  var line=(raw||"").trim();
  if(!line) return say("Type a command. Type slash help for the list.");
  if(line.charAt(0)!=="/") return say("Commands start with a slash. Type slash help.");
  var parts=line.slice(1).split(/\s+/), cmd=(parts[0]||"").toLowerCase(), args=parts.slice(1);
  switch(cmd){
    case "record": return startRecord();
    case "stop": return stopRecord();
    case "chop": return args.length? chopEqual(args[0]) : chopEqual(4);
    case "slice": return chopTransients();
    case "map":
      var key=(args[0]||"").toLowerCase(), n=Number(args[1]);
      if(!/^[a-z]$/.test(key)) return say("Use a single letter key, like slash map f 3.");
      if(!(n>=1&&n<=slices.length)) return say("Slice must be between 1 and "+slices.length+".");
      keyMap[key]=n-1; renderSlices(); return say("Key "+key.toUpperCase()+" now plays slice "+n+".");
    case "insert":
      var idx=args.indexOf("--on"), sl=Number(args[0]), beat=Number(args[idx+1]);
      if(idx<0||!(sl>=1&&sl<=slices.length)) return say("Use slash insert SLICE --on BEAT, slice between 1 and "+slices.length+".");
      if(!(beat>=1&&beat<=16)) return say("Beat must be 1 to 16.");
      inserts.push({slice:sl-1,beat:beat}); renderGrid(); return say("Slice "+sl+" added on beat "+beat+".");
    case "play": return startGrid();
    case "bpm": var b=Number(args[0]); if(!(b>=60&&b<=200)) return say("Tempo must be 60 to 200."); bpm=b; return say("Tempo "+b+" BPM.");
    case "scream": return scream();
    case "glitch": return glitch();
    case "tapestop": return tapestop();
    case "help": return help();
    default: return say("Unknown command "+cmd+". Type slash help.");
  }
}

/* Rendering */
function renderSlices(){
  var ul=$("chop-slices"); ul.innerHTML="";
  slices.forEach(function(s,i){
    var keys=Object.keys(keyMap).filter(function(k){ return keyMap[k]===i; });
    var li=document.createElement("li"), b=document.createElement("button");
    b.type="button"; b.textContent="Slice "+(i+1);
    b.setAttribute("aria-label","Slice "+(i+1)+" at "+s.toFixed(2)+" seconds"+(keys.length?", key "+keys[0].toUpperCase():""));
    b.addEventListener("click",function(){ trigger(i); say("Slice "+(i+1)+" played"); });
    li.appendChild(b);
    var k=document.createElement("span"); k.className="hint"; k.textContent=keys.length?" key "+keys[0].toUpperCase():" no key";
    li.appendChild(k); ul.appendChild(li);
  });
  $("chop-count").textContent=slices.length?slices.length+" slices":"No slices yet";
}
function renderGrid(){
  var ul=$("chop-grid"); ul.innerHTML="";
  inserts.forEach(function(ins,i){
    var li=document.createElement("li"); li.textContent="Slice "+(ins.slice+1)+" on beat "+ins.beat+" ";
    var b=document.createElement("button"); b.type="button"; b.textContent="Remove";
    b.setAttribute("aria-label","Remove slice "+(ins.slice+1)+" on beat "+ins.beat);
    b.addEventListener("click",function(){ inserts.splice(i,1); renderGrid(); say("Removed."); });
    li.appendChild(b); ul.appendChild(li);
  });
  $("chop-grid-count").textContent=inserts.length?inserts.length+" hits in the grid":"Grid is empty";
}
function updateStatus(){
  statusEl.textContent=rec?"Recording.":(gridOn?"Grid playing.":(buffer?"Audio ready, "+dur().toFixed(2)+" seconds.":"No audio yet."));
}

/* Keyboard: letter keys play slices only when focus is not in a text field, and never with modifiers */
document.addEventListener("keydown",function(e){
  if(e.metaKey||e.ctrlKey||e.altKey||e.repeat) return;
  var t=e.target, tag=(t&&t.tagName||"").toLowerCase();
  if(tag==="input"||tag==="textarea"||tag==="select"||(t&&t.isContentEditable)) return;
  if(e.key==="Escape"){ if(gridOn) stopGrid(); return; }
  var k=(e.key||"").toLowerCase();
  if(/^[a-z]$/.test(k)&&keyMap[k]!==undefined){ e.preventDefault(); playKey(k); }
});

/* Wiring */
$("chop-form").addEventListener("submit",function(e){ e.preventDefault(); var v=inputEl.value; inputEl.value=""; run(v); });
$("chop-rec").addEventListener("click",startRecord);
$("chop-stop").addEventListener("click",stopRecord);
$("chop-file").addEventListener("change",function(e){ if(e.target.files&&e.target.files[0]) loadFile(e.target.files[0]); });
$("chop-open").addEventListener("click",function(){ $("chop-file").click(); });
$("chop-help").addEventListener("click",help);
$("chop-scream").addEventListener("click",scream);
$("chop-glitch").addEventListener("click",glitch);
$("chop-tapestop").addEventListener("click",tapestop);
$("chop-play").addEventListener("click",startGrid);
renderSlices(); renderGrid(); updateStatus();
window.ChopperEngine={run:run,trigger:trigger,setBuffer:setBuffer};
})();
