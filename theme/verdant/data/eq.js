/* verdant/data/eq.js -- equalizer state, presets, and the hand-off to foo_verdant.
   Loaded by main.js; every module shares one global scope, so load order is set there. */

/* The panel owns the settings and foo_verdant owns the sound. Two files in the profile:
     verdant-eq.json  what the user has: current sliders and saved presets
     verdant-eq.txt   what the DSP should do, rewritten on every change and followed by the
                      component's menu command (native/foo_verdant/src/eq.cpp)
   foobar2000 keeps the DSP and its settings in the playback chain, so nothing needs
   re-applying at startup. */

var EQ_FREQS = [31.25, 62.5, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
var EQ_LABELS = [
  "31",
  "62",
  "125",
  "250",
  "500",
  "1k",
  "2k",
  "4k",
  "8k",
  "16k",
];
var EQ_Q = 1.41,
  EQ_MAX = 12,
  EQ_BASS_HZ = 100,
  EQ_TREBLE_HZ = 8000,
  EQ_RATE = 48000; // for the drawn curve only; the DSP uses the real rate
var EQ_DSP_NAME = "Verdant equalizer";

var EQ_BUILTIN = [
  ["Flat", [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]],
  ["Bass booster", [6, 5, 4, 2.5, 1, 0, 0, 0, 0, 0]],
  ["Bass reducer", [-6, -5, -4, -2.5, -1, 0, 0, 0, 0, 0]],
  ["Treble booster", [0, 0, 0, 0, 0, 1, 2.5, 4, 5, 6]],
  ["Treble reducer", [0, 0, 0, 0, 0, -1, -2.5, -4, -5, -6]],
  ["Vocal booster", [-2, -2.5, -2, 0, 2.5, 4, 4, 2.5, 0.5, -1]],
  ["Acoustic", [4, 3.5, 2.5, 1, 1.5, 1.5, 2.5, 3, 2.5, 1.5]],
  ["Classical", [4, 3, 2, 1.5, -1, -1, 0, 1.5, 2.5, 3]],
  ["Dance", [3.5, 6, 4.5, 0, 1.5, 3, 4.5, 4, 3, 0]],
  ["Electronic", [4, 3.5, 1, 0, -2, 1.5, 0.5, 1, 4, 4.5]],
  ["Hip hop", [5, 4, 1.5, 3, -1, -1, 1.5, -0.5, 2, 3]],
  ["Jazz", [3.5, 2.5, 1, 2, -1.5, -1.5, 0, 1, 2.5, 3]],
  ["Pop", [-1.5, -1, 0, 2, 4, 4, 2, 0, -1, -1.5]],
  ["Rock", [4.5, 3.5, 3, 1, -0.5, -1, 0.5, 2.5, 3.5, 4]],
  ["Loudness", [6, 4, 0, 0, -2, 0, -1, -4, 4, 1]],
  ["Small speakers", [5, 4, 3.5, 2.5, 1, 0, -1.5, -2.5, -3.5, -4]],
];

var eqPresent = false,
  eqPath = null,
  eqPreset = "Flat", // the preset the sliders started from
  eqCur = null, // {g:[10], pre, auto, bass, treble}
  eqUser = {}, // saved presets by name: new ones, and edited built-ins
  eqHidden = [], // built-in presets the user deleted; Restore brings them back
  eqPushT = null,
  eqPushAgain = false;

function eqValue(v, lim) {
  v = Number(v);
  if (!isFinite(v)) return 0;
  return Math.round(Math.max(-lim, Math.min(lim, v)) * 2) / 2; // half-dB steps
}
// always a fresh, complete, in-range copy -- the JSON file is one a user can edit
function eqClean(s) {
  s = s || {};
  var g = [],
    i;
  for (i = 0; i < EQ_FREQS.length; i++)
    g.push(eqValue(s.g ? s.g[i] : 0, EQ_MAX));
  return {
    g: g,
    pre: eqValue(s.pre, EQ_MAX),
    auto: s.auto !== false,
    bass: eqValue(s.bass, EQ_MAX),
    treble: eqValue(s.treble, EQ_MAX),
  };
}
function eqBuiltinIdx(name) {
  for (var i = 0; i < EQ_BUILTIN.length; i++)
    if (EQ_BUILTIN[i][0] === name) return i;
  return -1;
}
function eqHas(name) {
  return Object.prototype.hasOwnProperty.call(eqUser, name);
}
function eqStored(name) {
  if (eqHas(name)) return eqClean(eqUser[name]);
  var i = eqBuiltinIdx(name);
  return eqClean(i < 0 ? null : { g: EQ_BUILTIN[i][1] });
}
function eqNames() {
  var out = [],
    own = [],
    i,
    k;
  for (i = 0; i < EQ_BUILTIN.length; i++)
    if (eqHidden.indexOf(EQ_BUILTIN[i][0]) < 0) out.push(EQ_BUILTIN[i][0]);
  for (k in eqUser) if (eqHas(k) && eqBuiltinIdx(k) < 0) own.push(k);
  own.sort();
  return out.concat(own);
}
function eqModified() {
  return JSON.stringify(eqCur) !== JSON.stringify(eqStored(eqPreset));
}

/* ------------------------- files ------------------------- */
function eqFile(name) {
  var p = artDiskProfile();
  return p ? p + name : "";
}
function eqSave() {
  var p = eqFile("verdant-eq.json");
  if (!p) return;
  try {
    utils.WriteTextFile(
      p,
      JSON.stringify(
        { preset: eqPreset, cur: eqCur, user: eqUser, hidden: eqHidden },
        null,
        2,
      ),
      false,
    );
  } catch (e) {}
}
function eqLoad() {
  var p = eqFile("verdant-eq.json"),
    d = null;
  try {
    if (p && utils.IsFile(p)) d = JSON.parse(utils.ReadUTF8(p));
  } catch (e) {
    d = null;
  }
  if (d && d.user) eqUser = d.user;
  // Flat stays whatever the file says: it is what a delete falls back to
  eqHidden = [];
  if (d && d.hidden && d.hidden.length)
    for (var i = 0; i < EQ_BUILTIN.length; i++) {
      var n = EQ_BUILTIN[i][0];
      if (n !== "Flat" && d.hidden.indexOf(n) >= 0) eqHidden.push(n);
    }
  if (
    d &&
    d.preset &&
    (eqHas(d.preset) || eqBuiltinIdx(d.preset) >= 0) &&
    eqHidden.indexOf(d.preset) < 0
  )
    eqPreset = d.preset;
  eqCur = d && d.cur ? eqClean(d.cur) : eqStored(eqPreset);
}

/* ------------------------- the component ------------------------- */
function eqInit() {
  eqLoad();
  eqPresent = false;
  try {
    var cmds = JSON.parse(fb.EnumerateMainMenuCommands());
    for (var i = 0; i < cmds.length; i++) {
      var p = cmds[i].FullPath || "";
      if (p.toLowerCase().indexOf("apply verdant equalizer") >= 0) {
        eqPath = p;
        eqPresent = true;
        break;
      }
    }
  } catch (e) {}
}
// the playback chain is the truth: foobar's own DSP Manager can remove the entry too
function eqIsOn() {
  if (!eqPresent) return false;
  try {
    var d = fb.GetActiveDSPs();
    for (var i = 0; i < d.length; i++) if (d[i] === EQ_DSP_NAME) return true;
  } catch (e) {}
  return false;
}
function eqEngineText(on) {
  var out = ["on=" + (on ? 1 : 0), "preamp=" + eqPreampDb()],
    b = eqBands(),
    i;
  for (i = 0; i < b.length; i++)
    out.push("band=" + [b[i].type, b[i].f, b[i].g, b[i].q].join(","));
  return out.join("\r\n") + "\r\n";
}
function eqSend(on) {
  var p = eqFile("verdant-eq.txt");
  if (!p || !eqPresent) return;
  try {
    utils.WriteTextFile(p, eqEngineText(on), false);
    fb.RunMainMenuCommand(eqPath);
  } catch (e) {}
}
function eqSetOn(on) {
  eqSend(on);
  repaintAll();
}
/* Sliders move faster than the chain needs to hear about it: send at once, then at most
   every 80ms, always ending on the latest values. Nothing is sent while the EQ is off. */
function eqPush() {
  if (eqPushT) {
    eqPushAgain = true;
    return;
  }
  if (!eqIsOn()) return;
  eqSend(true);
  eqPushT = window.SetTimeout(function () {
    eqPushT = null;
    if (eqPushAgain) {
      eqPushAgain = false;
      eqPush();
    }
  }, 80);
}

/* ------------------------- response ------------------------- */
function eqBands() {
  var out = [],
    i;
  for (i = 0; i < EQ_FREQS.length; i++)
    out.push({ type: "peak", f: EQ_FREQS[i], g: eqCur.g[i], q: EQ_Q });
  out.push({ type: "lowshelf", f: EQ_BASS_HZ, g: eqCur.bass, q: 0.707 });
  out.push({ type: "highshelf", f: EQ_TREBLE_HZ, g: eqCur.treble, q: 0.707 });
  return out;
}
// gain in dB of one band at f: the same cookbook filters as the DSP, evaluated on paper
function eqBandDb(b, f) {
  if (!b.g) return 0;
  var w0 = (2 * Math.PI * b.f) / EQ_RATE,
    cw = Math.cos(w0),
    al = Math.sin(w0) / (2 * b.q),
    A = Math.pow(10, b.g / 40),
    sq = 2 * Math.sqrt(A) * al,
    b0,
    b1,
    b2,
    a0,
    a1,
    a2;
  if (b.type === "lowshelf") {
    b0 = A * (A + 1 - (A - 1) * cw + sq);
    b1 = 2 * A * (A - 1 - (A + 1) * cw);
    b2 = A * (A + 1 - (A - 1) * cw - sq);
    a0 = A + 1 + (A - 1) * cw + sq;
    a1 = -2 * (A - 1 + (A + 1) * cw);
    a2 = A + 1 + (A - 1) * cw - sq;
  } else if (b.type === "highshelf") {
    b0 = A * (A + 1 + (A - 1) * cw + sq);
    b1 = -2 * A * (A - 1 + (A + 1) * cw);
    b2 = A * (A + 1 + (A - 1) * cw - sq);
    a0 = A + 1 - (A - 1) * cw + sq;
    a1 = 2 * (A - 1 - (A + 1) * cw);
    a2 = A + 1 - (A - 1) * cw - sq;
  } else {
    b0 = 1 + al * A;
    b1 = -2 * cw;
    b2 = 1 - al * A;
    a0 = 1 + al / A;
    a1 = -2 * cw;
    a2 = 1 - al / A;
  }
  var w = (2 * Math.PI * f) / EQ_RATE,
    c1 = Math.cos(w),
    s1 = Math.sin(w),
    c2 = Math.cos(2 * w),
    s2 = Math.sin(2 * w),
    nr = b0 + b1 * c1 + b2 * c2,
    ni = b1 * s1 + b2 * s2,
    dr = a0 + a1 * c1 + a2 * c2,
    di = a1 * s1 + a2 * s2;
  return (10 * Math.log((nr * nr + ni * ni) / (dr * dr + di * di))) / Math.LN10;
}
// n points from lo to hi Hz, log spaced
function eqResponse(n, lo, hi) {
  lo = lo || 20;
  hi = hi || 20000;
  var bands = eqBands(),
    out = [],
    i,
    j,
    f,
    db;
  for (i = 0; i < n; i++) {
    f = lo * Math.pow(hi / lo, i / (n - 1));
    db = 0;
    for (j = 0; j < bands.length; j++) db += eqBandDb(bands[j], f);
    out.push(db);
  }
  return out;
}
// Auto preamp takes off exactly what the loudest point of the curve adds
function eqPreampDb() {
  if (!eqCur.auto) return eqCur.pre;
  var r = eqResponse(120),
    top = 0,
    i;
  for (i = 0; i < r.length; i++) if (r[i] > top) top = r[i];
  return top ? -Math.ceil(top * 10) / 10 : 0;
}

/* ------------------------- editing ------------------------- */
// id: 0..9 a band, or "pre" | "bass" | "treble"
function eqGet(id) {
  if (id === "pre") return eqCur.auto ? eqPreampDb() : eqCur.pre;
  return typeof id === "number" ? eqCur.g[id] : eqCur[id];
}
function eqSet(id, v) {
  v = eqValue(v, EQ_MAX);
  if (id === "pre") {
    eqCur.auto = false; // moving it by hand is how auto is taken over
    eqCur.pre = v;
  } else if (typeof id === "number") eqCur.g[id] = v;
  else eqCur[id] = v;
  eqPush();
}
function eqToggleAuto() {
  eqCur.auto = !eqCur.auto;
  if (!eqCur.auto) eqCur.pre = 0;
  eqSave();
  eqPush();
  repaintAll();
}
function eqSelect(name) {
  eqPreset = name;
  eqCur = eqStored(name);
  eqSave();
  eqPush();
  repaintAll();
}
function eqStore(name) {
  eqUser[name] = eqClean(eqCur);
  eqPreset = name;
  eqSave();
  repaintAll();
}
// "" when cancelled, or when the name is taken or is one JSON objects reserve
function eqAskName(title, dflt) {
  var s = "";
  try {
    s = utils.InputBox(0, "Preset name:", title, dflt, true);
  } catch (e) {
    return "";
  }
  s = String(s).replace(/^\s+|\s+$/g, "");
  if (!s || s === "__proto__") return "";
  // deleted built-ins keep their names too, or Restore would have two of one
  var names = eqNames().concat(eqHidden),
    i;
  for (i = 0; i < names.length; i++)
    if (names[i].toLowerCase() === s.toLowerCase()) {
      try {
        utils.MessageBox('"' + names[i] + '" already exists.', title, 0, 48);
      } catch (e2) {}
      return "";
    }
  return s;
}
function eqAct(act) {
  var n;
  if (act === "new") {
    n = eqAskName("New preset", "My preset");
    if (!n) return;
    eqCur = eqClean(null);
    eqStore(n);
    eqPush();
  } else if (act === "duplicate") {
    n = eqAskName("Duplicate preset", eqPreset + " copy");
    if (n) eqStore(n);
  } else if (act === "rename") {
    n = eqAskName("Rename preset", eqPreset);
    if (!n) return;
    eqUser[n] = eqUser[eqPreset];
    delete eqUser[eqPreset];
    eqPreset = n;
    eqSave();
    repaintAll();
  } else if (act === "delete") {
    var ok = 0;
    try {
      ok = utils.MessageBox(
        'Delete "' + eqPreset + '"?',
        "Delete preset",
        1,
        48,
      );
    } catch (e) {}
    if (ok !== 1) return;
    delete eqUser[eqPreset];
    if (eqBuiltinIdx(eqPreset) >= 0) eqHidden.push(eqPreset);
    eqSelect("Flat");
  } else if (act === "restore") {
    eqHidden = [];
    eqSave();
    repaintAll();
  } else if (act === "reset") {
    delete eqUser[eqPreset];
    eqSelect(eqPreset);
  }
}
// what the "..." menu offers for the current preset, as [label, act] pairs
function eqActions() {
  var own = eqBuiltinIdx(eqPreset) < 0,
    out = [
      ["New", "new"],
      ["Duplicate", "duplicate"],
    ];
  if (own) out.push(["Rename", "rename"]);
  else if (eqHas(eqPreset) || eqModified()) out.push(["Reset", "reset"]);
  if (eqPreset !== "Flat") out.push(["Delete", "delete"]);
  if (eqHidden.length) out.push(["Restore default presets", "restore"]);
  return out;
}
