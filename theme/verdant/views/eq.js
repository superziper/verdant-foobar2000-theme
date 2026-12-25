/* verdant/views/eq.js -- the Equalizer block on the Settings page: presets, curve, sliders.
   Loaded by main.js; every module shares one global scope, so load order is set there. */

var eqMenu = null, // "preset" | "more" | null
  EQ_MENU_HB = [],
  EQ_HB = [], // buttons and switches: {act}
  EQ_SL = [], // sliders: {id, vert, a, len}
  eqDrag = null, // the slider under the mouse button
  eqImg = null; // the block is drawn here, then the visible part is copied to the page

// the bar button goes to the equalizer, and closes the page when already there
function toggleEq() {
  if (view === "settings" && Math.abs(cfgScrollT - CFG_EQ_Y) < 2) {
    toggleSettings();
    return;
  }
  if (view !== "settings") toggleSettings();
  cfgJumpEq = true;
  repaintAll();
}
function clearEqHits() {
  EQ_MENU_HB = [];
  EQ_HB = [];
  EQ_SL = [];
  eqMenu = null;
  eqDrag = null;
}

/* ------------------------- input ------------------------- */
function eqSliderAt(x, y) {
  return hit(EQ_SL, x, y);
}
function eqDragTo(x, y) {
  if (!eqDrag) return;
  var f = clamp01(((eqDrag.vert ? y : x) - eqDrag.a) / eqDrag.len);
  eqSet(eqDrag.id, (eqDrag.vert ? 1 - 2 * f : 2 * f - 1) * EQ_MAX);
  repaintMain();
}
function eqRelease() {
  eqDrag = null;
  eqSave();
  repaintMain();
}
function eqClick(x, y) {
  var t;
  if (eqMenu) {
    t = hit(EQ_MENU_HB, x, y);
    var which = eqMenu;
    eqMenu = null;
    if (t && which === "preset") eqSelect(t.v);
    else if (t) eqAct(t.v);
    repaintAll();
    return true;
  }
  if (!(t = hit(EQ_HB, x, y))) return false;
  if (t.act === "onoff") eqSetOn(!eqIsOn());
  else if (t.act === "auto") eqToggleAuto();
  else if (t.act === "save") eqStore(eqPreset);
  else eqMenu = t.act;
  repaintAll();
  return true;
}
function eqHoverSig(x, y) {
  var i;
  if (eqMenu) return "eqm" + hitIdx(EQ_MENU_HB, x, y);
  if ((i = hitIdx(EQ_HB, x, y)) >= 0) return "eqb" + i;
  if ((i = hitIdx(EQ_SL, x, y)) >= 0) return "eqs" + i;
  return "";
}

/* ------------------------- drawing ------------------------- */
function eqText(v) {
  return (v > 0 ? "+" : "") + Math.round(v * 10) / 10;
}
// every size in the block is in these units, so it keeps its proportions at any UI scale
function eqU(n) {
  return Math.round(n * UISCALE);
}
function eqKnob(gr, cx, cy, hot) {
  var k = eqU(hot ? 13 : 10);
  gr.FillEllipse(cx - k / 2, cy - k / 2, k, k, COL.text);
}
// a slider centred on zero: the fill runs from the middle to the value
function eqVSlider(gr, id, cx, top, h, on) {
  var v = eqGet(id),
    mid = top + h / 2,
    ky = Math.round(mid - (v / EQ_MAX) * (h / 2)),
    hb = { x0: cx - 18, y0: top - 8, x1: cx + 18, y1: top + h + 8 },
    hot = (eqDrag && eqDrag.id === id) || (!eqDrag && !eqMenu && inHot(hb));
  gr.FillSolidRect(cx - 2, top, 4, h, COL.seekbg);
  if (v)
    gr.FillSolidRect(
      cx - 2,
      Math.min(mid, ky),
      4,
      Math.abs(ky - mid),
      on ? COL.green : COL.text3,
    );
  eqKnob(gr, cx, ky, hot);
  hb.id = id;
  hb.vert = true;
  hb.a = top;
  hb.len = h;
  EQ_SL.push(hb);
}
// label, track, value; labelW is measured by the caller so both tracks come out the same length
function eqHSlider(gr, id, label, x, cy, w, labelW, on) {
  var v = eqGet(id),
    vw = gr.CalcTextWidth("-12", FONT.time) + eqU(4),
    sx = x + labelW,
    sw = Math.max(40, w - labelW - vw - eqU(10)),
    mid = sx + sw / 2,
    kx = Math.round(mid + (v / EQ_MAX) * (sw / 2)),
    th = eqU(20),
    hb = { x0: sx - 8, y0: cy - 14, x1: sx + sw + 8, y1: cy + 14 },
    hot = (eqDrag && eqDrag.id === id) || (!eqDrag && !eqMenu && inHot(hb));
  tL(gr, label, FONT.meta, COL.text2, x, cy - th / 2, labelW, th);
  gr.FillSolidRect(sx, cy - 2, sw, 4, COL.seekbg);
  if (v)
    gr.FillSolidRect(
      Math.min(mid, kx),
      cy - 2,
      Math.abs(kx - mid),
      4,
      on ? COL.green : COL.text3,
    );
  eqKnob(gr, kx, cy, hot);
  tR(gr, eqText(v), FONT.time, COL.text2, x + w - vw, cy - th / 2, vw, th);
  hb.id = id;
  hb.vert = false;
  hb.a = sx;
  hb.len = sw;
  EQ_SL.push(hb);
}
function inHot(hb) {
  return hv(hb.x0, hb.y0, hb.x1, hb.y1);
}
function eqCurve(gr, x, y, w, h, lo, hi, on) {
  var n = 80,
    r = eqResponse(n, lo, hi),
    mid = y + h / 2,
    px = [],
    py = [],
    poly = [x, mid],
    i;
  for (i = 0; i < n; i++) {
    var v = Math.max(-1, Math.min(1, r[i] / (EQ_MAX * 1.25)));
    px.push(x + (w * i) / (n - 1));
    py.push(mid - (v * h) / 2);
    poly.push(px[i], py[i]);
  }
  poly.push(x + w, mid);
  try {
    gr.FillPolygon(
      on ? RGBA(30, 215, 96, 34) : RGBA(255, 255, 255, 14),
      0,
      poly,
    );
  } catch (e) {}
  for (i = 1; i < n; i++)
    gr.DrawLine(
      px[i - 1],
      py[i - 1],
      px[i],
      py[i],
      2,
      on ? COL.green : COL.text3,
    );
}
/* The preset list opens on whichever side of its button has more room, and wraps into columns
   when it is still too tall, so any number of saved presets stays reachable. */
function eqDropMenu(gr, anchor, items, cur, top, bottom) {
  var out = [],
    ih = 34,
    cw = eqU(136), // or as wide as the longest entry, up to a point
    below = bottom - anchor.y1 - 20,
    above = anchor.y0 - top - 20,
    up = below < items.length * ih && above > below,
    rows = Math.max(1, Math.floor((up ? above : below) / ih)),
    cols = Math.max(1, Math.ceil(items.length / rows)),
    i;
  rows = Math.min(rows, Math.ceil(items.length / cols));
  for (i = 0; i < items.length; i++)
    cw = Math.max(cw, gr.CalcTextWidth(items[i][0], FONT.pl) + 30);
  cw = Math.min(cw, eqU(220));
  var bw = cols * cw + 10,
    bh = rows * ih + 10,
    iy = up ? anchor.y0 - 6 - bh : anchor.y1 + 6,
    bx = Math.max(
      R.main.x + 8,
      Math.min(anchor.x0, R.main.x + R.main.w - bw - 8),
    );
  gr.FillSolidRect(bx + 3, iy + 4, bw, bh, RGBA(0, 0, 0, 120));
  gr.FillRoundRect(bx, iy, bw, bh, 8, 8, RGB(43, 43, 43));
  for (i = 0; i < items.length; i++) {
    var x = bx + 5 + Math.floor(i / rows) * cw,
      y = iy + 5 + (i % rows) * ih;
    if (hv(x, y, x + cw, y + ih))
      gr.FillRoundRect(x, y, cw, ih, 5, 5, RGBA(255, 255, 255, 20));
    tL(
      gr,
      items[i][0],
      FONT.pl,
      items[i][1] === cur ? COL.green : COL.text,
      x + 12,
      y,
      cw - 18,
      ih,
    );
    out.push({ x0: x, y0: y, x1: x + cw, y1: y + ih, v: items[i][1] });
  }
  return out;
}
/* The one place that knows where things are. pad is the air a settings row has above and below its
   control, so the block sits under its heading, and over the next one, like any other row. */
function eqLayout(gr) {
  var lhL = lineH(gr, FONT.meta),
    L = {
      ph: Math.max(36, lhL + 18),
      gap: eqU(12),
      curveH: eqU(72), // the plot; the card adds a row for the Hz labels
      sliderH: eqU(102),
      valueH: lineH(gr, FONT.time),
      labelH: lineH(gr, FONT.plSub),
      lowH: Math.max(eqU(22), lhL),
    };
  L.pad = Math.round((Math.max(L.ph + 20, lhL + 30) - L.ph) / 2);
  L.curveY = L.pad + L.ph + L.gap;
  L.hzY = L.curveY + L.curveH - eqU(4);
  L.cardH = L.hzY + L.labelH + eqU(4) - L.curveY;
  L.valueY = L.curveY + L.cardH + L.gap;
  L.sliderY = L.valueY + L.valueH + eqU(10);
  L.labelY = L.sliderY + L.sliderH + eqU(10);
  L.lowY = L.labelY + L.labelH + eqU(14);
  L.h = L.lowY + L.lowH + L.pad;
  return L;
}
/* The curve on its card, with its axes. Its frequencies line up with the sliders underneath:
   a band is one column wide and one octave apart, so every point sits above what moves it. */
function eqGraph(gr, L, x, w, cw, on) {
  var lo = EQ_FREQS[0] / Math.SQRT2,
    hi = EQ_FREQS[EQ_FREQS.length - 1] * Math.SQRT2,
    px = x + Math.round(cw),
    pw = x + w - px,
    top = L.curveY + eqU(8),
    h = L.curveH - eqU(16),
    mid = top + h / 2,
    lh = L.labelH,
    rad = eqU(8),
    at = function (f) {
      return px + (pw * Math.log(f / lo)) / Math.log(hi / lo);
    };
  gr.FillRoundRect(x, L.curveY, w, L.cardH, rad, rad, RGBA(255, 255, 255, 8));

  // gain, up the side
  [EQ_MAX, 0, -EQ_MAX].forEach(function (db) {
    var ly = mid - ((db / (EQ_MAX * 1.25)) * h) / 2;
    gr.FillSolidRect(px, ly, pw, 1, db ? RGBA(255, 255, 255, 12) : COL.line);
    tC(
      gr,
      db ? eqText(db) + " dB" : "0 dB",
      FONT.plSub,
      COL.text3,
      x,
      ly - lh / 2,
      cw,
      lh,
    );
  });
  // pitch, along the bottom
  [
    [100, "100 Hz"],
    [1000, "1 kHz"],
    [10000, "10 kHz"],
  ].forEach(function (t) {
    var tx = Math.round(at(t[0]));
    gr.FillSolidRect(tx, top, 1, h, RGBA(255, 255, 255, 12));
    tC(gr, t[1], FONT.plSub, COL.text3, tx - cw, L.hzY, cw * 2, lh);
  });
  // and what those pitches are called
  [
    ["Bass", lo, 250],
    ["Mids", 250, 4000],
    ["Treble", 4000, hi],
  ].forEach(function (z) {
    var a = at(z[1]);
    tC(gr, z[0], FONT.plSub, COL.text3, a, L.curveY + 2, at(z[2]) - a, lh);
  });

  eqCurve(gr, px, top, pw, h, lo, hi, on);
}
// everything in the block, in the block's own coordinates
function eqBody(gr, L, x, w) {
  var on = eqIsOn(),
    ph = L.ph,
    y = L.pad,
    pw = Math.min(eqU(200), w - eqU(190)),
    pill = drawDropPill(gr, x, y, pw, ph, eqPreset, eqMenu === "preset");
  pill.act = "preset";
  EQ_HB.push(pill);

  // preset, save, more, on/off
  var gap = eqU(8),
    bx = x + pw + gap;
  if (eqModified()) {
    var vw = gr.CalcTextWidth("Save", FONT.pl) + eqU(36),
      hbV = dlgBtn(
        gr,
        bx,
        y,
        vw,
        ph,
        "Save",
        RGB(52, 52, 52),
        RGB(66, 66, 66),
        COL.text,
      );
    hbV.act = "save";
    EQ_HB.push(hbV);
    bx += vw + gap;
  }
  if (hv(bx, y, bx + ph, y + ph))
    gr.FillEllipse(bx, y, ph, ph, RGBA(255, 255, 255, 26));
  drawIcon(gr, "more", COL.text, bx, y, ph, ph, eqU(18));
  EQ_HB.push({ x0: bx, y0: y, x1: bx + ph, y1: y + ph, act: "more" });
  var sw = Math.round(ph * 1.55), // the size every switch on this page has
    shh = Math.round(ph * 0.72),
    hbS = drawSwitch(
      gr,
      x + w - sw,
      y + Math.round((ph - shh) / 2),
      sw,
      shh,
      on,
      true,
    );
  hbS.act = "onoff";
  EQ_HB.push(hbS);

  var cw = w / (EQ_FREQS.length + 1),
    bandX = x + Math.round(cw);
  eqGraph(gr, L, x, w, cw, on);

  // preamp, then the bands
  var i, lw;
  for (i = -1; i < EQ_FREQS.length; i++) {
    var id = i < 0 ? "pre" : i,
      cx = Math.round(x + cw * (i + 1) + cw / 2);
    lw = Math.floor(cw);
    tC(
      gr,
      eqText(eqGet(id)),
      FONT.time,
      COL.text2,
      cx - lw / 2,
      L.valueY,
      lw,
      L.valueH,
    );
    eqVSlider(gr, id, cx, L.sliderY, L.sliderH, on);
    tC(
      gr,
      i < 0 ? "Preamp" : EQ_LABELS[i],
      FONT.plSub,
      i < 0 ? COL.text : COL.text2,
      cx - lw / 2 - 4,
      L.labelY,
      lw + 8,
      L.labelH,
    );
  }
  gr.FillSolidRect(bandX, L.sliderY, 1, L.sliderH, COL.line);

  // auto preamp, bass, treble: equal air between the three
  var cy = L.lowY + Math.round(L.lowH / 2),
    th = eqU(20),
    aw = eqU(32) + eqU(8) + gr.CalcTextWidth("Auto preamp", FONT.meta),
    between = eqU(24),
    labelW = gr.CalcTextWidth("Treble", FONT.meta) + eqU(12),
    hw = Math.floor((w - aw - between * 2) / 2),
    hbA = drawSwitch(gr, x, cy - eqU(9), eqU(32), eqU(18), eqCur.auto, true);
  tL(
    gr,
    "Auto preamp",
    FONT.meta,
    COL.text2,
    x + eqU(40),
    cy - th / 2,
    aw - eqU(40) + 4,
    th,
  );
  hbA.x1 = x + aw;
  hbA.act = "auto";
  EQ_HB.push(hbA);
  eqHSlider(gr, "bass", "Bass", x + aw + between, cy, hw, labelW, on);
  eqHSlider(gr, "treble", "Treble", x + w - hw, cy, hw, labelW, on);
}
// move a block-local hitbox onto the page; false when it is scrolled out of sight
function eqPlace(hb, ox, oy, top, bottom) {
  hb.x0 += ox;
  hb.x1 += ox;
  hb.y0 = Math.max(top, hb.y0 + oy);
  hb.y1 = Math.min(bottom, hb.y1 + oy);
  if (hb.a !== undefined) hb.a += hb.vert ? oy : ox;
  return hb.y1 > hb.y0;
}
/* Nothing clips drawing here, and this block is far too tall to drop whole when it is only partly
   in view, so it is painted off screen and the slice between top and bottom is copied over. */
function drawEqBlock(gr, x, y, w, top, bottom) {
  var L = eqLayout(gr),
    pad = 10, // knobs and end labels reach a little past the column
    iw = w + pad * 2,
    ih = L.h,
    ox = x - pad,
    oy = y;
  if (!eqImg || eqImg.Width !== iw || eqImg.Height !== ih)
    eqImg = gdi.CreateImage(iw, ih);
  var g = eqImg.GetGraphics(),
    keepX = mx,
    keepY = my;
  g.SetSmoothingMode(2);
  g.FillSolidRect(0, 0, iw, ih, COL.base);
  // hover is tested against the pointer, so the pointer has to be in block coordinates too
  mx = keepY >= top && keepY < bottom ? keepX - ox : -10000;
  my = keepY - oy;
  try {
    eqBody(g, L, pad, w);
  } finally {
    mx = keepX;
    my = keepY;
    eqImg.ReleaseGraphics(g);
  }
  var from = Math.max(0, top - oy),
    to = Math.min(ih, bottom - oy);
  if (to > from)
    gr.DrawImage(eqImg, ox, oy + from, iw, to - from, 0, from, iw, to - from);
  EQ_HB = EQ_HB.filter(function (h) {
    return eqPlace(h, ox, oy, top, bottom);
  });
  EQ_SL = EQ_SL.filter(function (h) {
    return eqPlace(h, ox, oy, top, bottom);
  });
}
// after the rows, so it floats over them; closes itself once its button has scrolled away
function drawEqMenu(gr, top, bottom) {
  EQ_MENU_HB = [];
  if (!eqMenu) return;
  var anchor = null,
    i;
  for (i = 0; i < EQ_HB.length; i++)
    if (EQ_HB[i].act === eqMenu) anchor = EQ_HB[i];
  if (!anchor) {
    eqMenu = null;
    return;
  }
  var items = [],
    names;
  if (eqMenu === "preset") {
    names = eqNames();
    for (i = 0; i < names.length; i++) items.push([names[i], names[i]]);
  } else items = eqActions();
  EQ_MENU_HB = eqDropMenu(
    gr,
    anchor,
    items,
    eqMenu === "preset" ? eqPreset : null,
    top,
    bottom,
  );
}
