import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "./style.css";
import { E, ONLINE, API, api, applicaRemota, nuovaPartitaOnline, inviaMessaggio, leggiSessione, salvaSessione, dimenticaSessione } from "./online.js";
import { giocaTurno } from "./game/bot.js";
import { CFG } from "./game/config.js";

const BOUNDS = [[7.9087, 45.5942], [8.4135, 45.9533]];
const SAT = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const DEM = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";
const GRIGIO = "#9e9e9e";

const map = new maplibregl.Map({
  container: "map",
  style: {
    glyphs: "https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf",
    version: 8,
    sources: {
      sat: { type: "raster", tiles: [SAT], tileSize: 256, maxzoom: 19, attribution: "Tiles © Esri, Maxar, Earthstar Geographics" },
      dem: { type: "raster-dem", tiles: [DEM], tileSize: 256, encoding: "terrarium", maxzoom: 14, attribution: "Rilievo © AWS Terrain Tiles" },
    },
    layers: [{ id: "sat", type: "raster", source: "sat", paint: { "raster-fade-duration": 0 } }],
  },
  bounds: BOUNDS,
  fitBoundsOptions: { padding: { top: 120, bottom: 90, left: 60, right: 300 } },
  pitch: 55, bearing: -15, maxPitch: 75,
  attributionControl: false,
  maxBounds: [[BOUNDS[0][0] - 0.5, BOUNDS[0][1] - 0.5], [BOUNDS[1][0] + 0.5, BOUNDS[1][1] + 0.5]],
});

// rotazione con il tasto destro: gestita qui, con i versi sinistra/destra e su/giù scelti dall'utente
map.dragRotate.disable();
{
  let rot = null;
  map.getCanvasContainer().addEventListener("mousedown", (e) => { if (e.button === 2) rot = { x: e.clientX, y: e.clientY }; });
  window.addEventListener("mousemove", (e) => {
    if (!rot) return;
    const dx = e.clientX - rot.x, dy = e.clientY - rot.y;
    rot = { x: e.clientX, y: e.clientY };
    map.setBearing(map.getBearing() + dx * 0.8);
    map.setPitch(Math.max(0, Math.min(map.getMaxPitch(), map.getPitch() - dy * 0.5)));
  });
  window.addEventListener("mouseup", (e) => { if (e.button === 2) rot = null; });
}

let scambioCon = null;
let S = null, MAPPA = null, PLANCIA = null, sel = null, azione = null, modo = "normale";
const labels = {};
const etichette = {};
// fonti dei dati della mappa, in basso a sinistra
{
  const f = document.createElement("div");
  f.id = "fonti";
  f.innerHTML = 'Immagini: © Esri, Maxar, Earthstar Geographics · Rilievo: © Mapzen / AWS Terrain Tiles';
  document.body.appendChild(f);
}
window.__map = map; window.__aggiorna = () => aggiorna(); Object.defineProperty(window, "__S", { get: () => S });
const $ = (id) => document.getElementById(id);
const mioTurno = () => !ONLINE.attivo || S.turno === ONLINE.seat;   // online agisce solo chi è di turno
const Maiusc = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const NOMI_INVENTATI = ["Aldo", "Bruna", "Carlo", "Dora", "Enzo", "Fides"];
const territoriDi = (S, p) => Object.values(S.nodi).filter((n) => n.own === p);

function avviso(t) { const a = $("avviso"); a.textContent = t; a.hidden = false; clearTimeout(avviso.h); avviso.h = setTimeout(() => (a.hidden = true), 2600); }
function esito(r) { if (r && r.msg) avviso(r.msg); return r && r.ok; }

// ---------- mappa ----------
// tutti gli anelli con lo stesso verso (antiorario), così il contorno sfalsato cade sempre dentro al territorio
function antiorario(ring) {
  let area = 0;
  for (let i = 0; i < ring.length - 1; i++) area += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  return area < 0 ? ring.slice().reverse() : ring;
}
function geojsonTerritori() {
  return {
    type: "FeatureCollection",
    features: PLANCIA.territori.features.filter((f) => S.nodi[f.properties.id]).map((f) => {
      const n = S.nodi[f.properties.id];
      const col = n.own === null ? GRIGIO : S.giocatori[n.own].colore;
      const regColore = CFG.coloriRegioni[n.regione] || "#222";
      const geometry = { ...f.geometry, coordinates: [antiorario(f.geometry.coordinates[0])] };
      return { ...f, geometry, properties: { ...f.properties, colore: col, regColore, sel: sel === n.id ? 1 : 0 } };
    }),
  };
}
function aggiornaMappa() {
  map.getSource("territori").setData(geojsonTerritori());
  aggiornaPallini();
}

// pallini al centro di ogni territorio: layer della mappa (seguono il rilievo), totale truppe e dettaglio al passaggio
const centroidi = {};
// punto dentro il poligono più lontano dai bordi (centro visivo, anche per forme irregolari)
function centroVisivo(ring) {
  const pts = ring.slice(0, ring.length - 1);
  const dentro = (x, y) => {
    let c = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  const distBordo = (x, y) => {
    let d = Infinity;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [ax, ay] = pts[j], [bx, by] = pts[i];
      const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
      const u = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
      d = Math.min(d, Math.hypot(ax + u * dx - x, ay + u * dy - y));
    }
    return d;
  };
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  let best = null, bestD = -1;
  for (let i = 0; i <= 30; i++) for (let j = 0; j <= 30; j++) {
    const x = x0 + ((x1 - x0) * i) / 30, y = y0 + ((y1 - y0) * j) / 30;
    if (!dentro(x, y)) continue;
    const d = distBordo(x, y);
    if (d > bestD) { bestD = d; best = [x, y]; }
  }
  return best || [(x0 + x1) / 2, (y0 + y1) / 2];
}
// centroide geometrico del poligono (pesato per area); se cade fuori si usa il centro visivo
const poligoni = {};
function puntoDentro(x, y, pts) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
function centroideArea(ring) {
  const k = Math.cos((45.77 * Math.PI) / 180);
  const pts = ring.slice(0, ring.length - 1).map(([x, y]) => [x * k, y]);
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % pts.length];
    const cr = x0 * y1 - x1 * y0;
    a += cr; cx += (x0 + x1) * cr; cy += (y0 + y1) * cr;
  }
  a /= 2;
  if (Math.abs(a) < 1e-14) return null;
  return [cx / (6 * a) / k, cy / (6 * a)];
}
function calcolaCentroidi() {
  PLANCIA.territori.features.filter((f) => MAPPA.nodes.some((n) => n.id === f.properties.id)).forEach((f) => {
    const ring = f.geometry.coordinates[0];
    const pts = ring.slice(0, ring.length - 1);
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    poligoni[f.properties.id] = { pts, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
    const c = centroideArea(ring);
    centroidi[f.properties.id] = c && puntoDentro(c[0], c[1], pts) ? c : centroVisivo(ring);
  });
}
function territorioSotto(lng, lat) {
  for (const [id, g] of Object.entries(poligoni)) {
    if (lng < g.x0 || lng > g.x1 || lat < g.y0 || lat > g.y1) continue;
    if (puntoDentro(lng, lat, g.pts)) return id;
  }
  return null;
}
function aggiornaPallini() {
  if (!S || !map.getSource("pallini")) return;
  const features = Object.keys(centroidi).map((id) => {
    const n = S.nodi[id], u = n.u;
    const colore = n.own === null ? "#e0e0e0" : S.giocatori[n.own].colore;
    return { type: "Feature", properties: { id, n: String(u.f + u.a + u.k), colore, txt: n.own !== null ? "#fff" : "#222",
      f: u.f, a: u.a, k: u.k, nome: n.nome, regione: n.regione || "", ed: Object.keys(n.edifici)[0] || "", cap: !!n.capitale }, geometry: { type: "Point", coordinates: centroidi[id] } };
  });
  map.getSource("pallini").setData({ type: "FeatureCollection", features });
}
// ---------- freccia parabolica d'attacco (overlay SVG, segue il mouse e si fissa sul bersaglio) ----------
const NS = "http://www.w3.org/2000/svg";
let frSvg = null, frMouse = null;
function avviaFreccia() {
  frSvg = document.createElementNS(NS, "svg");
  frSvg.setAttribute("class", "freccia-att");
  frSvg.innerHTML = `<path class="fr-ombra"/><path class="fr-corpo"/><path class="fr-pulse" pathLength="1"/><polygon class="fr-punta"/>`;
  map.getContainer().appendChild(frSvg);
  map.on("click", (e) => { frMouse = e.point; });
  map.on("mousemove", (e) => { frMouse = e.point; if (frSvg.style.display !== "none") disegnaFreccia(); });
  map.on("render", disegnaFreccia);
}
function estremiFreccia() {
  if (!S || S.fase !== "attacco") return null;
  if (att) return att.conquistato ? null : { a: centroidi[att.src], b: centroidi[att.dst] };   // freccia fissata sul bersaglio
  if (sel !== null && S.nodi[sel].own === S.turno && frMouse) return { a: centroidi[sel], b: null };   // freccia che segue il mouse
  return null;
}
function disegnaFreccia() {
  if (!frSvg) return;
  const ext = estremiFreccia();
  if (!ext || !ext.a) { frSvg.style.display = "none"; return; }
  const p0 = map.project(ext.a), p2 = ext.b ? map.project(ext.b) : { x: frMouse.x, y: frMouse.y };
  const dx = p2.x - p0.x, dy = p2.y - p0.y, dist = Math.hypot(dx, dy);
  if (dist < 6) { frSvg.style.display = "none"; return; }
  const cx = (p0.x + p2.x) / 2, cy = (p0.y + p2.y) / 2 - Math.max(40, dist * 0.45);   // l'arco sale verso l'alto dello schermo
  const R = 17;   // la freccia parte e arriva fuori dai pallini, così le truppe restano visibili
  let sx = cx - p0.x, sy = cy - p0.y; const sl = Math.hypot(sx, sy) || 1; sx /= sl; sy /= sl;
  const q0 = { x: p0.x + sx * R, y: p0.y + sy * R };
  let tx = p2.x - cx, ty = p2.y - cy; const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
  const tip = ext.b ? { x: p2.x - tx * R, y: p2.y - ty * R } : p2;   // sul bersaglio la punta si ferma prima del pallino; con il mouse segue il cursore
  const L = 13, W = 8;
  const bx = tip.x - tx * L, by = tip.y - ty * L;
  const d = `M${q0.x.toFixed(1)} ${q0.y.toFixed(1)} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)}`;
  frSvg.style.display = "block";
  frSvg.style.setProperty("--c", S.giocatori[S.turno].colore);
  frSvg.querySelectorAll("path").forEach((el) => el.setAttribute("d", d));
  frSvg.querySelector("polygon").setAttribute("points", `${tip.x.toFixed(1)},${tip.y.toFixed(1)} ${(bx - ty * W).toFixed(1)},${(by + tx * W).toFixed(1)} ${(bx + ty * W).toFixed(1)},${(by - tx * W).toFixed(1)}`);
}

function avviaPallini() {
  calcolaCentroidi();
  map.addSource("pallini", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "pallini", type: "circle", source: "pallini",
    paint: { "circle-radius": 10, "circle-color": ["get", "colore"], "circle-stroke-color": "#222", "circle-stroke-width": 1.5 } });
  // corona dorata sopra il pallino delle capitali
  const cv = document.createElement("canvas");
  cv.width = 64; cv.height = 64;
  const cx = cv.getContext("2d");
  cx.fillStyle = "#e0a800"; cx.strokeStyle = "#4a3200"; cx.lineWidth = 3.5; cx.lineJoin = "round";
  cx.beginPath();
  [[6, 56], [6, 18], [20, 34], [32, 10], [44, 34], [58, 18], [58, 56]].forEach(([x, y], i) => (i ? cx.lineTo(x, y) : cx.moveTo(x, y)));
  cx.closePath(); cx.fill(); cx.stroke();
  [[6, 18], [32, 10], [58, 18]].forEach(([x, y]) => { cx.beginPath(); cx.arc(x, y, 5, 0, 7); cx.fill(); cx.stroke(); });
  map.addImage("corona", cx.getImageData(0, 0, 64, 64));
  map.addLayer({ id: "pallini-corona", type: "symbol", source: "pallini", filter: ["==", ["get", "cap"], true],
    layout: { "icon-image": "corona", "icon-size": 0.27, "icon-anchor": "bottom", "icon-offset": [0, -26], "icon-allow-overlap": true, "icon-ignore-placement": true } });
  map.addLayer({ id: "pallini-n", type: "symbol", source: "pallini",
    layout: { "text-field": ["get", "n"], "text-font": ["Noto Sans Bold"], "text-size": 10, "text-allow-overlap": true, "text-ignore-placement": true,
              "text-offset": [0, 0] },
    paint: { "text-color": ["get", "txt"],
             "text-halo-color": ["case", ["==", ["get", "txt"], "#fff"], "rgba(0,0,0,.85)", "rgba(255,255,255,.95)"], "text-halo-width": 1.4 } });

  // edifici: solo l'icona, centrata sul bordo basso del pallino del territorio (sopra di esso)
  const EDIFICI = ["Segheria", "Cava", "Miniera", "Mulino", "Villaggio", "Castello", "Osteria", "Mercato"];
  Promise.all(EDIFICI.map((nome) => new Promise((ok) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = 64; c.height = 64;
      const g = c.getContext("2d");
      g.shadowColor = "rgba(255,255,255,.95)"; g.shadowBlur = 7;   // alone chiaro per leggere l'icona sul rilievo
      g.drawImage(img, 6, 6, 52, 52); g.drawImage(img, 6, 6, 52, 52);
      map.addImage("ed-" + nome, g.getImageData(0, 0, 64, 64));
      ok();
    };
    img.onerror = ok;
    img.src = `/assets/${nome.toLowerCase()}.svg`;
  }))).then(() => {
    map.addLayer({ id: "pallini-edificio", type: "symbol", source: "pallini", filter: ["!=", ["get", "ed"], ""],
      layout: { "icon-image": ["concat", "ed-", ["get", "ed"]], "icon-size": 0.34, "icon-offset": [0, 26],
                "icon-allow-overlap": true, "icon-ignore-placement": true } }, "pallini-n");   // ordine: sfondo pallino, icona edificio, numero
  });

  // chip che si espande dal pallino con il dettaglio delle truppe
  const chip = document.createElement("div");
  chip.className = "chip-truppe";
  document.getElementById("map").appendChild(chip);
  let aperto = null;
  const posiziona = () => {
    if (!aperto) return;
    const p = map.project(centroidi[aperto.id]);
    chip.style.left = p.x + "px";
    chip.style.top = p.y + "px";
  };
  map.on("move", posiziona);
  map.on("mousemove", "pallini", (e) => {
    const f = e.features[0].properties;
    if (!aperto || aperto.id !== f.id) {
      aperto = { id: f.id };
      chip.innerHTML = `<div class="chip-nome">${f.nome}</div>${f.regione ? `<div class="chip-regione">${f.regione}</div>` : ""}${f.ed ? `<div class="chip-ed"><img src="/assets/${f.ed.toLowerCase()}.svg" alt="">${f.ed}</div>` : ""}
        <div class="chip-riga">
          <span class="chip-voce"><img src="/assets/fante.svg" alt="fanti">${f.f}</span>
          <span class="chip-voce"><img src="/assets/arciere.svg" alt="arcieri">${f.a}</span>
          <span class="chip-voce"><img src="/assets/catapulta.svg" alt="catapulte">${f.k}</span>
        </div>`;
      chip.style.borderColor = f.colore;
      chip.classList.add("aperto");
    }
    posiziona();
    map.getCanvas().style.cursor = "pointer";
  });
  map.on("mouseleave", "pallini", () => {
    aperto = null;
    chip.classList.remove("aperto");
    map.getCanvas().style.cursor = "";
  });
}

// confini di regione: si disegna solo dove due territori appartengono a regioni diverse (o sul bordo della plancia)
function confiniRegioni() {
  const chiave = (p) => `${Math.round(p[0] * 1e7)},${Math.round(p[1] * 1e7)}`;
  const NEUTRO = "__neutro__";
  const segmenti = {};
  PLANCIA.territori.features.forEach((f) => {
    const n = MAPPA.nodes.find((x) => x.id === f.properties.id);
    const reg = n ? MAPPA.gruppi[n.gruppo].regione : NEUTRO;
    const ring = f.geometry.coordinates[0];
    const m = ring.length - 1;
    const cen = [ring.slice(0, m).reduce((a, p) => a + p[0], 0) / m, ring.slice(0, m).reduce((a, p) => a + p[1], 0) / m];
    for (let i = 0; i < m; i++) {
      const a = ring[i], b = ring[i + 1];
      const ka = chiave(a), kb = chiave(b);
      const k = ka < kb ? ka + "|" + kb : kb + "|" + ka;
      const s = (segmenti[k] ??= { a, b, regioni: new Set(), conteggio: 0, cent: {} });
      s.regioni.add(reg);
      s.cent[reg] = cen;
      s.conteggio++;
    }
  });
  const features = [];
  const LAT0 = (45.77 * Math.PI) / 180;
  Object.values(segmenti).forEach((s) => {
    const colore = (reg) => CFG.coloriRegioni[reg] || "#222";
    if (s.regioni.has(NEUTRO)) {
      // lato tra una regione e un neutro: bordo solido solo del colore della regione
      const reg = [...s.regioni].find((r) => r !== NEUTRO);
      if (reg) features.push({ type: "Feature", properties: { colore: colore(reg), off: 0, tratt: 0 },
        geometry: { type: "LineString", coordinates: [s.a, s.b] } });
      return;
    }
    if (s.regioni.size === 1) {
      const reg = [...s.regioni][0];
      // bordo della regione (lato esterno) oppure linea tratteggiata tra territori della stessa regione
      const interno = s.conteggio >= 2;                  // lato interno alla regione: linea nera sottile
      features.push({ type: "Feature", properties: { colore: interno ? "#111111" : colore(reg), off: 0, tratt: interno ? 1 : 0 },
        geometry: { type: "LineString", coordinates: [s.a, s.b] } });
      return;
    }
    // due regioni diverse: una linea per regione, sfalsata dal proprio lato
    const dx = s.b[0] - s.a[0], dy = s.b[1] - s.a[1];
    s.regioni.forEach((reg) => {
      const c = s.cent[reg];
      const cross = dx * (c[1] - s.a[1]) - dy * (c[0] - s.a[0]);
      const verso = cross >= 0 ? 1 : -1;                  // lato della regione rispetto alla direzione a→b
      features.push({ type: "Feature", properties: { colore: colore(reg), off: -verso * 2, tratt: 0 },
        geometry: { type: "LineString", coordinates: [s.a, s.b] } });
    });
  });
  return { type: "FeatureCollection", features };
}

function avviaMappa() {
  // territori neutri: presenti nella plancia ma non nella mappa di gioco
  const neutri = { type: "FeatureCollection", features: PLANCIA.territori.features.filter((f) => !MAPPA.nodes.some((n) => n.id === f.properties.id)) };
  map.addSource("neutri", { type: "geojson", data: neutri });
  map.addLayer({ id: "neutri-fill", type: "fill", source: "neutri", paint: { "fill-color": "#ffffff", "fill-opacity": 0.22 } });
  map.addLayer({ id: "neutri-line", type: "line", source: "neutri", paint: { "line-color": "#111", "line-width": 1.5 } });
  map.addSource("territori", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "territori-fill", type: "fill", source: "territori", paint: { "fill-color": ["get", "colore"], "fill-opacity": ["case", ["==", ["get", "sel"], 1], 0.85, 0.6] } });

  map.setTerrain({ source: "dem", exaggeration: 1.6 });
  map.addSource("confini-regioni", { type: "geojson", data: confiniRegioni() });
  map.addLayer({ id: "confini-regioni", type: "line", source: "confini-regioni", filter: ["==", ["get", "tratt"], 0],
    paint: { "line-color": ["get", "colore"], "line-width": 3, "line-offset": ["get", "off"] } });
  map.addLayer({ id: "confini-interni", type: "line", source: "confini-regioni", filter: ["==", ["get", "tratt"], 1],
    paint: { "line-color": ["get", "colore"], "line-width": 0.4, "line-dasharray": [2, 2] } });
  avviaFreccia();
  avviaPallini();
  map.on("click", "territori-fill", (e) => onTerritorio(e.features[0].properties.id));
  map.on("mouseenter", "territori-fill", () => (map.getCanvas().style.cursor = "pointer"));
  map.on("mouseleave", "territori-fill", () => (map.getCanvas().style.cursor = ""));
}

// ---------- pannelli ----------
const IC = (nome, title = nome) => `<img src="/assets/${nome}.svg" alt="${title}" title="${title}" class="ic">`;
let ultimoAttivo = null;
function renderDestra() {
  const att = S.turno;
  const anima = ultimoAttivo !== null && ultimoAttivo !== att;   // cambio turno: la nuova scheda si apre con l'animazione
  ultimoAttivo = att;
  $("destra").innerHTML = `<div class="sezione" id="giocatori-box"><div class="titolo-pannello">Giocatori</div>${ONLINE.attivo ? `<div class="tu-sei">Sei <b>${S.giocatori[ONLINE.seat].nome}</b></div>` : ""}` + S.giocatori.map((g, p) => {
    const st = E.statistiche(S, p);
    const attivo = p === att && !S.vincitore;
    const edifici = Object.entries(st.edifici).map(([k, v]) => `<span class="gc-ed" title="${k}">${IC(k.toLowerCase())}<b>${v}</b></span>`).join("") || `<span class="muted">nessun edificio</span>`;
    const risorse = RISORSE_LIST.map((r) => `<span class="gc-stat">${IC(r)}<b>${st.risorse[r] || 0}</b></span>`).join("");
    return `<div class="giocatore gc ${attivo ? "attivo" : ""} ${attivo && anima ? "apri-anim" : ""} ${g.eliminato ? "eliminato" : ""}" style="--c:${g.eliminato ? "#a9aeb3" : g.colore}">
      <div class="gc-testata">
        <div class="gc-head">
          <span class="gc-nome">${g.nome}</span>
          <span class="gc-punti">${IC("punti", "punti")}<b>${st.punti}</b>/${CFG.punti}</span>
        </div>
        <div class="gc-fazione">${st.fazione}</div>
      </div>
      <div class="dettagli"><div class="dettagli-in">
        <div class="gc-sez">Territori e carte</div>
        <div class="gc-row">
          <span class="gc-stat">${IC("bandiera", "territori")}<b>${st.territori}</b></span>
          <span class="gc-stat">${IC("carte", "carte")}<b>${st.carte}</b></span>
        </div>
        <div class="gc-sez">Armate</div>
        <div class="gc-row">
          <span class="gc-stat">${IC("fante", "fanti")}<b>${st.fanti}</b></span>
          <span class="gc-stat">${IC("arciere", "arcieri")}<b>${st.arcieri}</b></span>
          <span class="gc-stat">${IC("catapulta", "catapulte")}<b>${st.catapulte}</b></span>
        </div>
        <div class="gc-sez">Risorse</div>
        <div class="gc-row">${risorse}</div>
        <div class="gc-sez">Edifici</div>
        <div class="gc-row">${edifici}</div>
        <div class="gc-sez">Punti</div>
        <div class="gc-punti-elenco">${E.dettaglioPunti(S, p).map((v) => `<div class="gc-punto-riga"><b>+${v.pt}</b>${IC("punti", "punti")}<span>per ${v.motivo}</span></div>`).join("") || `<span class="muted">nessun punto</span>`}</div>
      </div></div>
    </div>`;
  }).join("") + `</div>`;
  if (anima) requestAnimationFrame(() => requestAnimationFrame(() => $("destra").querySelectorAll(".apri-anim").forEach((e) => e.classList.remove("apri-anim"))));
  renderTabs();
  renderTabPannello();
  renderMercatoSez();
  renderBarattaSez();
  renderTrisSez();
}

const TAB_DEF = [
  { id: "compra", nome: "Acquisto", icona: "acquisto" },
  { id: "mercato-sez", nome: "Mercato", icona: "mercato" },
  { id: "baratta-sez", nome: "Baratto", icona: "baratto" },
  { id: "tris-sez", nome: "Scambia carte", icona: "carte" },
];
let tabAttivo = null;
// le schede di acquisto, mercato, baratto e scambio carte esistono solo nella fase di costruzione
const tabVisibili = () => (S.fase === "costruzione" && mioTurno() ? TAB_DEF : []);

let chiaveTurno = null;
function renderTabs() {
  const g = S.giocatori[S.turno];
  // a ogni nuovo turno si apre di default la scheda Acquisto
  const chiave = `${S.giro}-${S.turno}`;
  if (chiave !== chiaveTurno) { chiaveTurno = chiave; if (S.fase === "costruzione") tabAttivo = "compra"; }
  const haMercato = territoriDi(S, S.turno).some((n) => n.edifici.Mercato);
  if (tabAttivo && !tabVisibili().some((d) => d.id === tabAttivo)) tabAttivo = null;
  $("tabs").classList.toggle("aperto", !!tabAttivo);
  $("tabs").innerHTML = tabVisibili().map((d) => {
    const spento = d.id === "mercato-sez" && !haMercato;
    return `<button class="tab-btn ${tabAttivo === d.id ? "on" : ""} ${spento ? "off" : ""}" data-tab="${d.id}" title="${d.nome}">
      <img src="/assets/${d.icona}.svg" alt="${d.nome}"><span>${d.nome}</span></button>`;
  }).join("");
  $("tabs").querySelectorAll("button[data-tab]").forEach((b) => (b.onclick = () => {
    if (b.dataset.tab === "mercato-sez" && !haMercato) return;   // senza edificio Mercato la scheda non si apre
    tabAttivo = tabAttivo === b.dataset.tab ? null : b.dataset.tab;
    aggiorna();
  }));
}

function renderTabPannello() {
  const box = $("tab-pannello");
  if (tabAttivo === "mercato-sez" && !territoriDi(S, S.turno).some((n) => n.edifici.Mercato)) tabAttivo = null;
  box.hidden = !tabAttivo;
  box.classList.toggle("largo", tabAttivo === "baratta-sez");
  TAB_DEF.forEach((d) => { const el = $(d.id); if (el) el.hidden = d.id !== tabAttivo; });
}

let mercDa = null, mercA = null;
function renderMercatoSez() {
  const el = $("mercato-sez");
  if (!el) return;
  const p = S.turno, g = S.giocatori[p];
  const haMercato = territoriDi(S, p).some((n) => n.edifici.Mercato);
  const rap = 3;
  if (mercDa && (g.risorse[mercDa] || 0) < rap) mercDa = null;
  if (mercA && (S.mercato[mercA] || 0) < 1) mercA = null;
  if (mercDa && mercA === mercDa) mercA = null;
  const colonna = (chi, r, qty, attiva, sel) => `<button class="col-ris sceglibile ${sel ? "sel" : ""} ${attiva ? "" : "spenta"}" data-m="${chi}" data-r="${r}" ${attiva && haMercato ? "" : "disabled"}>
      ${IC(r)}</button>`;
  el.innerHTML = `<div class="titolo-pannello">Mercato centrale</div>
    <div class="gc-sez centro-testo">Nel mercato</div>
    <div class="riga-ris">${RISORSE_LIST.map((r) => `<div class="col-ris">${IC(r)}<span class="qty">${S.mercato[r] || 0}</span></div>`).join("")}</div>
    <div class="scambio-due">
      <div class="scambio-col">
        <div class="scambio-tit">Dai</div>
        <div class="griglia-ris">${RISORSE_LIST.map((r) => colonna("da", r, g.risorse[r] || 0, (g.risorse[r] || 0) >= rap, mercDa === r)).join("")}</div>
      </div>
      <div class="scambio-freccia">→</div>
      <div class="scambio-col">
        <div class="scambio-tit">Prendi</div>
        <div class="griglia-ris">${RISORSE_LIST.map((r) => colonna("a", r, S.mercato[r] || 0, (S.mercato[r] || 0) >= 1 && r !== mercDa, mercA === r)).join("")}</div>
      </div>
    </div>
    <div class="gc-row" style="margin-top:12px;justify-content:center"><button id="baBtn" class="primary" ${haMercato && mercDa && mercA ? "" : "disabled"}>Scambia 3:1</button></div>`;
  el.querySelectorAll("button[data-m]").forEach((b) => (b.onclick = () => {
    if (b.dataset.m === "da") mercDa = mercDa === b.dataset.r ? null : b.dataset.r;
    else mercA = mercA === b.dataset.r ? null : b.dataset.r;
    renderMercatoSez();
  }));
  const baBtn = $("baBtn");
  if (baBtn) baBtn.onclick = () => { if (esito(E.baratta(S, mercDa, mercA))) { mercDa = null; mercA = null; aggiorna(); } };
}

let scDai = {}, scRic = {}, scTurno = -1;
function azzeraScambio() { RISORSE_LIST.forEach((r) => { scDai[r] = 0; scRic[r] = 0; }); }
function limitaScambio(me, altro) {
  RISORSE_LIST.forEach((r) => {
    scDai[r] = Math.min(scDai[r] || 0, me.risorse[r] || 0);
    scRic[r] = Math.min(scRic[r] || 0, altro.risorse[r] || 0);   // se cambia lo scambiante, si porta al massimo disponibile
  });
}
function renderBarattaSez() {
  const el = $("baratta-sez");
  if (!el) return;
  const p = S.turno, me = S.giocatori[p];
  const altri = S.giocatori.map((x, i) => ({ x, i })).filter(({ x, i }) => i !== p && !x.eliminato);
  if (!altri.length) { el.innerHTML = `<div class="titolo-pannello">Baratto</div><div class="muted">Nessun altro giocatore attivo.</div>`; return; }
  if (scTurno !== p) { azzeraScambio(); scTurno = p; scambioCon = null; }
  if (scambioCon === null || !altri.some(({ i }) => i === scambioCon)) scambioCon = altri[0].i;
  const altro = S.giocatori[scambioCon];
  limitaScambio(me, altro);
  const colonna = (chi, r, max, qty) => `<div class="col-ris ${max === 0 ? "spenta" : ""}">
      ${IC(r)}
      <div class="qty-ctrl">
        <button class="pm" data-chi="${chi}" data-r="${r}" data-d="-1" ${max === 0 || qty <= 0 ? "disabled" : ""}>−</button>
        <span class="qty">${qty}</span>
        <button class="pm" data-chi="${chi}" data-r="${r}" data-d="1" ${max === 0 || qty >= max ? "disabled" : ""}>+</button>
      </div>
      <div class="qty-max">max: ${max}</div>
    </div>`;
  el.innerHTML = `<div class="titolo-pannello">Baratto tra giocatori</div>
    <div class="gc-sez centro-testo">Con</div>
    <div class="chips">${altri.map(({ x, i }) => `<button class="chip ${i === scambioCon ? "on" : ""}" data-q="${i}" style="--c:${x.colore}"><span class="chip-pallino"></span>${x.nome}</button>`).join("")}</div>
    <div class="gc-sez centro-testo">Tu dai</div>
    <div class="riga-ris">${RISORSE_LIST.map((r) => colonna("dai", r, me.risorse[r] || 0, scDai[r])).join("")}</div>
    <div class="gc-sez centro-testo">Tu ricevi da ${altro.nome}</div>
    <div class="riga-ris">${RISORSE_LIST.map((r) => colonna("ric", r, altro.risorse[r] || 0, scRic[r])).join("")}</div>
    <div class="gc-row" style="margin-top:14px;justify-content:center"><button id="scBtn" class="primary">Proponi scambio</button></div>`;
  el.querySelectorAll("button[data-q]").forEach((b) => (b.onclick = () => { scambioCon = Number(b.dataset.q); renderBarattaSez(); }));
  el.querySelectorAll("button.pm").forEach((b) => (b.onclick = () => {
    const obj = b.dataset.chi === "dai" ? scDai : scRic;
    obj[b.dataset.r] = Math.max(0, (obj[b.dataset.r] || 0) + Number(b.dataset.d));
    renderBarattaSez();
  }));
  el.querySelector("#scBtn").onclick = () => {
    const dareTot = Object.values(scDai).reduce((a, b) => a + b, 0), ricTot = Object.values(scRic).reduce((a, b) => a + b, 0);
    if (!dareTot && !ricTot) return avviso("Scegli cosa scambiare.");
    proponiScambio(scambioCon, { ...scDai }, { ...scRic });
  };
}

let trisSel = new Set(), trisTurno = -1;
function renderTrisSez() {
  const el = $("tris-sez");
  if (!el) return;
  const g = S.giocatori[S.turno];
  if (trisTurno !== S.turno) { trisSel = new Set(); trisTurno = S.turno; }
  trisSel = new Set([...trisSel].filter((i) => i < g.carte.length));
  const ico = (n) => IC(n);
  const leggenda = `<div class="legenda-tris">
      <div class="leg-riga"><span class="leg-in">${ico("fante")}${ico("fante")}${ico("fante")}</span><span class="leg-freccia">→</span><span class="leg-out">4 ${ico("fante")}</span></div>
      <div class="leg-riga"><span class="leg-in">${ico("arciere")}${ico("arciere")}${ico("arciere")}</span><span class="leg-freccia">→</span><span class="leg-out">5 ${ico("fante")} + 1 ${ico("arciere")}</span></div>
      <div class="leg-riga"><span class="leg-in">${ico("catapulta")}${ico("catapulta")}${ico("catapulta")}</span><span class="leg-freccia">→</span><span class="leg-out">7 ${ico("fante")} + 1 ${ico("catapulta")}</span></div>
      <div class="leg-riga"><span class="leg-in">${ico("fante")}${ico("arciere")}${ico("catapulta")}</span><span class="leg-freccia">→</span><span class="leg-out">10 ${ico("fante")}</span></div>
      <div class="leg-riga"><span class="leg-in">2 uguali + ${ico("jolly")}</span><span class="leg-freccia">→</span><span class="leg-out">12 ${ico("fante")}</span></div>
      <div class="leg-nota">+2 ${ico("fante")} se controlli il territorio di una carta scambiata</div>
    </div>`;
  if (!g.carte.length) { el.innerHTML = `<div class="titolo-pannello">Scambia carte</div><div class="muted centro-testo">Non hai carte territorio.</div>${leggenda}`; return; }
  const carte = g.carte.map((c, i) => {
    const nomeT = c.terr ? S.nodi[c.terr].nome : "Jolly";
    return `<div class="carta carta-mini terr ${trisSel.has(i) ? "selezionata" : ""}" data-i="${i}">
      <div class="carta-titolo">${Maiusc(c.tipo)}</div><img src="/assets/${c.tipo}.svg" alt="${c.tipo}" class="carta-icona"><div class="carta-sotto">${nomeT}</div></div>`;
  }).join("");
  el.innerHTML = `<div class="titolo-pannello">Scambia carte</div>
    <div class="tris-carte">${carte}</div>
    <div class="gc-row" style="margin-top:10px;justify-content:center"><button id="scambiaCarte" class="primary" ${trisSel.size === 3 ? "" : "disabled"}>Scambia</button></div>
    ${leggenda}`;
  el.querySelectorAll(".carta-mini").forEach((c) => (c.onclick = () => {
    const i = Number(c.dataset.i);
    if (trisSel.has(i)) trisSel.delete(i); else if (trisSel.size < 3) trisSel.add(i);
    renderTrisSez();
  }));
  el.querySelector("#scambiaCarte").onclick = () => {
    if (esito(E.scambiaTris(S, [...trisSel]))) { trisSel = new Set(); avviso("Schiera le truppe ottenute."); aggiorna(); }
  };
}

const rigaRisorse = (o) => Object.entries(o).filter(([, n]) => n > 0).map(([r, n]) => `${n}${IC(r)}`).join(" ") || "niente";
function proponiScambio(q, dare, ricevere) {
  const a = S.giocatori[S.turno], b = S.giocatori[q];
  if (ONLINE.attivo) {
    // online la proposta parte dal proponente e il destinatario risponde sul suo schermo
    if (!mioTurno()) return;
    inviaMessaggio("_proposta", [q, dare, ricevere]);
    apriModale(`<h2>Scambio proposto</h2><div>In attesa di ${b.nome}: offri ${rigaRisorse(dare)} in cambio di ${rigaRisorse(ricevere)}.</div>
      <div class="riga"><button id="ritira">Ritira la proposta</button></div>`);
    $("ritira").onclick = () => { inviaMessaggio("_rifiuta", []); chiudi(); };
    return;
  }
  apriModale(`<h2>Scambio proposto</h2>
    <div>${a.nome} offre ${rigaRisorse(dare)} in cambio di ${rigaRisorse(ricevere)}.</div>
    <div class="riga"><button class="primary" id="accetta">${b.nome}: accetta</button><button id="rifiuta">Rifiuta</button></div>`);
  $("accetta").onclick = () => { if (esito(E.scambioTra(S, q, dare, ricevere))) { azzeraScambio(); chiudi(); aggiorna(); } };
  $("rifiuta").onclick = () => { chiudi(); avviso("Scambio rifiutato."); };
}

// online: il destinatario vede la proposta sul suo schermo
function apriProposta(q, dare, ricevere) {
  const a = S.giocatori[S.turno];
  apriModale(`<h2>Scambio proposto</h2>
    <div>${a.nome} offre ${rigaRisorse(dare)} in cambio di ${rigaRisorse(ricevere)}.</div>
    <div class="riga"><button class="primary" id="accetta">Accetta</button><button id="rifiuta">Rifiuta</button></div>`);
  $("accetta").onclick = () => { if (esito(E.scambioTra(S, q, dare, ricevere))) { chiudi(); aggiorna(); avviso("Scambio concluso."); } };
  $("rifiuta").onclick = () => { inviaMessaggio("_rifiuta", []); chiudi(); };
}

const NOME_FASE = { costruzione: "Costruzione", attacco: "Attacco", spostamento: "Spostamento", fine: "Fine turno", scarto: "Scarto risorse", fine_partita: "Fine partita" };
// ruota delle fasi in basso al centro: se ne vede solo la parte alta (una lunetta) con la fase attuale; la freccia curva a destra la fa girare sulla fase successiva
const FASI = [["costruzione", "Costruzione"], ["attacco", "Attacco"], ["spostamento", "Spostamento"], ["fine", "Fine turno"]];
const RUOTA = { w: 540, h: 80, r: 430, g: 12, sp: 36, vis: 74 };   // r = raggio, g = distanza fra riquadro e bordi, sp = spessore del riquadro, vis = quanto se ne vede
RUOTA.cx = RUOTA.w / 2; RUOTA.cy = RUOTA.vis - RUOTA.r;              // la ruota è in alto, specchiata: il centro sta sopra lo schermo e se ne vede la parte bassa
let ruotaEl = null, ruotaPassi = 0, ruotaIdx = null, ruotaAvanti = null;
function avviaRuota() {
  const { w, h, cx, cy, r, g, sp } = RUOTA;
  ruotaEl = document.createElement("div");
  ruotaEl.id = "ruota";
  ruotaEl.style.setProperty("--ox", cx + "px"); ruotaEl.style.setProperty("--oy", cy + "px");
  // angolo 0 = punto più basso della ruota; gli angoli positivi vanno verso destra
  const punto = (ang, raggio) => [cx + raggio * Math.sin(ang * Math.PI / 180), cy + raggio * Math.cos(ang * Math.PI / 180)];
  const P = (ang, rad) => punto(ang, rad).map((v) => v.toFixed(1)).join(" ");
  const ro = r - g, ri = r - g - sp, rc = (ro + ri) / 2;      // riquadro: a distanza g dal bordo esterno
  const rh = ri - g;                                          // foro concentrico: alla stessa distanza g dal riquadro
  const am = (80 / rc) * 180 / Math.PI;                       // mezza ampiezza del riquadro: giusta per "Spostamento"
  const rm = rc + 7;                                          // linea di base del testo (il testo cresce verso il centro): resta centrato nel riquadro
  const finestra = `M${P(-am, ro)} A${ro} ${ro} 0 0 0 ${P(am, ro)} L${P(am, ri)} A${ri} ${ri} 0 0 1 ${P(-am, ri)} Z`;
  const cerchio = (rad) => `M${cx - rad} ${cy} a${rad} ${rad} 0 1 0 ${2 * rad} 0 a${rad} ${rad} 0 1 0 ${-2 * rad} 0 Z`;
  const archi = FASI.map(([k], i) => `<path id="ruota-arco-${i}" d="M${P(90 * i - 45, rm)} A${rm} ${rm} 0 0 0 ${P(90 * i + 45, rm)}"/>`).join("");
  const etichette = FASI.map(([k, nome], i) => `<text class="ruota-fase" data-k="${k}" text-anchor="middle"><textPath href="#ruota-arco-${i}" startOffset="50%">${nome}</textPath></text>`).join("");
  // freccia curva a destra, sull'anello, accanto al riquadro
  // solo la freccia: asta corta e punta grande (la punta è lunga 15 px e occupa gli ultimi gradi dell'arco)
  const LP = 15, ra = rc, a2 = am + 7, a1 = am + 2.6, ab = a2 - (LP / ra) * 180 / Math.PI;
  const [a1x, a1y] = punto(a1, ra), [abx, aby] = punto(ab, ra), [a2x, a2y] = punto(a2, ra);
  ruotaEl.innerHTML = `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
    <defs><clipPath id="ruota-finestra"><path d="${finestra}"/></clipPath><g>${archi}</g></defs>
    <path class="ruota-fondo" fill-rule="evenodd" d="${cerchio(r)} ${cerchio(rh)}"/>
    <circle class="ruota-foro" cx="${cx}" cy="${cy}" r="${rh}"/>
    <path class="ruota-piastra" d="${finestra}"/>
    <g clip-path="url(#ruota-finestra)"><g class="ruota-disco">${etichette}</g></g>
    <circle class="ruota-bordo" cx="${cx}" cy="${cy}" r="${r}"/>
    <g class="ruota-avanti"><title class="ruota-tip"></title><path class="ruota-hit" d="M${a1x} ${a1y} A${ra} ${ra} 0 0 0 ${a2x} ${a2y}"/>
      <path class="ruota-freccia" d="M${a1x} ${a1y} A${ra} ${ra} 0 0 0 ${abx} ${aby}"/>
      <path class="ruota-punta" d="M0 0 L-${LP} -${LP * 0.62} L-${LP} ${LP * 0.62} Z" transform="translate(${a2x} ${a2y}) rotate(${-a2})"/></g>
  </svg>`;
  document.body.appendChild(ruotaEl);
  ruotaAvanti = ruotaEl.querySelector(".ruota-avanti");
  ruotaAvanti.onclick = () => { if (!ruotaAvanti.classList.contains("off") && ruotaAvanti.dataset.az) onBarra(ruotaAvanti.dataset.az); };
}
function renderFase() {
  if (!ruotaEl) avviaRuota();
  const idx = S.fase === "scarto" || S.fase === "fine_partita" ? 3 : Math.max(0, FASI.findIndex((f) => f[0] === S.fase));
  if (ruotaIdx === null) { ruotaIdx = idx; ruotaEl.classList.add("senza-anim"); }
  ruotaPassi += (idx - ruotaIdx + FASI.length) % FASI.length;   // la ruota gira sempre nello stesso verso, anche da "Fine turno" a "Costruzione"
  ruotaIdx = idx;
  ruotaEl.style.setProperty("--rot", `${90 * ruotaPassi}deg`);   // verso orario: l'etichetta successiva arriva dal lato destro
  ruotaEl.style.setProperty("--c", S.giocatori[S.turno].colore);
  ruotaEl.querySelectorAll(".ruota-fase").forEach((el) => el.classList.toggle("attiva", el.dataset.k === FASI[idx][0]));
  if (ruotaEl.classList.contains("senza-anim")) requestAnimationFrame(() => requestAnimationFrame(() => ruotaEl.classList.remove("senza-anim")));
}

// mano a ventaglio in basso a destra: si apre al passaggio del mouse; a ogni nuovo turno rientra da destra
let chiaveMano = null;
function renderMano() {
  const g = S.giocatori[ONLINE.attivo ? ONLINE.seat : S.turno];
  const tipi = RISORSE_LIST.filter((r) => g.risorse[r] > 0);
  const n = tipi.length + g.carte.length;
  const pos = (i) => `style="--i:${i};--n:${n}"`;
  const carte = tipi.map((r, i) => `<div class="carta ${r}" ${pos(i)}>
      <div class="carta-titolo">${Maiusc(r)}</div>
      <img src="/assets/${r}.svg" alt="${r}" class="carta-icona">
      <div class="carta-num">${g.risorse[r]}</div>
    </div>`).join("");
  const terr = g.carte.map((c, k) => {
    const nomeT = c.terr ? S.nodi[c.terr].nome : "Jolly";
    const icona = `<img src="/assets/${c.tipo}.svg" alt="${c.tipo}" class="carta-icona">`;
    return `<div class="carta terr" ${pos(tipi.length + k)}><div class="carta-titolo">${Maiusc(c.tipo)}</div>${icona}<div class="carta-sotto">${nomeT}</div></div>`;
  }).join("");
  $("mano").innerHTML = `<div class="mano-carte" style="--n:${n}">${carte}${terr}${!n ? '<span class="muted">nessuna carta</span>' : ""}</div>`;
  const chiave = `${S.giro}-${S.turno}`;
  if (chiave !== chiaveMano) {
    chiaveMano = chiave;
    $("mano").classList.remove("entra"); void $("mano").offsetWidth; $("mano").classList.add("entra");
  }
}

// la freccia curva della ruota passa alla fase successiva
function renderProssima() {
  const el = $("prossima");
  el.hidden = true; el.innerHTML = "";
  if (!ruotaAvanti) return;
  const pr = PROSSIMA[S.fase];
  const g = S.giocatori[S.turno];
  const bloccata = S.fase === "costruzione" && g.pool.length > 0;
  const nascosta = !pr || S.vincitore !== null || !mioTurno();
  ruotaAvanti.style.display = nascosta ? "none" : "";
  ruotaAvanti.dataset.az = pr ? pr.azione : "";
  ruotaAvanti.classList.toggle("off", bloccata);
  ruotaAvanti.querySelector(".ruota-tip").textContent = pr ? pr.nome : "";   // il nome della fase successiva compare solo come suggerimento al passaggio del mouse
}

function renderCompra() {
  const el = $("compra");
  const g = S.giocatori[S.turno];
  if (S.fase !== "costruzione") {
    el.innerHTML = `<div class="titolo-pannello">Compra</div><div class="muted">Disponibile in fase di costruzione.</div>`;
    return;
  }
  const costoOk = (c) => Object.entries(c).every(([r, n]) => g.risorse[r] >= n);
  const voceEdificio = (nome, d) => {
    const ok = costoOk(d.costo);
    const sel = azione?.tipo === "edificio" && azione.e === nome;
    return `<button class="voce ${sel ? "sel" : ""}" ${ok ? "" : "disabled"} data-e="${nome}">
      <img src="/assets/${nome.toLowerCase()}.svg" class="ic" alt="${nome}"><span>${nome}</span>
      <span class="voce-costo">${costoHtml(d.costo)}</span></button>`;
  };
  const voceTruppa = (k, nome) => {
    const sel = azione?.tipo === "compra" && azione.k === k;
    return `<button class="voce ${sel ? "sel" : ""}" ${costoOk(CFG[k]) ? "" : "disabled"} data-t="${k}">
      <img src="/assets/${k}.svg" class="ic" alt="${nome}"><span>${nome}</span>
      <span class="voce-costo">${costoHtml(CFG[k])}</span></button>`;
  };
  el.innerHTML = `<div class="titolo-pannello">Compra</div>
    <div class="gc-sez">Edifici</div>${Object.entries(CFG.edifici).map(([n, d]) => voceEdificio(n, d)).join("")}
    <div class="gc-sez">Truppe</div>${voceTruppa("fante", "Fante")}${voceTruppa("arciere", "Arciere")}${voceTruppa("catapulta", "Catapulta")}`;
  el.querySelectorAll("button[data-e]").forEach((b) => (b.onclick = () => { azione = { tipo: "edificio", e: b.dataset.e }; avviso(`Clicca un tuo territorio per costruire ${b.dataset.e}.`); renderCompra(); }));
  el.querySelectorAll("button[data-t]").forEach((b) => (b.onclick = () => { azione = { tipo: "compra", k: b.dataset.t }; avviso(`Clicca un tuo territorio per comprare ${b.dataset.t}.`); renderCompra(); }));
}

function renderSinistra() {
  const edifici = Object.entries(CFG.edifici).map(([nome, d]) =>
    `<tr><td>${nome}</td><td>${costoHtml(d.costo)}</td><td>${d.produce ? ICONA(d.produce) + " +1/turno" : ""}${d.punti ? ` · ${d.punti} pt` : ""}</td></tr>`).join("");
  const truppe = ["fante", "arciere", "catapulta"].map((k) =>
    `<tr><td>${k}</td><td>${costoHtml(CFG[k])}</td></tr>`).join("");
  $("sinistra").innerHTML = `<div class="titolo-pannello">Costi costruzione</div><h3>Edifici</h3><table class="costi">${edifici}</table>
    <h3>Truppe</h3><table class="costi">${truppe}</table>`;
}

const PROSSIMA = {
  costruzione: { nome: "Attacco", azione: "avantiAtt" },
  attacco: { nome: "Spostamento", azione: "avantiSpo" },
  spostamento: { nome: "Fine turno", azione: "fineSpo" },
  fine: { nome: "Passa il turno", azione: "fineTurno" },
};

function renderBarra() {
  const g = S.giocatori[S.turno];
  const b = [];
  if (S.fase === "costruzione") {
    if (g.pool.length) b.push(`<button class="primary" data-a="schiera">Schiera truppe (${g.pool.length})</button>`);
  } else if (S.fase === "attacco") {

  } else if (S.fase === "spostamento") {
  } else if (S.fase === "scarto") {
    b.push(`<button class="danger" data-a="scarto">Scarta risorse</button>`);
  } else if (S.fase === "fine_partita") {
    b.push(`<span>Partita finita</span>`);
  }

  $("barra").innerHTML = b.join("");
  $("barra").querySelectorAll("button[data-a]").forEach((el) => (el.onclick = () => onBarra(el.dataset.a)));
  if (S.fase === "scarto" && mioTurno()) apriScarto();
}

function apriModale(html) { $("scatola").innerHTML = html; $("modale").classList.remove("trasparente", "fine"); $("modale").hidden = false; }
function chiudi() { $("modale").hidden = true; }
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !(att && (att.fase === "perdite" || att.fase === "occupa"))) chiudi(); });

const ICONA = (r) => `<img src="/assets/${r}.svg" alt="${r}" title="${r}" class="ico">`;
function risorseHtml(r) {
  return RISORSE_LIST.map((x) => `${ICONA(x)} <b>${r[x] || 0}</b>`).join(" &nbsp; ");
}
function costoHtml(c) {
  return Object.entries(c).map(([r, n]) => `${n}${ICONA(r)}`).join(" ");
}
const RISORSE_LIST = ["legno", "pietra", "ferro", "grano"];

function apriCompra() {
  const g = S.giocatori[S.turno];
  const voce = (k, nome) => {
    const c = CFG[k];
    const costo = Object.entries(c).map(([r, n]) => `${n} ${r}`).join(" + ");
    const ok = Object.entries(c).every(([r, n]) => g.risorse[r] >= n);
    return `<div class="riga"><button ${ok ? "" : "disabled"} data-k="${k}">${nome}</button><span class="muted">${costo}</span></div>`;
  };
  apriModale(`<h2>Compra truppe</h2>${voce("fante", "Fante")}${voce("arciere", "Arciere")}${voce("catapulta", "Catapulta")}
    <div class="muted">Scegli il tipo, poi clicca un tuo territorio.</div>`);
  $("scatola").querySelectorAll("button[data-k]").forEach((b) => (b.onclick = () => { azione = { tipo: "compra", k: b.dataset.k }; chiudi(); avviso(`Clicca un tuo territorio per comprare ${b.dataset.k}.`); }));
}

function apriCostruisci() {
  const g = S.giocatori[S.turno];
  const righe = Object.entries(CFG.edifici).map(([nome, d]) => {
    const costo = Object.entries(d.costo).map(([r, n]) => `${n} ${r}`).join(" + ");
    const ok = Object.entries(d.costo).every(([r, n]) => g.risorse[r] >= n);
    return `<div class="riga"><button ${ok ? "" : "disabled"} data-e="${nome}">${nome}</button><span class="muted">${costo}${d.produce ? ` · +1 ${d.produce}/turno` : ""}${d.punti ? ` · ${d.punti} pt` : ""}</span></div>`;
  }).join("");
  apriModale(`<h2>Costruisci</h2>${righe}<div class="muted">Scegli l'edificio, poi clicca un tuo territorio senza quell'edificio.</div>`);
  $("scatola").querySelectorAll("button[data-e]").forEach((b) => (b.onclick = () => { azione = { tipo: "edificio", e: b.dataset.e }; chiudi(); avviso(`Clicca un tuo territorio per costruire ${b.dataset.e}.`); }));
}

function apriTris() {
  const g = S.giocatori[S.turno];
  if (!g.carte.length) return apriModale(`<h2>Tris</h2><div class="muted">Non hai carte territorio.</div>`);
  const righe = g.carte.map((c, i) => `<label class="riga"><input type="checkbox" value="${i}"> ${c.tipo === "jolly" ? "jolly" : `${c.tipo} · ${S.nodi[c.terr].nome}`}</label>`).join("");
  apriModale(`<h2>Scambia un tris</h2>${righe}
    <div class="muted">Tris: 3 fanti 4 · 3 arceri 5+1 · 3 catapulte 7+1 · 3 diverse 10 · coppia+jolly 12</div>
    <div class="riga"><button class="primary" id="scambia">Scambia</button></div>`);
  $("scambia").onclick = () => {
    const idx = [...$("scatola").querySelectorAll("input:checked")].map((x) => Number(x.value));
    if (esito(E.scambiaTris(S, idx))) { chiudi(); avviso("Schiera le truppe ottenute."); aggiorna(); }
  };
}

function apriBaratta() {
  const opz = (id) => `<select id="${id}">${RISORSE_LIST.map((r) => `<option>${r}</option>`).join("")}</select>`;
  apriModale(`<h2>Baratta 3:1</h2><div class="riga">Da ${opz("da")} a ${opz("a")}</div>
    <div class="riga"><button class="primary" id="ba">Baratta</button></div>`);
  $("ba").onclick = () => { if (esito(E.baratta(S, $("da").value, $("a").value))) { chiudi(); aggiorna(); } };
}

function apriSchiera() {
  const g = S.giocatori[S.turno];
  const it = g.pool[0];
  const nomi = { f: "fante", a: "arciere", k: "catapulta" };
  avviso(`Schiera: ${nomi[it.tipo]}${it.vincolo ? ` su ${S.nodi[it.vincolo].nome}` : ""}. Clicca un tuo territorio.`);
  azione = { tipo: "schiera" };
}

function apriScarto() {
  const g = S.giocatori[S.turno];
  apriModale(`<h2>Troppe risorse</h2><div class="muted">Hai più di ${CFG.maxRisorseMano} risorse: scarta.</div>
    <div class="riga">${RISORSE_LIST.filter((r) => g.risorse[r] > 0).map((r) => `<button data-s="${r}">${r} (${g.risorse[r]})</button>`).join("")}</div>`);
  $("scatola").querySelectorAll("button[data-s]").forEach((b) => (b.onclick = () => { E.scarta(S, b.dataset.s); aggiorna(); if (S.fase === "scarto") apriScarto(); else chiudi(); }));
}

function apriSposta(src, dst) {
  const pool = S.nodi[src].u;
  const max = pool.f + pool.a + pool.k - 1;
  apriModale(`<h2>Sposta truppe</h2><div>${S.nodi[src].nome} → ${S.nodi[dst].nome}</div>
    <div class="riga">Quante (max ${max}) <input id="n" type="number" min="1" max="${max}" value="${max}" style="width:70px"></div>
    <div class="riga"><button class="primary" id="ok">Sposta</button></div>`);
  $("ok").onclick = () => { if (esito(E.sposta(S, src, dst, Number($("n").value)))) { chiudi(); sel = null; aggiorna(); } };
}

// fine partita: classifica con lo stesso stile delle schede dei giocatori
function apriFineVittoria() {
  const dati = S.giocatori.map((g, p) => ({ g, p, st: E.statistiche(S, p), det: E.dettaglioPunti(S, p) }));
  dati.sort((a, b) => (b.p === S.vincitore) - (a.p === S.vincitore) || a.g.eliminato - b.g.eliminato || b.st.punti - a.st.punti || b.st.territori - a.st.territori);
  const righe = dati.map((d, i) => `<div class="fv-riga ${d.p === S.vincitore ? "primo" : ""} ${d.g.eliminato ? "eliminato" : ""}" style="--c:${d.g.eliminato ? "#a9aeb3" : d.g.colore}">
      <div class="fv-testata">
        <span class="fv-pos">${i + 1}</span>
        <span class="fv-nome"><b>${d.g.nome}${d.p === S.vincitore ? " · vincitore" : ""}</b><i>${d.st.fazione}</i></span>
        <span class="fv-stat">${IC("bandiera", "territori")}<b>${d.st.territori}</b> ${IC("armata", "truppe")}<b>${d.st.armate}</b></span>
        <span class="fv-punti">${IC("punti", "punti")}<b>${d.st.punti}</b></span>
      </div>
      <div class="fv-dettaglio">${d.det.map((v) => `<span>+${v.pt} ${v.motivo}</span>`).join("") || "<span>nessun punto</span>"}</div>
    </div>`).join("");
  apriModale(`<h2 class="fv-tit">Partita finita</h2>
    <div class="fv-sotto">${S.giocatori[S.vincitore].nome} vince la partita</div>
    <div class="fv-lista">${righe}</div>
    <div class="riga" style="justify-content:center"><button class="primary" onclick="location.reload()">Nuova partita</button></div>`);
  $("modale").classList.add("fine");
}

// ---------- azioni dalla barra ----------
function onBarra(a) {
  modo = "normale";
  if (a === "compra") return apriCompra();
  if (a === "costruisci") return apriCostruisci();
  if (a === "tris") return apriTris();
  if (a === "baratta") return apriBaratta();
  if (a === "schiera") return apriSchiera();
  if (a === "avantiAtt") { if (esito(E.fineCostruzione(S))) { azione = null; } return aggiorna(); }
  if (a === "avantiSpo") { if (esito(E.termina_attacco(S))) { modo = "normale"; } return aggiorna(); }
  if (a === "sposta") { modo = "sposta"; sel = null; avviso("Clicca il territorio di partenza, poi quello di arrivo."); return aggiorna(); }
  if (a === "fineSpo") { E.saltaSpostamento(S); modo = "normale"; return aggiorna(); }
  if (a === "fineTurno") { const r = E.fineTurno(S); esito(r); sel = null; azione = null; modo = "normale"; return aggiorna(); }
  if (a === "scarto") return apriScarto();
}

// ---------- pannello d'attacco (in alto a destra) ----------
let att = null, attSeq = 0;
const NOME_T = { f: "fante", a: "arciere", k: "catapulta" };
const PLUR_T = { f: "Fanti", a: "Arcieri", k: "Catapulte" };
const attEl = document.createElement("div");
attEl.id = "att"; attEl.hidden = true;
document.body.appendChild(attEl);

function chiudiAtt() {
  if (att) { clearInterval(att.timer); clearTimeout(att.tm); }
  att = null;
  renderAttacco();
}
function apriAttacco(src, dst) {
  if (att) { clearInterval(att.timer); clearTimeout(att.tm); }
  att = { id: ++attSeq, src, dst, sc: E.sceltaMassima(S.nodi[src].u), fase: "scelta", esito: null, pre: null, conquistato: false };
  renderAttacco();
}
const impegnate = (sc) => { const c = E.truppeImpegnate(sc); return c.f + c.a + c.k; };
function sistemaSc(a) {
  const u = S.nodi[a.src].u, tot = u.f + u.a + u.k, dm = E.dadiDisponibili(u);
  E.TIPI.forEach((t) => { a.sc[t] = Math.min(a.sc[t], dm[t]); });
  for (const t of ["k", "a", "f"]) while (impegnate(a.sc) > tot - 1 && a.sc[t] > 0) a.sc[t]--;
  if (a.sc.f + a.sc.a + a.sc.k === 0 && E.puoAttaccare(S, a.src)) a.sc = E.sceltaMassima(u);
}
const dadoHtml = (t, v, cl = "", i = 0) => `<div class="dado ${cl}" style="--i:${i}"><img class="dado-ico" src="/assets/${NOME_T[t]}.svg" alt="${NOME_T[t]}">${v === null ? "" : `<span class="dado-v">${v}</span>`}</div>`;
const perditeHtml = (pe) => E.TIPI.filter((t) => pe[t] > 0).map((t) => `${pe[t]}${IC(NOME_T[t])}`).join(" ") || "nessuna";

function renderAttacco() {
  if (!att || !S || S.fase !== "attacco") { attEl.hidden = true; attEl.innerHTML = ""; return; }
  const a = att, s = S.nodi[a.src], d = S.nodi[a.dst];
  const prima = a.fase === "esito" || a.fase === "perdite";      // finché le perdite non sono applicate si vedono le truppe di prima
  const uA = prima ? a.pre.a : s.u, uD = prima ? a.pre.d : d.u;
  const propD = prima ? a.pre.ownD : d.own;
  const nomeD = propD === null ? "Banditi" : S.giocatori[propD].nome, colD = propD === null ? "#bdbdbd" : S.giocatori[propD].colore;
  const me = S.giocatori[S.turno];
  const totA = a.sc.f + a.sc.a + a.sc.k, maxTot = uA.f + uA.a + uA.k - 1, dmA = E.dadiDisponibili(uA);
  const libero = (a.fase === "scelta" || a.fase === "dopo") && !a.conquistato && !a.spettatore;
  // una fila per tipo: [−] dadi [+], tutto centrato in orizzontale
  const rigaA = (t) => {
    const disp = dmA[t], unita = CFG.truppePerDado[t];
    const slot = Array.from({ length: disp }, (_, i) => dadoHtml(t, null, `slot ${i < a.sc[t] ? "on" : "off"}`)).join("");
    return `<div class="att-riga">
      <button class="pm" data-t="${t}" data-d="-1" ${libero && a.sc[t] > 0 ? "" : "disabled"}>−</button>
      <div class="att-dadi">${slot}</div>
      <button class="pm" data-t="${t}" data-d="1" ${libero && a.sc[t] < disp && impegnate(a.sc) + unita <= maxTot ? "" : "disabled"}>+</button></div>`;
  };
  const compo = (u) => E.TIPI.map((t) => `<span class="campo-t">${IC(NOME_T[t])}<b>${u[t]}</b></span>`).join("");
  const campo = `<div class="att-sez att-sez-campo">Campo</div>
    <div class="campo">
      <div class="campo-lato" style="--c:${me.colore}"><div class="campo-nome">${s.nome}</div><div class="campo-comp">${compo(uA)}</div></div>
      <div class="campo-vs">vs</div>
      <div class="campo-lato" style="--c:${colD}"><div class="campo-nome">${d.nome}</div><div class="campo-comp">${compo(uD)}</div></div>
    </div>`;
  // risultato: dadi ordinati dal più forte al più debole, in colonne attaccante / difensore
  let ris = "";
  if (a.fase === "dopo") {
    // a perdite confermate il risultato del round sparisce; resta solo l'avviso di conquista
    if (a.risultato?.conquista) ris = `<div class="att-conq">Territorio conquistato! Entrano ${perditeHtml(a.risultato.entrate)}</div>`;
  } else if (a.esito) {
    const r = a.esito, n = Math.max(r.ra.length, r.rd.length);
    const cl = (i, lato) => (i >= r.coppie.length ? "fuori" : (r.coppie[i] === (lato === "a") ? "vince" : "perde"));
    ris = `<div class="coppie"><div class="col-lab"><span>Att</span><span>Dif</span></div>${Array.from({ length: n }, (_, i) => `<div class="col-dadi">${r.ra[i] ? dadoHtml(r.ra[i].t, r.ra[i].v, "ris entra " + cl(i, "a"), i) : `<div class="dado vuoto"></div>`}${r.rd[i] ? dadoHtml(r.rd[i].t, r.rd[i].v, "ris entra " + cl(i, "d"), i) : `<div class="dado vuoto"></div>`}</div>`).join("")}</div>`;
  }
  const puoAncora = libero && E.puoAttaccare(S, a.src);
  attEl.hidden = false;
  attEl.innerHTML = `<div class="att-tit">${s.nome} → ${d.nome}</div>
    ${a.conquistato ? "" : a.spettatore ? campo : `${campo}
    <div class="att-sez att-sez-dadi">Dadi</div>${E.TIPI.map(rigaA).join("")}
    <div class="att-azione"><button id="attAnn" ${libero ? "" : "disabled"}>Annulla</button><button id="attBtn" class="primary" ${puoAncora && totA > 0 ? "" : "disabled"}>Attacca</button></div>`}
    ${ris}
    ${a.conquistato && a.fase === "dopo" ? `<div class="att-azione"><button id="attAnn">Chiudi</button></div>` : ""}`;
  attEl.querySelectorAll("button.pm").forEach((b) => (b.onclick = () => {
    a.sc[b.dataset.t] = Math.max(0, a.sc[b.dataset.t] + Number(b.dataset.d));
    renderAttacco();
  }));
  const btn = attEl.querySelector("#attBtn");
  if (btn) btn.onclick = lanciaAttacco;
  const ann = attEl.querySelector("#attAnn");
  if (ann) ann.onclick = () => { sel = null; chiudiAtt(); aggiorna(); };
}

// i dadi compaiono subito con l'animazione di rivelazione; poi chi subisce le perdite sceglie quali truppe perdere
function lanciaAttacco() {
  const a = att;
  if (!a || a.fase === "esito" || a.fase === "perdite" || a.conquistato) return;
  const s = S.nodi[a.src], d = S.nodi[a.dst];
  a.pre = { a: { ...s.u }, d: { ...d.u }, ownD: d.own };
  const r = E.lancia(S, a.src, a.dst, a.sc);
  if (!esito(r)) return;
  a.esito = r; a.risultato = null; a.fase = "esito";
  renderAttacco();
  const id = a.id, n = Math.max(r.ra.length, r.rd.length);
  a.tm = setTimeout(() => {
    if (att?.id !== id) return;
    a.fase = "perdite";
    a.pA = E.perditeAuto(r.c, r.nA);
    a.pD = E.perditeAuto(a.pre.d, r.nD);
    apriMenuPerdite();
  }, n * 140 + 600);
}

// un lato del menu delle perdite: quante truppe perde e di che tipo (con i pulsanti solo se modificabile)
function latoPerdite(chi, nome, col, n, disp, obj, modificabile, nota = "") {
  const tot = obj.f + obj.a + obj.k;
  const righe = `<div class="riga-ris">${E.TIPI.map((t) => `<div class="col-ris ${disp[t] === 0 ? "spenta" : ""}">${IC(NOME_T[t])}
    ${!modificabile ? `<span class="qty">${obj[t]}</span>` : `<div class="qty-ctrl">
      <button class="pm" data-l="${chi}" data-t="${t}" data-d="-1" ${obj[t] > 0 ? "" : "disabled"}>−</button>
      <span class="qty">${obj[t]}</span>
      <button class="pm" data-l="${chi}" data-t="${t}" data-d="1" ${obj[t] < disp[t] && tot < n ? "" : "disabled"}>+</button></div>`}
    <div class="qty-max">max: ${disp[t]}</div></div>`).join("")}</div>`;
  return `<div class="perd-lato" style="--c:${col}"><div class="att-sez">${chi === "A" ? "Attaccante" : "Difensore"} · ${nome}</div>
    <div class="perd-n">perde ${n} ${n === 1 ? "truppa" : "truppe"}${nota}</div>${righe}</div>`;
}

let mpPerdD = null, mpSceltaD = null;   // online: perdite scelte dal difensore (le riceve l'attaccante) / scelta in corso del difensore

function apriMenuPerdite() {
  const a = att, r = a.esito;
  const me = S.giocatori[S.turno];
  const propD = a.pre.ownD, bandito = propD === null;
  const nomeD = bandito ? "Banditi" : S.giocatori[propD].nome, colD = bandito ? "#bdbdbd" : S.giocatori[propD].colore;
  // online il difensore sceglie le sue perdite sul suo schermo: qui si vedono quando arrivano
  const daRemoto = ONLINE.attivo && !bandito && r.nD > 0;
  if (daRemoto) a.pD = mpPerdD ? { ...mpPerdD } : { f: 0, a: 0, k: 0 };
  const nota = bandito ? " (scelte in automatico)" : daRemoto ? (mpPerdD ? "" : " · in attesa della sua scelta…") : "";
  apriModale(`<h2 class="perd-tit">Perdite</h2>
    <div class="perd-lati">${latoPerdite("A", me.nome, me.colore, r.nA, r.c, a.pA, true)}${latoPerdite("D", nomeD, colD, r.nD, a.pre.d, a.pD, !bandito && !daRemoto, nota)}</div>
    <div class="riga" style="justify-content:center"><button class="primary" id="perdOk">Conferma</button></div>`);
  $("modale").classList.add("trasparente");
  $("scatola").querySelectorAll("button.pm").forEach((b) => (b.onclick = () => {
    const o = b.dataset.l === "A" ? a.pA : a.pD;
    o[b.dataset.t] += Number(b.dataset.d);
    apriMenuPerdite();
  }));
  const tot = (o) => o.f + o.a + o.k;
  $("perdOk").disabled = !(tot(a.pA) === r.nA && tot(a.pD) === r.nD);
  $("perdOk").onclick = () => {
    const res = E.applicaPerdite(S, a.pA, a.pD);
    if (!esito(res)) return;
    mpPerdD = null;
    chiudi();
    if (res.daOccupare) {
      a.fase = "occupa";
      a.mv = { ...res.consigliate };
      a.min = { ...res.consigliate };   // almeno le truppe con cui si è tirato (sopravvissute)
      apriMenuOccupa();
      aggiorna();
      return;
    }
    a.risultato = res; a.fase = "dopo";
    sistemaSc(a);
    aggiorna();
  };
}

// online: menu del difensore, sul suo schermo, dopo il lancio dei dadi dell'attaccante
function apriMenuPerditeDifensore() {
  const R = S.round;
  if (!R || !ONLINE.attivo) return;
  const d = S.nodi[R.dst];
  if (d.own !== ONLINE.seat || S.turno === ONLINE.seat) return;
  const att = S.giocatori[S.turno], io = S.giocatori[ONLINE.seat];
  if (R.nD === 0) return;   // il server lo considera già deciso
  if (!mpSceltaD) mpSceltaD = E.perditeAuto(d.u, R.nD);
  apriModale(`<h2 class="perd-tit">${att.nome} ti attacca</h2>
    <div class="perd-lati perd-solo">${latoPerdite("D", io.nome, io.colore, R.nD, d.u, mpSceltaD, true)}</div>
    <div class="riga" style="justify-content:center"><button class="primary" id="perdOk">Conferma</button></div>`);
  $("modale").classList.add("trasparente");
  $("scatola").querySelectorAll("button.pm").forEach((b) => (b.onclick = () => { mpSceltaD[b.dataset.t] += Number(b.dataset.d); apriMenuPerditeDifensore(); }));
  $("perdOk").disabled = mpSceltaD.f + mpSceltaD.a + mpSceltaD.k !== R.nD;
  $("perdOk").onclick = () => {
    inviaMessaggio("_perdD", [mpSceltaD]);
    mpSceltaD = null;
    chiudi();
    avviso("Perdite inviate: aspetto l'attaccante.");
  };
}

// conquista: l'attaccante sceglie quante truppe portare nel territorio occupato (almeno 1, una resta indietro)
function apriMenuOccupa() {
  const a = att, s = S.nodi[a.src], d = S.nodi[a.dst];
  const me = S.giocatori[S.turno];
  const tot = a.mv.f + a.mv.a + a.mv.k, maxTot = s.u.f + s.u.a + s.u.k - 1;
  const righe = `<div class="riga-ris">${E.TIPI.map((t) => `<div class="col-ris ${s.u[t] === 0 ? "spenta" : ""}">${IC(NOME_T[t])}
      <div class="qty-ctrl">
        <button class="pm" data-t="${t}" data-d="-1" ${a.mv[t] > a.min[t] ? "" : "disabled"}>−</button>
        <span class="qty">${a.mv[t]}</span>
        <button class="pm" data-t="${t}" data-d="1" ${a.mv[t] < s.u[t] && tot < maxTot ? "" : "disabled"}>+</button></div>
      <div class="qty-max">min: ${a.min[t]} · max: ${s.u[t]}</div></div>`).join("")}</div>`;
  apriModale(`<h2 class="perd-tit">Territorio conquistato</h2>
    <div class="perd-lati perd-solo"><div class="perd-lato" style="--c:${me.colore}">
      <div class="att-sez">${s.nome} → ${d.nome}</div>
      <div class="perd-n">porta <b>${tot}</b> ${tot === 1 ? "truppa" : "truppe"} nel territorio (almeno ${a.min.f + a.min.a + a.min.k}) · ne restano <b>${maxTot + 1 - tot}</b> in ${s.nome}</div>${righe}</div></div>
    <div class="riga" style="justify-content:center"><button class="primary" id="occOk" ${tot >= 1 && tot <= maxTot ? "" : "disabled"}>Conferma</button></div>`);
  $("modale").classList.add("trasparente");
  $("scatola").querySelectorAll("button.pm").forEach((b) => (b.onclick = () => {
    a.mv[b.dataset.t] += Number(b.dataset.d);
    apriMenuOccupa();
  }));
  $("occOk").onclick = () => {
    const res = E.occupa(S, a.mv);
    if (!esito(res)) return;
    chiudi();
    sel = null;
    chiudiAtt();   // conquista completata: il pannello d'attacco in alto a destra sparisce
    aggiorna();
  };
}

// ---------- tasto destro = annulla l'azione in corso ----------
function annullaAzione() {
  if (att && (att.fase === "esito" || att.fase === "perdite" || att.fase === "occupa")) return;   // round in corso
  azione = null; sel = null; modo = "normale";
  chiudiAtt();
  if (S.fase !== "scarto" && S.fase !== "fine_partita" && !$("modale").hidden) chiudi();
  aggiorna();
}
let giuDx = null;
document.addEventListener("mousedown", (e) => { if (e.button === 2) giuDx = { x: e.clientX, y: e.clientY }; });
document.addEventListener("contextmenu", (e) => e.preventDefault());
// su Mac "contextmenu" parte alla pressione del tasto: l'annullamento si decide al rilascio, e solo se il mouse non si è mosso (altrimenti si sta ruotando la mappa)
document.addEventListener("mouseup", (e) => {
  if (e.button !== 2 || !giuDx) return;
  const fermo = Math.hypot(e.clientX - giuDx.x, e.clientY - giuDx.y) <= 5;
  giuDx = null;
  if (S && fermo) annullaAzione();
});

// ---------- clic sul territorio ----------
// spiega perché da un territorio non si può attaccare
function motivoNoAttacco(id) {
  const u = S.nodi[id].u, tot = u.f + u.a + u.k;
  if (tot < 2) return "Per attaccare servono almeno 2 truppe: una resta nel territorio.";
  return `Non hai truppe per un dado: serve 1 fante, oppure 3 arcieri o 3 catapulte, e una truppa deve restare nel territorio (qui hai ${tot} truppe).`;
}
function onTerritorio(id) {
  const n = S.nodi[id];
  if (S.vincitore !== null && S.fase === "fine_partita") return;
  if (!mioTurno()) return avviso(`Tocca a ${S.giocatori[S.turno].nome}.`);
  const p = S.turno;
  if (S.fase === "costruzione") {
    if (azione?.tipo === "compra") { esito(E.compra(S, azione.k, id)); }
    else if (azione?.tipo === "edificio") { esito(E.costruisci(S, azione.e, id)); }
    else if (azione?.tipo === "schiera") { esito(E.schieraPool(S, 0, id)); if (!S.giocatori[p].pool.length) azione = null; else apriSchiera(); }
    else sel = id;
    aggiorna();
    return;
  }
  if (S.fase === "attacco") {
    if (att && (att.fase === "esito" || att.fase === "perdite" || att.fase === "occupa")) return;   // round in corso
    if (n.own === p) {
      chiudiAtt();
      if (!E.puoAttaccare(S, id)) { sel = null; avviso(motivoNoAttacco(id)); aggiorna(); return; }
      sel = id; aggiorna(); return;
    }
    if (sel !== null && S.nodi[sel].adj.has(id)) {
      if (!E.puoAttaccare(S, sel)) { const dacui = sel; chiudiAtt(); sel = null; avviso(motivoNoAttacco(dacui)); return aggiorna(); }
      apriAttacco(sel, id);   // la freccia si fissa e si apre il pannello d'attacco
      return aggiorna();
    }
    avviso("Scegli un tuo territorio di partenza e un territorio nemico adiacente.");
    return;
  }
  if (S.fase === "spostamento") {
    if (n.own !== p) return avviso("Scegli un tuo territorio.");
    if (sel === null) { sel = id; avviso("Ora il territorio di arrivo."); return aggiorna(); }
    if (sel === id) { sel = null; return aggiorna(); }
    if (!S.nodi[sel].adj.has(id)) return avviso("I territori devono essere adiacenti.");
    const src = sel; sel = null;
    return apriSposta(src, id);
  }
  sel = id;
  aggiorna();
}

let chiaveFase = null;
function aggiorna() {
  if (!S) return;
  // a ogni cambio di fase o di turno si azzera tutto quello che era in corso (attacco, selezione, acquisto)
  const kf = `${S.giro}-${S.turno}-${S.fase}`;
  if (kf !== chiaveFase) {
    chiaveFase = kf;
    if (att) chiudiAtt();
    sel = null; azione = null; modo = "normale";
  }
  renderBarra();
  renderDestra();
  renderMano();
  renderFase();
  renderCompra();
  renderProssima();
  aggiornaMappa();
  if (!att || (att.fase !== "esito" && att.fase !== "perdite" && att.fase !== "occupa")) renderAttacco();
  disegnaFreccia();
  if (S.vincitore !== null && S.fase === "fine_partita") apriFineVittoria();
}

// ---------- multigiocatore ----------
let sondaggio = null, nAppl = 0, partitaAvviata = false, pollInCorso = false, ultimaLobby = "";
const urlPartita = (id) => `${location.origin}${location.pathname}?partita=${id}${new URLSearchParams(location.search).get("api") ? "&api=" + encodeURIComponent(API) : ""}`;

function avviaSondaggio() { clearInterval(sondaggio); sondaggio = setInterval(pollOnline, 1500); pollOnline(); }
function esciOnline() { clearInterval(sondaggio); dimenticaSessione(); location.href = location.pathname + (new URLSearchParams(location.search).get("api") ? "?api=" + encodeURIComponent(API) : ""); }

function apriOnline(codice = "") {
  const nome = (() => { try { return localStorage.getItem("valsesia-nome") || ""; } catch { return ""; } })();
  $("scatola").innerHTML = `<div class="setup">
    <div class="setup-titolo">Online</div>
    <div class="setup-label setup-centro">Il tuo nome</div>
    <div class="setup-giocatori"><div class="setup-riga"><input id="onNome" value="${nome}" maxlength="18" placeholder="Nome"></div></div>
    ${codice ? "" : `<button class="setup-via primary" id="onCrea">Crea una partita</button>
    <div class="setup-label setup-centro" style="margin-top:14px">oppure entra con un codice</div>`}
    <div class="setup-giocatori"><div class="setup-riga"><input id="onCodice" value="${codice}" maxlength="5" placeholder="CODICE" style="text-transform:uppercase"></div></div>
    <button class="setup-via ${codice ? "primary" : ""}" id="onUnisci">Unisciti</button>
    <button class="setup-via" id="onIndietro">Indietro</button>
    <div id="onErr" class="muted" style="text-align:center"></div></div>`;
  $("modale").hidden = false;
  const nomeScelto = () => { const n = $("onNome").value.trim(); try { localStorage.setItem("valsesia-nome", n); } catch { /* niente */ } return n; };
  const errore = (m) => { $("onErr").textContent = m; };
  const entra = (r, id) => {
    if (!r.ok) return errore(r.errore || "Errore");
    ONLINE.id = id; ONLINE.token = r.token; ONLINE.seat = r.seat; salvaSessione();
    history.replaceState(null, "", urlPartita(id));
    ultimaLobby = ""; avviaSondaggio();
  };
  if ($("onCrea")) $("onCrea").onclick = async () => { try { const r = await api("crea", { nome: nomeScelto() }); entra(r, r.id); } catch { errore("Server non raggiungibile."); } };
  $("onUnisci").onclick = async () => {
    const id = $("onCodice").value.trim().toUpperCase();
    if (id.length !== 5) return errore("Il codice ha 5 caratteri.");
    try { entra(await api("unisci", { id, nome: nomeScelto() }), id); } catch { errore("Server non raggiungibile."); }
  };
  $("onIndietro").onclick = () => { codice ? (location.href = location.pathname) : apriSetup(); };
}

function aggiornaLobby(r) {
  const io = ONLINE.seat, host = io === 0;
  $("scatola").innerHTML = `<div class="setup">
    <div class="setup-titolo">Partita ${ONLINE.id}</div>
    <div class="setup-label setup-centro">Invia questo link agli altri giocatori</div>
    <input class="lobby-link" readonly value="${urlPartita(ONLINE.id)}" onclick="this.select()">
    <div class="setup-label setup-centro">Giocatori (${r.nomi.length}/6)</div>
    <div class="setup-giocatori">${r.nomi.map((n, i) => `<div class="setup-riga"><span class="setup-pallino"></span><b>${n}</b>${i === io ? " (tu)" : ""}${i === 0 ? " · host" : ""}</div>`).join("")}</div>
    ${host ? `<button class="setup-via primary" id="onAvvia" ${r.nomi.length < 2 ? "disabled" : ""}>Avvia la partita</button>` : `<div class="muted" style="text-align:center;margin:8px 0">In attesa che ${r.nomi[0]} avvii la partita…</div>`}
    <button class="setup-via" id="onEsci">Esci</button></div>`;
  $("modale").hidden = false;
  if ($("onAvvia")) $("onAvvia").onclick = async () => { const x = await api("avvia", { id: ONLINE.id, token: ONLINE.token }); if (!x.ok) avviso(x.errore); else pollOnline(); };
  $("onEsci").onclick = esciOnline;
}

function avviaOnline(r) {
  ONLINE.attivo = true; partitaAvviata = true; nAppl = 0; ONLINE.inVolo = []; mpPerdD = null; mpSceltaD = null;
  S = nuovaPartitaOnline(MAPPA, r.nomi, r.seme);
  document.body.classList.add("in-gioco");
  chiudiAtt(); chiudi(); sel = null; azione = null; modo = "normale";
  aggiorna();
  avviso(`Partita online: sei ${S.giocatori[ONLINE.seat].nome}.`);
}

function risincronizza() {   // riparte dal log completo (dopo un errore o un buco nelle azioni)
  partitaAvviata = false; nAppl = 0; ONLINE.inVolo = []; mpPerdD = null; mpSceltaD = null;
  chiudiAtt(); chiudi();
}
ONLINE.suErrore = (m) => { avviso("Errore: " + m); risincronizza(); };

// esegue un'azione fatta da un altro giocatore (le mie sono già state applicate)
function applicaVoce(a) {
  if (a.seat === ONLINE.seat && ONLINE.inVolo[0] === a.fn) { ONLINE.inVolo.shift(); return; }
  const aperto = (testo) => $("modale").hidden === false && $("scatola").textContent.includes(testo);
  if (a.fn === "_proposta") { if (a.args[0] === ONLINE.seat) apriProposta(...a.args); return; }
  if (a.fn === "_rifiuta") { if (aperto("Scambio proposto")) chiudi(); avviso("Scambio non concluso."); return; }
  if (a.fn === "_perdD") { mpPerdD = a.args[0]; if (att?.fase === "perdite") apriMenuPerdite(); return; }
  let pre = null;
  if (a.fn === "lancia") { const s = S.nodi[a.args[0]], d = S.nodi[a.args[1]]; pre = { a: { ...s.u }, d: { ...d.u }, ownD: d.own }; }
  const res = applicaRemota(S, a.fn, a.args);
  if (a.fn === "lancia") { mpSceltaD = null; if (res && res.ok !== false) mostraAttaccoAltrui(a.args[0], a.args[1], pre, res); apriMenuPerditeDifensore(); }
  if (a.fn === "applicaPerdite") {
    if (aperto("ti attacca")) chiudi();
    if (att?.spettatore) {
      // si chiude da sola poco dopo; se c'è una conquista resta finché l'attaccante sceglie le truppe
      if (!res?.daOccupare) setTimeout(() => { if (att?.spettatore) { chiudiAtt(); aggiorna(); } }, 2500);
    }
  }
  if (a.fn === "occupa" && att?.spettatore) setTimeout(() => { if (att?.spettatore) { chiudiAtt(); aggiorna(); } }, 1500);
  if (a.fn === "scambioTra") { if (aperto("Scambio proposto")) chiudi(); azzeraScambio(); avviso("Scambio concluso."); }
}

// online: chi non è di turno vede la freccia d'attacco e i dadi dell'attaccante (lo stesso tiro, ricostruito con lo stesso seme)
function mostraAttaccoAltrui(src, dst, pre, r) {
  if (att) { clearTimeout(att.tm); }
  att = { id: ++attSeq, src, dst, sc: { ...r.dadiA }, fase: "esito", esito: r, pre, conquistato: false, spettatore: true, risultato: null };
  renderAttacco();
}

async function pollOnline() {
  if (!ONLINE.id || pollInCorso) return;
  pollInCorso = true;
  try {
    const r = await api("stato", { id: ONLINE.id, da: nAppl });
    if (!r.ok) { avviso(r.errore); if (/non trovata/i.test(r.errore || "")) esciOnline(); return; }
    if (r.stato === "lobby") { const k = JSON.stringify(r.nomi); if (k !== ultimaLobby) { ultimaLobby = k; aggiornaLobby(r); } return; }
    if (!partitaAvviata) avviaOnline(r);
    let cambiato = false;
    for (const a of r.azioni) {
      if (a.n < nAppl) continue;
      if (a.n > nAppl) { risincronizza(); return; }
      nAppl++; cambiato = true;
      applicaVoce(a);
    }
    if (cambiato) aggiorna();
    if (cambiato && mioTurno() && r.azioni.some((a) => a.seat !== ONLINE.seat && (a.fn === "fineTurno" || a.fn === "scarta"))) avviso("Tocca a te.");
  } catch { /* rete assente: si riprova al prossimo giro */ } finally { pollInCorso = false; }
}

async function entraInPartita(codice) {
  const s = leggiSessione();
  if (s && s.id === codice) { ONLINE.id = s.id; ONLINE.token = s.token; ONLINE.seat = s.seat; $("modale").hidden = false; return avviaSondaggio(); }
  apriOnline(codice);
}

// ---------- avvio ----------
function apriSetup() {
  let n = 4;
  const colore = () => "#bdbdbd"; // il colore arriva dalla fazione pescata a inizio partita
  const disegna = () => {
    $("scatola").innerHTML = `
      <div class="setup">
        <div class="setup-titolo">Valsesia</div>
        <div class="setup-label setup-centro">Numero di giocatori</div>
        <div class="setup-numeri">${[2, 3, 4, 5, 6].map((k) => `<button data-n="${k}" class="${k === n ? "on" : ""}">${k}</button>`).join("")}</div>
        <div class="setup-label setup-centro">Nomi</div>
        <div class="setup-giocatori">${Array.from({ length: n }, (_, i) => `
          <div class="setup-riga"><span class="setup-pallino" style="background:${colore(i)}"></span>
          <input id="nm${i}" value="${NOMI_INVENTATI[i]}" maxlength="18"></div>`).join("")}</div>
        <button class="setup-via primary" id="via">Inizia la partita</button>
        ${API ? `<button class="setup-via" id="onLine">Gioca online con altri giocatori</button>` : ""}
      </div>`;
    if ($("onLine")) $("onLine").onclick = () => apriOnline();
    $("scatola").querySelectorAll("button[data-n]").forEach((b) => (b.onclick = () => { n = Number(b.dataset.n); disegna(); }));
    $("via").onclick = () => {
      const nomi = Array.from({ length: n }, (_, i) => $("nm" + i).value.trim() || NOMI_INVENTATI[i]);
      S = E.nuovaPartita(MAPPA, nomi);
      document.body.classList.add("in-gioco");
      chiudi(); sel = null; azione = null; modo = "normale";
      aggiorna();
      avviso(`Partita di ${n} giocatori. Inizia ${S.giocatori[0].nome}.`);
    };
  };
  $("modale").hidden = false;
  disegna();
}

map.on("load", async () => {
  MAPPA = await (await fetch("/data/mappa.json")).json();
  PLANCIA = await (await fetch("/data/plancia.json")).json();
  avviaMappa();
  if (new URLSearchParams(location.search).has("mock")) return avviaMock();
  const codice = new URLSearchParams(location.search).get("partita");
  if (API && codice) return entraInPartita(codice.toUpperCase());
  apriSetup();
});

// pagina mock: partita a metà, giocata con il giocatore automatico (seme fisso, quindi sempre uguale)
function avviaMock() {
  let seme = 20260101;
  const rng = () => { seme = (seme * 16807) % 2147483647; return seme / 2147483647; };
  S = E.nuovaPartita(MAPPA, ["Aldo", "Bruna", "Carlo", "Dora", "Enzo", "Fides"], rng);
  for (let giro = 0; giro < 12 && S.vincitore === null; giro++) {
    for (let k = 0; k < S.giocatori.length; k++) {
      if (S.giro >= 9) break;
      giocaTurno(S);
    }
    if (S.giro >= 9) break;
  }
  // il primo giocatore ha un edificio Mercato (per mostrare la scheda del mercato centrale)
  const libero = Object.values(S.nodi).find((n) => n.own === 0 && Object.keys(n.edifici).length === 0);
  if (libero) libero.edifici.Mercato = 1;
  // l'ultimo giocatore è eliminato (per vedere come viene mostrato): i suoi territori tornano ai banditi
  {
    const ultimo = S.giocatori.length - 1;
    Object.values(S.nodi).filter((n) => n.own === ultimo).forEach((n) => { n.own = null; n.u = { f: 1, a: 0, k: 0 }; });
    S.giocatori[ultimo].eliminato = true;
  }
  // il primo giocatore ha un esercito misto sui suoi territori (per provare il pannello d'attacco)
  Object.values(S.nodi).filter((n) => n.own === 0).forEach((n) => { n.u = { f: 3, a: 1, k: 0 }; });
  {
    // un territorio forte del primo giocatore, con accanto un territorio nemico ben difeso (il primo lancio non basta per conquistarlo)
    const forte = Object.values(S.nodi).find((n) => n.own === 0 && [...n.adj].some((a) => S.nodi[a].own !== null && S.nodi[a].own !== 0))
      || Object.values(S.nodi).find((n) => n.own === 0 && [...n.adj].some((a) => S.nodi[a].own !== 0));
    if (forte) {
      forte.u = { f: 7, a: 7, k: 6 };
      const nemico = S.nodi[[...forte.adj].find((a) => S.nodi[a].own !== null && S.nodi[a].own !== 0) ?? [...forte.adj].find((a) => S.nodi[a].own !== 0)];
      nemico.u = { f: 9, a: 6, k: 3 };
      if (nemico.own === null) nemico.own = 1;   // il difensore è sempre un giocatore (Bruna), non i banditi
    }
  }
  // il giocatore di turno resta in fase di costruzione, con le carte in mano
  document.body.classList.add("in-gioco");
  tabAttivo = "compra";
  aggiorna();
  avviso("Pagina mock: partita a metà (giro " + S.giro + ").");
}
