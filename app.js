const IDB = "DockV2";
let dockDir = null, recordsDir = null;
let templates = {
  Wolfsteel: { bol: "", date: "", lines: [], sourceName: "" },
  NAC: { bol: "", date: "", lines: [], sourceName: "" },
};

function today(){
  const d=new Date(); const p=n=>String(n).padStart(2,"0");
  return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`;
}
function toast(m){
  const el=document.getElementById("toast");
  el.textContent=m; el.classList.remove("hidden");
  clearTimeout(toast._t); toast._t=setTimeout(()=>el.classList.add("hidden"),2800);
}
function openIdb(){ return new Promise((res,rej)=>{ const r=indexedDB.open(IDB,1); r.onupgradeneeded=()=>r.result.createObjectStore("h"); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); }); }
async function idbSet(k,v){ const db=await openIdb(); return new Promise((res,rej)=>{ const t=db.transaction("h","readwrite"); t.objectStore("h").put(v,k); t.oncomplete=()=>res(); t.onerror=()=>rej(t.error); }); }
async function idbGet(k){ const db=await openIdb(); return new Promise((res,rej)=>{ const q=db.transaction("h","readonly").objectStore("h").get(k); q.onsuccess=()=>res(q.result); q.onerror=()=>rej(q.error); }); }

function status(){
  const p=[];
  if (dockDir) p.push("Dock linked");
  if (recordsDir) p.push("Records linked");
  document.getElementById("status").textContent = p.join(" · ") || "Link Dock + Records folders";
}

async function setDockFolder(){
  if (!window.showDirectoryPicker) return alert("Use Chrome/Edge");
  try { dockDir = await window.showDirectoryPicker({mode:"read"}); await idbSet("dockDir", dockDir); status(); toast("Dock folder linked"); }
  catch(e){ if(e.name!=="AbortError") console.error(e); }
}
async function setRecordsFolder(){
  if (!window.showDirectoryPicker) return alert("Use Chrome/Edge");
  try { recordsDir = await window.showDirectoryPicker({mode:"readwrite"}); await idbSet("recordsDir", recordsDir); status(); toast("Records folder linked"); }
  catch(e){ if(e.name!=="AbortError") console.error(e); }
}

function parseTxtBol(text, fileName){
  // Prefer CSV companion if named similarly — caller may pass csv
  const lines = text.replace(/\r/g,"").split("\n").map(l=>l.trim()).filter(Boolean);
  let date = today(), bol = "", designation = "Wolfsteel";
  if (/BOL_NAC/i.test(fileName)) designation = "NAC";
  if (/BOL_Wolfsteel/i.test(fileName)) designation = "Wolfsteel";
  const rows = [];
  for (const line of lines) {
    if (/^DATE/i.test(line)) {
      const parts = line.split(/\t+/);
      date = parts[1] || date;
      const bi = parts.findIndex(p => /BOL/i.test(p));
      if (bi >= 0 && parts[bi+1]) bol = parts[bi+1];
      continue;
    }
    if (/^QTY/i.test(line)) continue;
    // qty \t part \t po  or spaces
    const bits = line.split(/\t+/);
    if (bits.length >= 3) {
      const qty = parseInt(bits[0],10);
      if (!qty) continue;
      let part = bits[1].replace(/BK2GL$/i,"");
      rows.push({ qty, partNo: part, po: bits[2] });
    }
  }
  // bol from filename BOL_WN_NUMBER_date
  if (!bol) {
    const m = fileName.match(/BOL_(?:Wolfsteel|NAC)_(.+?)_\d{4}-\d{2}-\d{2}/i);
    if (m) bol = m[1].replace(/_/g," ");
  }
  return { designation, date, bol, lines: rows, sourceName: fileName };
}

function parseCsvBol(text, fileName){
  let designation = /NAC/i.test(fileName) ? "NAC" : "Wolfsteel";
  const lines = text.replace(/^\ufeff/,"").trim().split(/\r?\n/);
  const rows = [];
  let date = today(), bol = "";
  for (let i=1;i<lines.length;i++){
    if (!lines[i].trim()) continue;
    // ShipDate,Qty,Part,PO,BOL,Designation
    const v = [];
    let cur="",q=false;
    for (const ch of lines[i]){ if(ch==='"')q=!q; else if(ch===','&&!q){v.push(cur);cur="";} else cur+=ch; }
    v.push(cur);
    const clean = v.map(x=>x.replace(/^"|"$/g,"").trim());
    date = clean[0]||date;
    const qty = parseInt(clean[1],10)||0;
    if (!qty) continue;
    rows.push({ qty, partNo: clean[2], po: clean[3] });
    bol = clean[4]||bol;
    if (clean[5]) designation = clean[5];
  }
  return { designation, date, bol, lines: rows, sourceName: fileName };
}

function formatTemplate(t){
  if (!t.lines.length) return "";
  let s = `DATE\t${t.date}\t\tBOL #\t${t.bol}\n`;
  s += `QTY\tPart Number\tPO\n`;
  t.lines.forEach(r => { s += `${r.qty}\t${r.partNo}BK2GL\t${r.po}\n`; });
  return s;
}

function renderTemplates(){
  const ws = templates.Wolfsteel;
  const nac = templates.NAC;
  document.getElementById("wsMeta").textContent = ws.lines.length ? `BOL ${ws.bol} · ${ws.date} · ${ws.sourceName}` : "No BoL loaded";
  document.getElementById("nacMeta").textContent = nac.lines.length ? `BOL ${nac.bol} · ${nac.date} · ${nac.sourceName}` : "No BoL loaded";
  document.getElementById("wsBody").textContent = formatTemplate(ws) || "—";
  document.getElementById("nacBody").textContent = formatTemplate(nac) || "—";
}

async function openLoadBol(){
  if (!dockDir) return alert("Link Dock Folder first");
  const files = [];
  for await (const e of dockDir.values()){
    if (e.kind==="file" && (/\.csv$/i.test(e.name) || /\.txt$/i.test(e.name))) files.push(e);
  }
  files.sort((a,b)=>b.name.localeCompare(a.name));
  const box = document.getElementById("fileList");
  if (!files.length) box.innerHTML = `<p class="text-slate-400">No BoL files in Dock</p>`;
  else box.innerHTML = files.map((f,i)=>`<button class="w-full text-left px-3 py-2 rounded-xl border border-slate-200 hover:bg-cream-100 font-medium" onclick="loadFile(${i})">${f.name}</button>`).join("");
  window._dockFiles = files;
  document.getElementById("pickModal").classList.remove("hidden");
}
function closePick(){ document.getElementById("pickModal").classList.add("hidden"); }

async function loadFile(i){
  const handle = window._dockFiles[i];
  if (!handle) return;
  const file = await handle.getFile();
  const text = await file.text();
  let parsed;
  if (/\.csv$/i.test(handle.name)) parsed = parseCsvBol(text, handle.name);
  else parsed = parseTxtBol(text, handle.name);
  if (!parsed.lines.length) { alert("Could not parse BoL lines"); return; }
  templates[parsed.designation === "NAC" ? "NAC" : "Wolfsteel"] = parsed;
  closePick();
  renderTemplates();
  toast(`Loaded ${parsed.designation} BOL ${parsed.bol}`);
}

async function shipTemplate(wn){
  const t = templates[wn];
  if (!t.lines.length) return alert(`No ${wn} BoL loaded`);
  if (!recordsDir) return alert("Link Records Folder first");
  if (!confirm(`Ship this ${wn} BoL ${t.bol} to Records?`)) return;
  const body = formatTemplate(t);
  const safe = String(t.bol||"bol").replace(/[^\w\-]+/g,"_");
  const name = `SHIPPED_${wn}_${safe}_${t.date||today()}.txt`;
  const fh = await recordsDir.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  await w.write(body);
  await w.close();
  // csv record
  let csv = "ShipDate,Qty,Part,PO,BOL,Designation\n";
  t.lines.forEach(r => { csv += [t.date,r.qty,`"${r.partNo}"`,`"${r.po}"`,`"${t.bol}"`,`"${wn}"`].join(",")+"\n"; });
  const fh2 = await recordsDir.getFileHandle(`SHIPPED_${wn}_${safe}_${t.date||today()}.csv`, { create: true });
  const w2 = await fh2.createWritable(); await w2.write("\ufeff"+csv); await w2.close();
  toast(`Shipped ${wn} → Records`);
  templates[wn] = { bol:"", date:"", lines:[], sourceName:"" };
  renderTemplates();
}

async function restore(){
  try {
    for (const [key, mode] of [["dockDir","read"],["recordsDir","readwrite"]]) {
      const h = await idbGet(key);
      if (!h) continue;
      let p = await h.queryPermission({mode});
      if (p!=="granted") p = await h.requestPermission({mode});
      if (p==="granted") { if (key==="dockDir") dockDir=h; else recordsDir=h; }
    }
  } catch(e){ console.warn(e); }
  status(); renderTemplates();
}
document.addEventListener("DOMContentLoaded", async ()=>{ await restore(); if(window.lucide) lucide.createIcons(); });
