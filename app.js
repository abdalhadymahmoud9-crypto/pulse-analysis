import { parseCsv, analyze, extras, ZONES } from "./analysis.js";
import { firebaseConfig } from "./firebase-config.js";
const $ = (id) => document.getElementById(id);
const fmt = (n, d = 0) => Number(n).toFixed(d);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const ZNAME = { "Below 60%": "أقل من ٦٠٪", "60-70%": "٦٠–٧٠٪", "70-80%": "٧٠–٨٠٪", "80-90%": "٨٠–٩٠٪", "90%+": "٩٠٪ وأكتر" };
let last = null, uid = null, mods = null, unsub = null;

const SAMPLE = (() => { // generated in the browser, not a real person
  const r = ["time_s,bpm"]; let s = 7;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647 - 0.5;
  for (let t = 0; t < 600; t++) {
    const b = t < 120 ? 68 : t < 360 ? 68 + 97 * (1 - Math.exp(-4 * (t - 120) / 240)) : 68 + 97 * (1 - Math.exp(-4)) * Math.exp(-(t - 360) / 60);
    let v = b + rnd() * 4;
    if (t === 90) v = 0; if (t === 200) v = 230; if (t === 450) v = 0;
    r.push(`${t},${v.toFixed(1)}`);
  }
  return r.join("\n");
})();

// Chart: zone bands behind the curve, cleaned line with a soft area, raw line on top of it, peak marker.
function chart(rows, clean, a) {
  const W = 820, H = 320, L = 42, R = 14, T = 16, B = 28;
  const n = rows.length, t0 = rows[0].t, t1 = rows[n - 1].t;
  const lo = 40, hi = Math.max(200, Math.ceil((a.maxBpm + 8) / 10) * 10);
  const X = (t) => L + (t - t0) * (W - L - R) / ((t1 - t0) || 1);
  const Y = (v) => H - B - (Math.min(Math.max(v, lo), hi) - lo) * (H - T - B) / (hi - lo);
  const bands = [[0.9, 1.5, "#F3D9D5"], [0.8, 0.9, "#F7E3DC"], [0.7, 0.8, "#F8EDE1"], [0.6, 0.7, "#F7F1E5"], [0, 0.6, "#F6F3EB"]]
    .map(([f1, f2, fill]) => {
      const y1 = Y(Math.min(hi, a.maxHrUsed * f2)), y2 = Y(Math.max(lo, a.maxHrUsed * f1));
      return `<rect x="${L}" y="${y1.toFixed(1)}" width="${W - L - R}" height="${Math.max(0, y2 - y1).toFixed(1)}" fill="${fill}"/>`;
    }).join("");
  const grid = [60, 100, 140, 180].filter((v) => v < hi).map((v) =>
    `<line x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="#E4DCCD"/>` +
    `<text x="${L - 6}" y="${(Y(v) + 4).toFixed(1)}" font-size="11" text-anchor="end" fill="#7C7466">${v}</text>`).join("");
  const pts = (vals) => vals.map((v, i) => `${X(rows[i].t).toFixed(1)},${Y(v).toFixed(1)}`).join(" ");
  const area = `<path d="M${X(t0).toFixed(1)},${H - B} L${clean.map((v, i) => `${X(rows[i].t).toFixed(1)},${Y(v).toFixed(1)}`).join(" L")} L${X(t1).toFixed(1)},${H - B} Z" fill="#C81E2B" opacity=".07"/>`;
  let pi = 0; clean.forEach((v, i) => { if (v > clean[pi]) pi = i; });
  const px = X(rows[pi].t), py = Y(clean[pi]);
  const peak = `<line x1="${px.toFixed(1)}" y1="${T}" x2="${px.toFixed(1)}" y2="${H - B}" stroke="#C81E2B" stroke-dasharray="3 4" opacity=".5"/>` +
    `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="4.5" fill="#C81E2B" stroke="#FFFDF9" stroke-width="2"/>` +
    `<text x="${Math.min(px + 8, W - R - 90).toFixed(1)}" y="${Math.max(py - 10, T + 12).toFixed(1)}" font-size="11.5" font-weight="700" fill="#8E1A22">أعلى ${fmt(clean[pi])}</text>`;
  const axes = `<text x="${L}" y="${H - 8}" font-size="11" fill="#7C7466">${fmt(t0)} ث</text>` +
    `<text x="${W - R}" y="${H - 8}" font-size="11" text-anchor="end" fill="#7C7466">${fmt(t1)} ث</text>`;
  return `<svg id="svg" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="النبض على مدار الوقت. المناطق الملوّنة هي نطاقات النبض، والخط الأحمر هو القراءة بعد التنضيف.">${bands}${grid}${area}<polyline points="${pts(rows.map((r) => r.bpm))}" fill="none" stroke="#C6BBAB" stroke-width="1"/>${peak}<polyline points="${pts(clean)}" fill="none" stroke="#C81E2B" stroke-width="2.2" stroke-linejoin="round"/>${axes}</svg>`;
}

function attachTip(rows, clean) {
  const svg = $("svg"), tip = $("tip");
  if (!svg || !tip) return;
  const move = (e) => {
    const box = svg.getBoundingClientRect(), W = 820, L = 42, R = 14;
    const vx = (e.clientX - box.left) * (W / box.width);
    const t0 = rows[0].t, t1 = rows[rows.length - 1].t;
    const t = t0 + ((vx - L) / (W - L - R)) * (t1 - t0);
    let best = 0, bd = Infinity;
    for (let i = 0; i < rows.length; i++) { const d = Math.abs(rows[i].t - t); if (d < bd) { bd = d; best = i; } }
    tip.textContent = `${fmt(rows[best].t, 1)} ث · ${fmt(clean[best])} نبضة`;
    tip.style.left = Math.min(Math.max(e.clientX - 50, 8), window.innerWidth - 150) + "px";
    tip.style.top = Math.max(e.clientY - 44, 8) + "px";
    tip.style.opacity = "1";
  };
  svg.addEventListener("pointermove", move);
  svg.addEventListener("pointerleave", () => (tip.style.opacity = "0"));
  svg.addEventListener("pointerdown", move);
}

function insights(a, x) {
  const out = [];
  const share = (k) => fmt(x.zoneShare[k], 0);
  out.push(`أعلى نبض <b>${fmt(a.maxBpm)}</b> عند <b>${fmt(a.maxAtS)} ث</b>، يعني <b>${x.peakPct}٪</b> من أقصى نبض كتبته.`);
  out.push(`المتوسط <b>${fmt(a.avgBpm)}</b> نبضة، والقراءات بتتحرك حواليها بحوالي <b>±${fmt(x.sd)}</b> نبضة.`);
  if (x.warmupS !== null) out.push(`وصلت ٦٠٪ من أقصى نبض بعد <b>${fmt(x.warmupS)} ث</b> من أول قراءة.`);
  else out.push(`النبض ماحصلش ٦٠٪ من أقصى نبض اللي كتبته في الملف ده.`);
  if (x.efforts > 0) out.push(`فيه <b>${x.efforts}</b> فترة مجهود عالي (٨٥٪ وأكتر لمدة ١٠ ث على الأقل)، أطولها <b>${fmt(x.longestHighS)} ث</b>.`);
  else out.push(`مفيش فترة مجهود عالي (٨٥٪ من أقصى نبض لمدة ١٠ ث على الأقل).`);
  out.push(`الوقت فوق ٨٠٪ من أقصى نبض: <b>${fmt(x.timeHighS)} ث</b>، يعني حوالي <b>${fmt(x.zoneShare["80-90%"] + x.zoneShare["90%+"], 0)}٪</b> من وقت الملف.`);
  if (a.dropAfterMax60s !== null) out.push(`بعد أعلى قراءة بـ٦٠ ث نزل النبض <b>${fmt(a.dropAfterMax60s)}</b> نبضة${x.recovery120 !== null ? `، وبعد ١٢٠ ث نزل <b>${fmt(x.recovery120)}</b>` : ""}.`);
  if (a.artifactsRemoved > 0) out.push(`اتصلّحت <b>${a.artifactsRemoved}</b> قراءة مش منطقية (أقل من ٣٥، أو أكتر من ٢١٠، أو قافزة أكتر من ٢٥ نبضة) قبل الحساب.`);
  return out.map((t) => `<li><span class="dot"></span><span>${t}</span></li>`).join("");
}

function run(text, name) {
  $("msg").textContent = ""; $("out").hidden = true; last = null;
  const { rows, errors } = parseCsv(text);
  const maxHr = Number($("maxhr").value);
  if (!(maxHr >= 100 && maxHr <= 230)) { $("msg").textContent = "أقصى نبض لازم يكون بين ١٠٠ و٢٣٠."; return; }
  if (rows.length < 2) { $("msg").innerHTML = `<ul>${(errors.length ? errors : ["محتاج قراءتين صحيحتين على الأقل."]).slice(0, 6).map((e) => `<li>${esc(e)}</li>`).join("")}</ul>`; return; }
  const a = analyze(rows, maxHr);
  const x = extras(rows, a.clean, maxHr, a.maxBpm);
  const warn = errors.length ? `<div>${errors.length} سطر اتخطّى:</div><ul>${errors.slice(0, 5).map((e) => `<li>${esc(e)}</li>`).join("")}${errors.length > 5 ? `<li>و${errors.length - 5} غيرهم</li>` : ""}</ul>` : "";
  $("msg").innerHTML = warn;
  const k = (l, v) => `<div class="k"><small>${l}</small><b>${v}</b></div>`;
  $("kpis").innerHTML = k("عدد القراءات", a.samples) + k("المدة", fmt(a.durationS) + " ث") + k("أقل نبض", fmt(a.minBpm) + " نبضة") + k("المتوسط", fmt(a.avgBpm) + " نبضة") +
    k("أعلى نبض", fmt(a.maxBpm) + " نبضة عند " + fmt(a.maxAtS) + " ث") + k("النزول بعد أعلى قراءة (٦٠ ث)", a.dropAfterMax60s === null ? "الملف قصير" : fmt(a.dropAfterMax60s) + " نبضة") +
    k("فترات مجهود عالي", x.efforts) + k("قراءات اتعدّلت", a.artifactsRemoved);
  $("insights").innerHTML = insights(a, x);
  $("chart").innerHTML = chart(rows, a.clean, a);
  attachTip(rows, a.clean);
  $("zones").innerHTML = ZONES.map(([n]) => `<tr><td>${ZNAME[n] || n}</td><td>${fmt(a.zones[n])} ث</td></tr>`).join("") + `<tr><td>الإجمالي</td><td>${fmt(Object.values(a.zones).reduce((x2, y) => x2 + y, 0))} ث</td></tr>`;
  $("zonenote").textContent = `كل قراءة بتتحسب من وقتها لحد القراءة اللي بعدها بالتوقيتات الحقيقية. آخر قراءة مفيش بعدها، فبتتحسب بمدة الفرق المعتاد، وعشان كده الإجمالي ممكن يزيد عن مدة الملف (${fmt(a.durationS)} ث) بفرق واحد.`;
  $("corr").innerHTML = a.corrected.length ? `<h2>قراءات اتعدّلت (${a.corrected.length})</h2><p class="sub">الأرقام دى اتبدلت بآخر قراءة سليمة فى الخط الأحمر، لأنها برّه ٣٥–٢١٠ نبضة أو قافزة أكتر من ٢٥ نبضة، فممكن يكون فيهم تغيّر حقيقى سريع. الخط الرمادى لسه بيوريك الملف زى ما هو.</p><p>${a.corrected.slice(0, 12).map((c) => `${fmt(c.t, 1)} ث: ${c.bpm} نبضة`).map(esc).join("؛ ")}${a.corrected.length > 12 ? `؛ و${a.corrected.length - 12} غيرهم` : ""}</p>` : "";
  $("out").hidden = false;
  const { clean, ...summary } = a;
  last = { ...summary, extras: x, name: name || "بيانات ملزوقة", at: Date.now() };
  renderSave();
}

function exportCsv() {
  if (!last) return;
  const rows = [["المقياس", "القيمة"], ["الملف", last.name], ["عدد القراءات", last.samples], ["المدة (ث)", fmt(last.durationS)], ["أقل نبض", fmt(last.minBpm)],
    ["المتوسط", fmt(last.avgBpm)], ["أعلى نبض", fmt(last.maxBpm)], ["وقت أعلى نبض (ث)", fmt(last.maxAtS)], ["أقصى نبض مستخدم", last.maxHrUsed],
    ["النزول بعد ٦٠ ث", last.dropAfterMax60s === null ? "" : fmt(last.dropAfterMax60s)], ["قراءات اتعدّلت", last.artifactsRemoved],
    ["فترات مجهود عالي", last.extras.efforts], ["وقت فوق ٨٠٪ (ث)", last.extras.timeHighS]];
  ZONES.forEach(([z]) => rows.push([`وقت ${ZNAME[z]} (ث)`, fmt(last.zones[z])]));
  const csv = "\uFEFF" + rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url; a.download = "pulse-summary.csv"; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function renderSave() {
  const old = $("savebtn"); if (old) old.remove();
  if (!last || !uid) return;
  const b = document.createElement("button"); b.id = "savebtn"; b.type = "button"; b.className = "ghost"; b.textContent = "احفظ الملخص على حسابي";
  b.onclick = async () => { b.disabled = true; try { await save(last); b.textContent = "اتحفظ"; } catch (e) { b.disabled = false; $("msg").textContent = "مش قادر أحفظ: " + (e.code || e.message); } };
  $("out").appendChild(b);
}

async function load() {
  if (mods) return mods;
  const B = "https://www.gstatic.com/firebasejs/11.0.2/";
  const [app, auth, fs] = await Promise.all([import(B + "firebase-app.js"), import(B + "firebase-auth.js"), import(B + "firebase-firestore.js")]);
  const a = app.initializeApp(firebaseConfig);
  return (mods = { auth, fs, au: auth.getAuth(a), db: fs.getFirestore(a) });
}
// Only the numeric summary is stored (never the raw CSV), at users/{uid}/pulse/{id}. Each save is a new document, so devices never overwrite each other.
async function save(s) { const m = await load(), { collection, addDoc } = m.fs; await addDoc(collection(m.db, "users", uid, "pulse"), { json: JSON.stringify(s), updatedAt: Date.now() }); }
async function del(id) { const m = await load(); await m.fs.deleteDoc(m.fs.doc(m.db, "users", uid, "pulse", id)); }

function watch(m) {
  const { collection, onSnapshot } = m.fs;
  unsub = onSnapshot(collection(m.db, "users", uid, "pulse"), (snap) => {
    const items = snap.docs.map((d) => { let j = {}; try { j = JSON.parse(d.data().json); } catch {} return { id: d.id, ...j }; }).sort((p, q) => (q.at || 0) - (p.at || 0));
    $("savedList").innerHTML = items.length ? `<table>${items.map((i) => `<tr><td>${esc(i.name)} <small style="color:#7C7466">${new Date(i.at).toLocaleString("ar-EG")}</small><br>من ${fmt(i.minBpm)} لـ${fmt(i.maxBpm)} نبضة، المتوسط ${fmt(i.avgBpm)}، المدة ${fmt(i.durationS)} ث</td><td><button class="ghost" data-del="${i.id}" aria-label="امسح الملخص المحفوظ">امسح</button></td></tr>`).join("")}</table>` : "<p class='sub'>مفيش ملخصات محفوظة لسه.</p>";
    $("savedList").querySelectorAll("[data-del]").forEach((b) => (b.onclick = () => del(b.dataset.del)));
  }, (e) => { $("savedList").textContent = "مش قادر أحمّل: " + (e.code || e.message); });
}

async function initAuth() {
  const m = await load();
  m.auth.onAuthStateChanged(m.au, (u) => {
    if (unsub) { unsub(); unsub = null; }
    uid = u ? u.uid : null;
    $("who").textContent = u ? u.displayName || u.email || "متسجل" : "";
    $("login").hidden = !!u; $("logout").hidden = !u; $("saved").hidden = !u;
    if (u) watch(m); else $("savedList").innerHTML = "";
    renderSave();
  });
  $("login").onclick = () => m.auth.signInWithPopup(m.au, new m.auth.GoogleAuthProvider()).catch((e) => ($("msg").textContent = "تسجيل الدخول فشل: " + (e.code || e.message)));
  $("logout").onclick = () => m.auth.signOut(m.au);
}

$("go").onclick = () => run($("paste").value, "بيانات ملزوقة");
$("demo").onclick = () => { $("paste").value = SAMPLE; run(SAMPLE, "العيّنة"); };
$("export").onclick = exportCsv;
$("file").onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  if (f.size > 1_000_000) { $("msg").textContent = "الملف أكبر من ١ ميجا."; return; }
  const t = await f.text(); $("paste").value = ""; run(t, f.name);
};
// drag and drop a CSV anywhere on the page
const drop = $("drop");
["dragenter", "dragover"].forEach((ev) => document.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("on"); }));
["dragleave", "drop"].forEach((ev) => document.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("on"); }));
document.addEventListener("drop", async (e) => {
  const f = e.dataTransfer?.files?.[0]; if (!f) return;
  if (f.size > 1_000_000) { $("msg").textContent = "الملف أكبر من ١ ميجا."; return; }
  const t = await f.text(); $("paste").value = ""; run(t, f.name);
});
initAuth().catch(() => { $("login").hidden = true; });

// build trigger test: 17:27
