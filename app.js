const IDB = "DockV3";
let dockDir = null, recordsDir = null;
let dockDirName = localStorage.getItem("dock_dir_name") || "";
let recordsDirName = localStorage.getItem("dock_records_name") || "";
/** @type {{id, bol, date, designation, lines: {qty,partNo,po}[], sourceName, filterDesig?: string}[]} */
let tables = JSON.parse(localStorage.getItem("dock_tables") || "[]");
/** @type {{id,date,bol,po,partNo,qty,designation}[]} */
let bolLog = JSON.parse(localStorage.getItem("dock_bol_log") || "[]");
let folderFiles = [];

function today() {
  const d = new Date();
  const p = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function uid() { return "t_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7); }

const SUITE_DEFAULTS = {
  bruno: "https://kamiimories.github.io/brunos-list/",
  dock: "https://kamiimories.github.io/the-shipping-dock/",
  clip: "https://kamiimories.github.io/the-clipboard/",
};
function openSuiteApp(which) {
  const key = which === "clip" ? "suite_url_clip" : which === "dock" ? "suite_url_dock" : "suite_url_bruno";
  const fallback = which === "clip" ? SUITE_DEFAULTS.clip : which === "dock" ? SUITE_DEFAULTS.dock : SUITE_DEFAULTS.bruno;
  const url = (localStorage.getItem(key) || fallback || "").trim();
  if (!url) return;
  window.open(url, "_blank");
}
function toast(m) {
  const el = document.getElementById("toast");
  el.textContent = m; el.classList.remove("hidden");
  clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.add("hidden"), 2800);
}
function openIdb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(IDB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("h");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idbSet(k, v) {
  const db = await openIdb();
  return new Promise((res, rej) => {
    const t = db.transaction("h", "readwrite");
    t.objectStore("h").put(v, k);
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
  });
}
async function idbGet(k) {
  const db = await openIdb();
  return new Promise((res, rej) => {
    const q = db.transaction("h", "readonly").objectStore("h").get(k);
    q.onsuccess = () => res(q.result);
    q.onerror = () => rej(q.error);
  });
}
function status() {
  const p = [];
  if (dockDir) p.push("Dock: " + (dockDirName || dockDir.name || "linked"));
  if (recordsDir) p.push("Records: " + (recordsDirName || recordsDir.name || "linked"));
  if (dockDir && recordsDir && dockDirName && recordsDirName && dockDirName === recordsDirName) {
    p.push("⚠ same folder name — pick different folders if unintended");
  }
  p.push(`${tables.length} table(s)`);
  document.getElementById("status").textContent = p.join(" · ");
}
function persistTables() { localStorage.setItem("dock_tables", JSON.stringify(tables)); }
function persistLog() { localStorage.setItem("dock_bol_log", JSON.stringify(bolLog)); }

async function setDockFolder() {
  if (!window.showDirectoryPicker) return alert("Use Chrome/Edge");
  try {
    dockDir = await window.showDirectoryPicker({ id: "suite-dock-folder", mode: "read" });
    dockDirName = dockDir.name || "";
    localStorage.setItem("dock_dir_name", dockDirName);
    await idbSet("dockDir", dockDir);
    status();
    toast("Dock folder linked: " + dockDirName);
  } catch (e) { if (e.name !== "AbortError") console.error(e); }
}
async function setRecordsFolder() {
  if (!window.showDirectoryPicker) return alert("Use Chrome/Edge");
  try {
    recordsDir = await window.showDirectoryPicker({ id: "suite-records-folder", mode: "readwrite" });
    recordsDirName = recordsDir.name || "";
    localStorage.setItem("dock_records_name", recordsDirName);
    await idbSet("recordsDir", recordsDir);
    status();
    toast("Records folder linked: " + recordsDirName);
  } catch (e) { if (e.name !== "AbortError") console.error(e); }
}

function parseCsvLine(row) {
  const out = []; let cur = "", q = false;
  for (const ch of row) {
    if (ch === '"') q = !q;
    else if (ch === "," && !q) { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out.map(x => x.replace(/^"|"$/g, "").trim());
}

function parseTxtBol(text, fileName) {
  const lines = text.replace(/\r/g, "").split("\n").map(l => l.trim()).filter(Boolean);
  let date = today(), bol = "", designation = /NAC/i.test(fileName) ? "NAC" : "Wolfsteel";
  const rows = [];
  for (const line of lines) {
    if (/^DATE/i.test(line)) {
      const parts = line.split(/\t+/);
      date = parts[1] || date;
      const bi = parts.findIndex(p => /BOL/i.test(p));
      if (bi >= 0 && parts[bi + 1]) bol = parts[bi + 1];
      continue;
    }
    if (/^QTY/i.test(line)) continue;
    const bits = line.split(/\t+/);
    if (bits.length >= 3) {
      const qty = parseInt(bits[0], 10);
      if (!qty) continue;
      rows.push({ qty, partNo: bits[1].replace(/-?BK2GL$/i, ""), po: bits[2], designation });
    }
  }
  if (!bol) {
    const m = fileName.match(/BOL_(?:Wolfsteel|NAC)_(.+?)_\d{4}-\d{2}-\d{2}/i);
    if (m) bol = m[1].replace(/_/g, " ");
  }
  return [{ designation, date, bol, lines: rows, sourceName: fileName }];
}

function parseCsvBol(text, fileName) {
  const lines = text.replace(/^\ufeff/, "").trim().split(/\r?\n/);
  if (!lines.length) return [];
  const header = parseCsvLine(lines[0]).map(h => h.toLowerCase().replace(/\s+/g, ""));
  const isShipqueue = header.includes("priority") || header.includes("partnumber");

  if (isShipqueue) {
    const iDes = header.indexOf("designation");
    const iPart = header.indexOf("partnumber") >= 0 ? header.indexOf("partnumber") : header.indexOf("part");
    const iQty = header.indexOf("qty");
    const iPo = header.indexOf("po");
    // BoL date is ship date (today) — never order due date from Clipboard CSV
    const shipDate = today();
    const byDes = { Wolfsteel: [], NAC: [] };
    for (let i = 1; i < lines.length; i++) {
      if (!lines[i].trim()) continue;
      const v = parseCsvLine(lines[i]);
      const qty = parseInt(v[iQty], 10) || 0;
      if (!qty) continue;
      const des = (v[iDes] || "").toLowerCase().includes("nac") ? "NAC" : "Wolfsteel";
      byDes[des].push({ qty, partNo: v[iPart] || "", po: v[iPo] || "", designation: des });
    }
    const out = [];
    if (byDes.Wolfsteel.length) {
      out.push({ designation: "Wolfsteel", date: shipDate, bol: "", lines: byDes.Wolfsteel, sourceName: fileName });
    }
    if (byDes.NAC.length) {
      out.push({ designation: "NAC", date: shipDate, bol: "", lines: byDes.NAC, sourceName: fileName });
    }
    if (!out.length) out.push({ designation: "Wolfsteel", date: shipDate, bol: "", lines: [], sourceName: fileName });
    return out;
  }

  // ShipDate,Qty,Part,PO,BOL,Designation
  let date = today(), bol = "", designation = /NAC/i.test(fileName) ? "NAC" : "Wolfsteel";
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const clean = parseCsvLine(lines[i]);
    date = clean[0] || date;
    const qty = parseInt(clean[1], 10) || 0;
    if (!qty) continue;
    rows.push({ qty, partNo: clean[2], po: clean[3], designation });
    bol = clean[4] || bol;
    if (clean[5]) designation = /nac/i.test(clean[5]) ? "NAC" : "Wolfsteel";
  }
  rows.forEach(r => { r.designation = designation; });
  return [{ designation, date, bol, lines: rows, sourceName: fileName }];
}

function partWithSuffix(partNo) {
  let part = String(partNo || "").trim().replace(/-?BK2GL$/i, "");
  part = part.replace(/-+$/g, ""); // strip trailing dashes so we don't get N335--BK2GL
  if (!part) return "-BK2GL";
  return part + "-BK2GL";
}
/** HTML preview table (aligned columns) */
function formatTemplateHtml(t) {
  if (!t.lines.length) return `<div class="text-slate-400 text-xs">—</div>`;
  const rows = t.lines.map(r => {
    const part = partWithSuffix(r.partNo);
    return `<tr>
      <td class="pr-6 py-0.5 text-right tabular-nums">${r.qty ?? ""}</td>
      <td class="pr-8 py-0.5">${part}</td>
      <td class="py-0.5">${r.po || ""}</td>
    </tr>`;
  }).join("");
  return `<div class="text-xs text-slate-600 mb-2">DATE&nbsp;&nbsp;${t.date || today()}&nbsp;&nbsp;&nbsp;&nbsp;BOL #&nbsp;&nbsp;${t.bol || "—"}</div>
<table class="text-xs font-mono">
  <thead><tr class="text-slate-400">
    <th class="pr-6 pb-1 text-left font-semibold">QTY</th>
    <th class="pr-8 pb-1 text-left font-semibold">Part No.</th>
    <th class="pb-1 text-left font-semibold">PO</th>
  </tr></thead>
  <tbody>${rows}</tbody>
</table>`;
}
/** Plain text for file export */
function formatTemplate(t) {
  if (!t.lines.length) return "";
  let s = `DATE  ${t.date || today()}    BOL #  ${t.bol || ""}\n`;
  s += `QTY     Part No.                      PO\n`;
  t.lines.forEach(r => {
    const part = partWithSuffix(r.partNo);
    const qty = String(r.qty ?? "");
    s += `${qty.padEnd(8)}${part.padEnd(30)}${r.po || ""}\n`;
  });
  return s;
}

async function ingestFileText(text, fileName) {
  let groups;
  if (/\.csv$/i.test(fileName)) groups = parseCsvBol(text, fileName);
  else groups = parseTxtBol(text, fileName);
  let n = 0;
  groups.forEach(g => {
    const fromQueue = /shipqueue/i.test(fileName) || /shipqueue/i.test(g.sourceName || "");
    tables.push({
      id: uid(),
      bol: g.bol || "",
      date: fromQueue ? today() : (g.date || today()),
      designation: g.designation || "Wolfsteel",
      lines: (g.lines || []).map(r => ({ qty: r.qty, partNo: r.partNo, po: r.po })),
      sourceName: g.sourceName || fileName,
    });
    n++;
  });
  return n;
}

async function openLoadModal() {
  folderFiles = [];
  const list = document.getElementById("loadFileList");
  const nameInput = document.getElementById("loadFileName");
  if (nameInput) nameInput.value = "";
  if (dockDir) {
    try {
      for await (const e of dockDir.values()) {
        if (e.kind === "file") {
          const n = e.name.toLowerCase();
          if (n.endsWith(".csv") || n.endsWith(".txt")) folderFiles.push(e);
        }
      }
      // Prefer shipqueue / newest name last segment — sort name descending (timestamps in names sort well)
      folderFiles.sort((a, b) => b.name.localeCompare(a.name));
    } catch (e) { console.warn(e); }
  }
  if (!list) return;
  if (!dockDir) {
    list.innerHTML = `<p class="text-slate-400 text-xs">Link <strong>Dock Folder</strong> first to list files here — or use Local file.</p>`;
  } else if (!folderFiles.length) {
    list.innerHTML = `<p class="text-slate-400 text-xs">No CSV/TXT in Dock folder yet.</p>`;
  } else {
    list.innerHTML = folderFiles.map((f, i) =>
      `<button type="button" class="w-full text-left px-3 py-2 rounded-xl border hover:bg-cream-100 text-sm" onclick="document.getElementById('loadFileName').value='${f.name.replace(/'/g, "\\'")}'">${f.name}${i === 0 ? " <span class='text-slate-400'>(newest)</span>" : ""}</button>`
    ).join("");
  }
  document.getElementById("loadModal").classList.remove("hidden");
}
function closeLoadModal() { document.getElementById("loadModal").classList.add("hidden"); }

async function confirmLoadFromFolder() {
  if (!dockDir) {
    toast("No Dock folder — use Local file");
    return;
  }
  if (!folderFiles.length) {
    try {
      for await (const e of dockDir.values()) {
        if (e.kind === "file") {
          const n = e.name.toLowerCase();
          if (n.endsWith(".csv") || n.endsWith(".txt")) folderFiles.push(e);
        }
      }
      folderFiles.sort((a, b) => b.name.localeCompare(a.name));
    } catch (e) {}
  }
  if (!folderFiles.length) return alert("No CSV/TXT files in Dock folder");
  const name = (document.getElementById("loadFileName").value || "").trim();
  const match = name ? folderFiles.find(f => f.name === name) : folderFiles[0];
  if (!match) return alert("File not found: " + name);
  const file = await match.getFile();
  const text = await file.text();
  closeLoadModal();
  const n = await ingestFileText(text, match.name);
  persistTables();
  render();
  toast(`Loaded ${match.name} → ${n} table(s) · ${tables.length} total`);
}

function openFilePicker() {
  const input = document.getElementById("filePicker");
  input.value = "";
  input.onchange = async () => {
    const files = [...(input.files || [])];
    if (!files.length) return;
    let n = 0;
    for (const file of files) {
      const text = await file.text();
      n += await ingestFileText(text, file.name);
    }
    persistTables();
    render();
    toast(`Loaded ${files.length} file(s) → ${n} table(s) · ${tables.length} total`);
  };
  input.click();
}

function unloadTable(id) {
  const t = tables.find(x => x.id === id);
  if (!t) return;
  if (!confirm(`Unload table from ${t.sourceName || "file"} (${t.designation})?`)) return;
  tables = tables.filter(x => x.id !== id);
  persistTables();
  render();
  toast("Table unloaded");
}

function updateTableMeta(id, field, value) {
  const t = tables.find(x => x.id === id);
  if (!t) return;
  t[field] = value;
  persistTables();
  // light refresh of preview only for this card
  const prev = document.getElementById("preview_" + id);
  if (prev) prev.innerHTML = formatTemplateHtml(t);
}

function updateLine(id, idx, field, value) {
  const t = tables.find(x => x.id === id);
  if (!t || !t.lines[idx]) return;
  if (field === "qty") t.lines[idx].qty = parseInt(value, 10) || 0;
  else t.lines[idx][field] = value;
  persistTables();
  const prev = document.getElementById("preview_" + id);
  if (prev) prev.innerHTML = formatTemplateHtml(t);
}

function removeLine(id, idx) {
  const t = tables.find(x => x.id === id);
  if (!t) return;
  t.lines.splice(idx, 1);
  persistTables();
  render();
}

function addLine(id) {
  const t = tables.find(x => x.id === id);
  if (!t) return;
  t.lines.push({ qty: 1, partNo: "", po: "" });
  persistTables();
  render();
}

function recordBolShipments(t) {
  t.lines.forEach(r => {
    if (!r.qty) return;
    bolLog.unshift({
      id: uid(),
      date: t.date || today(),
      bol: t.bol || "",
      po: r.po || "",
      partNo: r.partNo || "",
      qty: r.qty,
      designation: t.designation || "Wolfsteel",
    });
  });
  persistLog();
}

async function shipTable(id) {
  const t = tables.find(x => x.id === id);
  if (!t) return;
  if (!t.lines.length) return alert("No lines");
  if (!(t.bol || "").trim()) return alert("Enter BOL # first");
  if (!confirm(`Ship ${t.designation} BoL ${t.bol}?\nRecords (if linked) + BoL log.\nTable stays until you Unload.`)) return;

  recordBolShipments(t);

  if (recordsDir) {
    const body = formatTemplate(t);
    const safe = String(t.bol || "bol").replace(/[^\w\-]+/g, "_");
    const wn = t.designation || "Wolfsteel";
    const name = `SHIPPED_${wn}_${safe}_${t.date || today()}.txt`;
    const fh = await recordsDir.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    await w.write(body);
    await w.close();
    let csv = "ShipDate,Qty,Part,PO,BOL,Designation\n";
    t.lines.forEach(r => {
      csv += [t.date, r.qty, `"${r.partNo}"`, `"${r.po}"`, `"${t.bol}"`, `"${wn}"`].join(",") + "\n";
    });
    const fh2 = await recordsDir.getFileHandle(`SHIPPED_${wn}_${safe}_${t.date || today()}.csv`, { create: true });
    const w2 = await fh2.createWritable();
    await w2.write("\ufeff" + csv);
    await w2.close();
  }

  toast(`Shipped BoL ${t.bol} · logged`);
}

function render() {
  status();
  const host = document.getElementById("tablesHost");
  const empty = document.getElementById("emptyState");
  if (!tables.length) {
    empty.classList.remove("hidden");
    host.innerHTML = "";
    return;
  }
  empty.classList.add("hidden");
  host.innerHTML = tables.map(t => {
    const border = t.designation === "NAC" ? "border-peach-200/60" : "border-sage-200/60";
    const btn = t.designation === "NAC" ? "bg-peach-500 text-white" : "bg-sage-600 text-white";
    const linesHtml = t.lines.length
      ? t.lines.map((r, i) => `<tr>
          <td class="w-20"><input type="number" min="0" class="w-16 px-2 py-1 rounded-lg border text-sm" value="${r.qty}" onchange="updateLine('${t.id}',${i},'qty',this.value)" /></td>
          <td class="w-40"><input type="text" class="w-36 px-2 py-1 rounded-lg border text-sm" value="${String(r.partNo || "").replace(/"/g, "&quot;")}" onchange="updateLine('${t.id}',${i},'partNo',this.value)" /></td>
          <td class="w-40"><input type="text" class="w-36 px-2 py-1 rounded-lg border text-sm" value="${String(r.po || "").replace(/"/g, "&quot;")}" onchange="updateLine('${t.id}',${i},'po',this.value)" /></td>
          <td><button class="btn-action btn-delete btn-trendy" onclick="removeLine('${t.id}',${i})">Del</button></td>
        </tr>`).join("")
      : `<tr><td colspan="4" class="text-center text-slate-400 py-3 text-xs">No lines</td></tr>`;
    return `<section class="glass-card rounded-2xl border ${border} p-5" data-id="${t.id}">
      <div class="flex flex-wrap justify-between items-start gap-2 mb-3">
        <div>
          <h2 class="font-display font-bold text-lg">${t.designation || "Table"}</h2>
          <p class="text-xs text-slate-400">${t.sourceName || "manual"}</p>
        </div>
        <div class="flex flex-wrap gap-2">
          <button onclick="addLine('${t.id}')" class="btn-trendy px-2 py-1 rounded-lg text-xs font-bold bg-white border">+ Line</button>
          <button onclick="shipTable('${t.id}')" class="btn-trendy px-3 py-1.5 rounded-xl text-xs font-bold ${btn}">Ship This BoL</button>
          <button onclick="unloadTable('${t.id}')" class="btn-trendy px-3 py-1.5 rounded-xl text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200">Unload</button>
        </div>
      </div>
      <div class="flex flex-wrap gap-3 mb-3 items-end">
        <div>
          <label class="text-[10px] font-bold uppercase text-slate-400">BOL #</label>
          <input type="text" class="w-28 px-2 py-1.5 rounded-lg border text-sm block" value="${String(t.bol || "").replace(/"/g, "&quot;")}" onchange="updateTableMeta('${t.id}','bol',this.value)" />
        </div>
        <div>
          <label class="text-[10px] font-bold uppercase text-slate-400">Date</label>
          <input type="date" class="w-36 px-2 py-1.5 rounded-lg border text-sm block" value="${t.date || today()}" onchange="updateTableMeta('${t.id}','date',this.value)" />
        </div>
        <div>
          <label class="text-[10px] font-bold uppercase text-slate-400">Designation</label>
          <select class="w-32 px-2 py-1.5 rounded-lg border text-sm block" onchange="updateTableMeta('${t.id}','designation',this.value)">
            <option ${t.designation === "Wolfsteel" ? "selected" : ""}>Wolfsteel</option>
            <option ${t.designation === "NAC" ? "selected" : ""}>NAC</option>
          </select>
        </div>
      </div>
      <div class="overflow-x-auto">
        <table class="tracker-table text-sm" style="width:auto;min-width:0">
          <thead><tr><th class="w-20">Qty</th><th class="w-40">Part #</th><th class="w-40">PO</th><th></th></tr></thead>
          <tbody>${linesHtml}</tbody>
        </table>
      </div>
      <div id="preview_${t.id}" class="mt-3 bg-cream-50 rounded-xl p-3 text-slate-700 overflow-x-auto">${formatTemplateHtml(t)}</div>
    </section>`;
  }).join("");
  if (window.lucide) lucide.createIcons();
}

/* BoL log — card layout matching loaded queues */
function openLog() { renderLog(); document.getElementById("logModal").classList.remove("hidden"); }
function closeLog() { document.getElementById("logModal").classList.add("hidden"); }

function logGroupKey(r) {
  return `${r.bol || ""}||${r.date || ""}||${r.designation || "Wolfsteel"}`;
}

function renderLog() {
  const host = document.getElementById("logBody");
  if (!bolLog.length) {
    host.innerHTML = `<div class="text-center text-slate-400 py-10">No shipments logged yet</div>`;
    return;
  }

  // Preserve index on each row for edits
  const indexed = bolLog.map((r, i) => ({ ...r, _i: i }));
  const groups = new Map();
  indexed.forEach(r => {
    const k = logGroupKey(r);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  });

  host.innerHTML = [...groups.entries()].map(([key, rows]) => {
    const head = rows[0];
    const desig = head.designation || "Wolfsteel";
    const border = desig === "NAC" ? "border-peach-200/60" : "border-sage-200/60";
    const lines = rows.map(r => {
      const i = r._i;
      const part = String(r.partNo || "").replace(/-?BK2GL$/i, "");
      return `<tr>
        <td class="w-20"><input type="number" min="0" class="w-16 px-2 py-1.5 rounded-xl border text-sm" value="${r.qty || 0}" onchange="editLog(${i},'qty',this.value)" /></td>
        <td class="w-40"><input type="text" class="w-36 px-2 py-1.5 rounded-xl border text-sm" value="${part.replace(/"/g, "&quot;")}" onchange="editLog(${i},'partNo',this.value)" /></td>
        <td class="w-40"><input type="text" class="w-36 px-2 py-1.5 rounded-xl border text-sm" value="${String(r.po || "").replace(/"/g, "&quot;")}" onchange="editLog(${i},'po',this.value)" /></td>
        <td><button class="btn-action btn-delete btn-trendy" onclick="deleteLog(${i})">Del</button></td>
      </tr>`;
    }).join("");

    const fakeT = { date: head.date, bol: head.bol, lines: rows };
    const previewHtml = formatTemplateHtml(fakeT);

    // Use first row index for group-level meta edits (bol/date/desig apply to whole group)
    const idxs = rows.map(r => r._i);
    return `<section class="glass-card rounded-2xl border ${border} p-5 bg-white/80">
      <div class="flex flex-wrap justify-between items-start gap-2 mb-3">
        <div>
          <h2 class="font-display font-bold text-lg">${desig}</h2>
          <p class="text-xs text-slate-400">${rows.length} line(s) · shipped</p>
        </div>
        <button class="btn-trendy px-3 py-1.5 rounded-xl text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200" onclick='deleteLogGroup(${JSON.stringify(idxs)})'>Remove BoL</button>
      </div>
      <div class="grid grid-cols-2 sm:grid-cols-3 gap-2 mb-3">
        <div>
          <label class="text-[10px] font-bold uppercase text-slate-400">BOL #</label>
          <input type="text" class="w-full px-2 py-1.5 rounded-xl border text-sm" value="${String(head.bol || "").replace(/"/g, "&quot;")}" onchange='editLogGroup(${JSON.stringify(idxs)},"bol",this.value)' />
        </div>
        <div>
          <label class="text-[10px] font-bold uppercase text-slate-400">Date</label>
          <input type="date" class="w-full px-2 py-1.5 rounded-xl border text-sm" value="${head.date || ""}" onchange='editLogGroup(${JSON.stringify(idxs)},"date",this.value)' />
        </div>
        <div>
          <label class="text-[10px] font-bold uppercase text-slate-400">Designation</label>
          <select class="w-full px-2 py-1.5 rounded-xl border text-sm" onchange='editLogGroup(${JSON.stringify(idxs)},"designation",this.value)'>
            <option ${desig === "Wolfsteel" ? "selected" : ""}>Wolfsteel</option>
            <option ${desig === "NAC" ? "selected" : ""}>NAC</option>
          </select>
        </div>
      </div>
      <div class="overflow-x-auto">
        <table class="tracker-table text-sm" style="width:auto;min-width:0">
          <thead><tr><th class="w-20">Qty</th><th class="w-40">Part #</th><th class="w-40">PO</th><th></th></tr></thead>
          <tbody>${lines}</tbody>
        </table>
      </div>
      <div class="mt-3 bg-cream-50 rounded-xl p-3 text-slate-700 overflow-x-auto">${previewHtml}</div>
    </section>`;
  }).join("");
}

function editLog(i, field, value) {
  if (!bolLog[i]) return;
  if (field === "qty") bolLog[i].qty = parseInt(value, 10) || 0;
  else bolLog[i][field] = value;
  persistLog();
  if (field === "partNo" || field === "qty" || field === "po") {
    // refresh preview groups
    renderLog();
  }
}
function editLogGroup(idxs, field, value) {
  idxs.forEach(i => {
    if (!bolLog[i]) return;
    bolLog[i][field] = value;
  });
  persistLog();
  renderLog();
}
function deleteLog(i) {
  if (!confirm("Delete this line from the BoL log?")) return;
  bolLog.splice(i, 1);
  persistLog();
  renderLog();
}
function deleteLogGroup(idxs) {
  if (!confirm("Remove this entire BoL group from the log?")) return;
  const drop = new Set(idxs);
  bolLog = bolLog.filter((_, i) => !drop.has(i));
  persistLog();
  renderLog();
}
function addLogRow() {
  bolLog.unshift({ id: uid(), date: today(), bol: "", po: "", partNo: "", qty: 0, designation: "Wolfsteel" });
  persistLog();
  renderLog();
}
function saveLog() { persistLog(); toast("BoL log saved"); }

async function restore() {
  try {
    for (const [key, mode] of [["dockDir", "read"], ["recordsDir", "readwrite"]]) {
      const h = await idbGet(key);
      if (!h) continue;
      let p = await h.queryPermission({ mode });
      if (p !== "granted") p = await h.requestPermission({ mode });
      if (p === "granted") {
        if (key === "dockDir") { dockDir = h; dockDirName = h.name || dockDirName; localStorage.setItem("dock_dir_name", dockDirName); }
        else { recordsDir = h; recordsDirName = h.name || recordsDirName; localStorage.setItem("dock_records_name", recordsDirName); }
      }
    }
  } catch (e) { console.warn(e); }
  status();
  render();
}
document.addEventListener("DOMContentLoaded", async () => {
  await restore();
  if (window.lucide) lucide.createIcons();
});
