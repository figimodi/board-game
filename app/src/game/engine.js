// Motore delle regole. Nessuna dipendenza dalla grafica.
import { CFG } from "./config.js";

export const RISORSE = ["legno", "pietra", "ferro", "grano"];
const tot = (o) => Object.values(o).reduce((a, b) => a + b, 0);
const shuffle = (a, rng) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const uTot = (u) => u.f + u.a + u.k;
export const TIPI = ["f", "a", "k"];
// una truppa che resta sempre nel territorio (qualsiasi tipo): si tiene prima un fante, poi un arciere, poi una catapulta
function senzaPresidio(u) {
  const r = { ...u };
  if (r.f > 0) r.f--; else if (r.a > 0) r.a--; else if (r.k > 0) r.k--;
  return r;
}

// mappa: { nodes:[{id,name,gruppo,capital}], edges:[[a,b]], gruppi:{k:{regione}} }
export function nuovaPartita(mappa, nomi, rng = Math.random) {
  const regioneDi = (n) => mappa.gruppi[n.gruppo]?.regione || null;
  const nodi = {};
  mappa.nodes.forEach((n) => {
    nodi[n.id] = { id: n.id, nome: n.name, regione: regioneDi(n), capitale: !!n.capital, adj: new Set(), own: null, u: { f: 0, a: 0, k: 0 }, edifici: {} };
  });
  mappa.edges.forEach(([a, b]) => { nodi[a].adj.add(b); nodi[b].adj.add(a); });
  const regioni = {};
  Object.values(nodi).forEach((n) => {
    if (!n.regione) return;
    regioni[n.regione] ??= { territori: [], capitale: null };
    regioni[n.regione].territori.push(n.id);
    if (n.capitale) regioni[n.regione].capitale = n.id;
  });
  const nomiReg = Object.keys(regioni);
  if (nomi.length < CFG.giocatoriMin || nomi.length > CFG.giocatoriMax) throw new Error("numero di giocatori non valido");
  const pescate = shuffle([...nomiReg], rng).slice(0, nomi.length);

  // banditi su tutto il resto
  Object.values(nodi).forEach((n) => { n.u.f = n.capitale ? CFG.banditi.capitale : CFG.banditi.territorio; });

  const giocatori = nomi.map((nome, p) => ({
    nome, colore: CFG.coloriRegioni[pescate[p]], regione: pescate[p],
    risorse: Object.fromEntries(RISORSE.map((r) => [r, 0])), carte: [], pool: [], eliminato: false,
  }));
  pescate.forEach((reg, p) => {
    const cap = regioni[reg].capitale;
    nodi[cap].own = p;
    nodi[cap].u = { f: CFG.partenza.fanti, a: 0, k: 0 };
  });

  // mazzo risorse
  const mazzoRis = [];
  RISORSE.forEach((r) => { for (let i = 0; i < CFG.mazzoRisorse[r]; i++) mazzoRis.push(r); });
  shuffle(mazzoRis, rng);

  // mazzo territori: un simbolo per territorio, più jolly
  const simboli = [];
  Object.entries(CFG.simboliTerritori).forEach(([s, n]) => { for (let i = 0; i < n; i++) simboli.push(s); });
  shuffle(simboli, rng);
  const ids = Object.keys(nodi);
  const mazzoTerr = ids.map((id, i) => ({ tipo: simboli[i] ?? "fante", terr: id }));
  for (let i = 0; i < CFG.jolly; i++) mazzoTerr.push({ tipo: "jolly", terr: null });
  shuffle(mazzoTerr, rng);

  const S = {
    nodi, regioni, giocatori, mazzoRis, mercato: Object.fromEntries(RISORSE.map((r) => [r, CFG.mercatoIniziale])),
    mazzoTerr, scartiTerr: [], turno: 0, giro: 1, fase: "costruzione", conquistato: false,
    log: [], vincitore: null, rng, round: null, occupazione: null,
    minTerr: CFG.minTerritori[nomi.length],
  };
  giocatori.forEach((_, p) => { for (let i = 0; i < CFG.partenza.carteRisorsa; i++) pescaRisorsa(S, p); });
  logMsg(S, `Partita iniziata con ${nomi.length} giocatori. ${giocatori[0].nome} inizia.`);
  inizioTurno(S);
  return S;
}

export function logMsg(S, t) { S.log.unshift(t); if (S.log.length > 200) S.log.pop(); }

function pescaRisorsa(S, p) {
  if (S.mazzoRis.length === 0) {
    RISORSE.forEach((r) => { for (let i = 0; i < S.mercato[r]; i++) S.mazzoRis.push(r); S.mercato[r] = 0; });
    shuffle(S.mazzoRis, S.rng);
  }
  if (!S.mazzoRis.length) return null;
  const r = S.mazzoRis.pop();
  S.giocatori[p].risorse[r]++;
  return r;
}

export function territoriDi(S, p) { return Object.values(S.nodi).filter((n) => n.own === p); }
export function regionePiena(S, p, reg) { return S.regioni[reg].territori.every((id) => S.nodi[id].own === p); }

// elenco dei punti del giocatore con il motivo: [{ pt, motivo }]
export function dettaglioPunti(S, p) {
  const terr = territoriDi(S, p), voci = [];
  const ed = {};
  terr.forEach((n) => Object.entries(n.edifici).forEach(([e, k]) => { ed[e] = (ed[e] || 0) + k; }));
  Object.entries(ed).forEach(([e, k]) => { const pt = CFG.edifici[e].punti * k; if (pt) voci.push({ pt, motivo: k > 1 ? `${e.toLowerCase()} (${k})` : e.toLowerCase() }); });
  const cap = terr.filter((n) => n.capitale).length;
  if (cap) voci.push({ pt: cap, motivo: cap > 1 ? `${cap} capitali` : "capitale" });
  const gruppi = Math.floor(terr.length / 3);
  if (gruppi) voci.push({ pt: gruppi, motivo: "territori" });
  Object.keys(S.regioni).forEach((r) => { if (regionePiena(S, p, r) && CFG.puntiRegione[r]) voci.push({ pt: CFG.puntiRegione[r], motivo: `regione ${r}` }); });
  // titoli con un solo detentore: chi ha il valore più alto da solo prende +1, in caso di parità nessuno
  const unicoPrimo = (valore) => {
    const v = S.giocatori.map((g, q) => (g.eliminato ? -1 : valore(q)));
    const max = Math.max(...v);
    return max > 0 && v.filter((x) => x === max).length === 1 && v[p] === max;
  };
  if (unicoPrimo((q) => territoriDi(S, q).reduce((a, n) => a + uTot(n.u), 0))) voci.push({ pt: 1, motivo: "conquistatore" });
  if (unicoPrimo((q) => territoriDi(S, q).reduce((a, n) => a + Object.values(n.edifici).reduce((x, y) => x + y, 0), 0))) voci.push({ pt: 1, motivo: "costruttore" });
  return voci;
}

export function punti(S, p) { return dettaglioPunti(S, p).reduce((a, v) => a + v.pt, 0); }

function haEdificio(S, p, e) { return territoriDi(S, p).some((n) => (n.edifici[e] || 0) > 0); }

function inizioTurno(S) {
  const p = S.turno;
  const g = S.giocatori[p];
  if (g.eliminato) return;
  const r = pescaRisorsa(S, p);
  // produzione degli edifici del giocatore di turno
  territoriDi(S, p).forEach((n) => Object.entries(n.edifici).forEach(([e, k]) => {
    const pr = CFG.edifici[e].produce; if (pr) g.risorse[pr] += k;
  }));
  S.conquistato = false;
  S.fase = "costruzione";
  logMsg(S, `--- Turno di ${g.nome} (giro ${S.giro})${r ? `. Pesca: ${r}` : ""}`);
}

// ---------- costruzione ----------
function paga(S, p, costo) {
  if (!Object.entries(costo).every(([r, k]) => S.giocatori[p].risorse[r] >= k)) return false;
  Object.entries(costo).forEach(([r, k]) => { S.giocatori[p].risorse[r] -= k; S.mercato[r] += k; });
  return true;
}
const puoPagare = (S, p, costo) => Object.entries(costo).every(([r, k]) => S.giocatori[p].risorse[r] >= k);

export function compra(S, tipo, terrId) {
  const p = S.turno, n = S.nodi[terrId];
  if (S.fase !== "costruzione") return { ok: false, msg: "Puoi comprare solo in fase di costruzione." };
  if (!n || n.own !== p) return { ok: false, msg: "Scegli un tuo territorio." };
  const costo = CFG[tipo];
  if (!paga(S, p, costo)) return { ok: false, msg: "Risorse insufficienti." };
  n.u[tipo === "fante" ? "f" : tipo === "arciere" ? "a" : "k"]++;
  logMsg(S, `${S.giocatori[p].nome} compra un ${tipo} in ${n.nome}.`);
  return { ok: true };
}

export function costruisci(S, edificio, terrId) {
  const p = S.turno, n = S.nodi[terrId], def = CFG.edifici[edificio];
  if (S.fase !== "costruzione") return { ok: false, msg: "Puoi costruire solo in fase di costruzione." };
  if (!n || n.own !== p) return { ok: false, msg: "Scegli un tuo territorio." };
  if (Object.keys(n.edifici).length > 0) return { ok: false, msg: `C'è già un edificio su ${n.nome}: un solo edificio per territorio.` };
  if (!paga(S, p, def.costo)) return { ok: false, msg: "Risorse insufficienti." };
  n.edifici[edificio] = 1;
  logMsg(S, `${S.giocatori[p].nome} costruisce ${edificio} in ${n.nome}.`);
  return { ok: true };
}

export function baratta(S, da, a) {
  const p = S.turno, g = S.giocatori[p];
  if (S.fase !== "costruzione") return { ok: false, msg: "Il baratto è solo in costruzione." };
  if (!haEdificio(S, p, "Mercato")) return { ok: false, msg: "Ti serve un Mercato." };
  if (da === a) return { ok: false, msg: "Scegli due risorse diverse." };
  const rap = CFG.mercato.rapporto;
  if (g.risorse[da] < rap) return { ok: false, msg: `Servono ${rap} ${da}.` };
  if (S.mercato[a] < 1) return { ok: false, msg: `Nel mercato non c'è ${a}.` };
  g.risorse[da] -= rap; S.mercato[da] += rap; S.mercato[a]--; g.risorse[a]++;
  logMsg(S, `${g.nome} baratta ${rap} ${da} per 1 ${a}.`);
  return { ok: true };
}

// ---------- tris di carte territorio ----------
export function scambiaTris(S, indici) {
  const p = S.turno, g = S.giocatori[p];
  if (S.fase !== "costruzione") return { ok: false, msg: "I tris si scambiano solo prima dell'attacco." };
  if (g.pool.length) return { ok: false, msg: "Schiera prima le truppe del tris precedente." };
  if (indici.length !== 3 && indici.length !== 2) return { ok: false, msg: "Seleziona 3 carte (o 2 più un jolly)." };
  const carte = indici.map((i) => g.carte[i]);
  const tipi = carte.map((c) => c.tipo);
  const jolly = tipi.filter((t) => t === "jolly").length;
  const non = tipi.filter((t) => t !== "jolly");
  let combo = null;
  if (indici.length === 3 && jolly === 0) {
    if (non.every((t) => t === "fante")) combo = "fanti";
    else if (non.every((t) => t === "arciere")) combo = "arcieri";
    else if (non.every((t) => t === "catapulta")) combo = "catapulte";
    else if (new Set(non).size === 3) combo = "diversi";
  } else if (indici.length === 3 && jolly === 1 && non[0] === non[1]) combo = "coppiaJolly";
  if (!combo) return { ok: false, msg: "Combinazione non valida." };
  const def = CFG.tris[combo];
  const bonusTerr = carte.map((c) => c.terr).filter((t) => t && S.nodi[t].own === p);
  // togli le carte e mettile negli scarti
  indici.slice().sort((a, b) => b - a).forEach((i) => S.scartiTerr.push(g.carte.splice(i, 1)[0]));
  for (let i = 0; i < def.truppe; i++) g.pool.push({ tipo: "f", vincolo: null });
  if (def.unita) g.pool.push({ tipo: def.unita === "arciere" ? "a" : "k", vincolo: null });
  bonusTerr.forEach((t) => { for (let i = 0; i < CFG.tris.bonusTerritorio; i++) g.pool.push({ tipo: "f", vincolo: t }); });
  logMsg(S, `${g.nome} scambia un tris (${combo}): ${def.truppe} truppe${def.unita ? " + 1 " + def.unita : ""}${bonusTerr.length ? `, +${CFG.tris.bonusTerritorio} bonus` : ""}.`);
  return { ok: true };
}

export function schieraPool(S, indice, terrId) {
  const p = S.turno, g = S.giocatori[p], it = g.pool[indice], n = S.nodi[terrId];
  if (!it) return { ok: false, msg: "Nessuna truppa da schierare." };
  if (!n || n.own !== p) return { ok: false, msg: "Scegli un tuo territorio." };
  if (it.vincolo && it.vincolo !== terrId) return { ok: false, msg: `Questa truppa va schierata su ${S.nodi[it.vincolo].nome}.` };
  n.u[it.tipo]++;
  g.pool.splice(indice, 1);
  return { ok: true };
}

export function fineCostruzione(S) {
  const g = S.giocatori[S.turno];
  if (g.pool.length) return { ok: false, msg: "Schiera tutte le truppe del tris prima di attaccare." };
  S.fase = "attacco";
  return { ok: true };
}

// ---------- attacco ----------
// Dadi: 1 per fante; 1 ogni 3 arcieri; 1 ogni 3 catapulte. Massimo 3 dadi per tipo di truppa (al massimo 9 dadi).
// Nel territorio di partenza resta sempre almeno una truppa (di qualsiasi tipo).
const dadiMax = (u, t) => Math.min(CFG.dadiPerTipo, Math.floor(u[t] / CFG.truppePerDado[t]));
export const dadiDisponibili = (u) => ({ f: dadiMax(u, "f"), a: dadiMax(u, "a"), k: dadiMax(u, "k") });
// truppe impegnate da una scelta di dadi ({f,a,k} = dadi per tipo)
export const truppeImpegnate = (sc) => ({ f: sc.f * CFG.truppePerDado.f, a: sc.a * CFG.truppePerDado.a, k: sc.k * CFG.truppePerDado.k });

// scelta di attacco con il massimo di dadi consentito, lasciando almeno una truppa a presidio
export function sceltaMassima(u) {
  let resto = uTot(u) - 1;
  const sc = { f: 0, a: 0, k: 0 };
  for (const t of TIPI) {
    const n = Math.min(dadiMax(u, t), Math.floor(resto / CFG.truppePerDado[t]));
    sc[t] = Math.max(0, n); resto -= sc[t] * CFG.truppePerDado[t];
  }
  return sc;
}
export function puoAttaccare(S, src) {
  const n = S.nodi[src];
  if (!n || uTot(n.u) < 2) return false;
  const sc = sceltaMassima(n.u);
  return sc.f + sc.a + sc.k >= 1;
}

// Un round in due tempi: 1) lancia() tira i dadi e dice quante perdite subisce ciascun lato;
// 2) applicaPerdite() elimina le truppe scelte da chi le subisce (attaccante tra quelle che hanno combattuto, difensore tra tutte le sue).
export function lancia(S, src, dst, sc) {
  const p = S.turno;
  if (S.occupazione) return { ok: false, msg: "Scegli prima quante truppe portare nel territorio conquistato." };
  if (S.round) return { ok: false, msg: "Concludi prima le perdite del round in corso." };
  if (S.fase !== "attacco") return { ok: false, msg: "Puoi attaccare solo in fase di attacco." };
  const s = S.nodi[src], d = S.nodi[dst];
  if (!s || s.own !== p) return { ok: false, msg: "Il territorio di partenza deve essere tuo." };
  if (!d || d.own === p) return { ok: false, msg: "Scegli un territorio nemico o bandito." };
  if (!s.adj.has(dst)) return { ok: false, msg: "I territori non sono adiacenti." };
  if (!puoAttaccare(S, src)) return { ok: false, msg: "Servono almeno 2 truppe e abbastanza truppe per un dado (3 arcieri o 3 catapulte fanno 1 dado)." };
  const dm = dadiDisponibili(s.u), dadiA = {};
  TIPI.forEach((t) => { dadiA[t] = Math.max(0, Math.min(Math.floor(sc?.[t] || 0), dm[t])); });
  if (dadiA.f + dadiA.a + dadiA.k < 1) return { ok: false, msg: "Scegli almeno un dado." };
  const c = truppeImpegnate(dadiA);
  if (uTot(c) > uTot(s.u) - 1) return { ok: false, msg: "Una truppa deve restare nel territorio di partenza." };
  const tira = () => 1 + Math.floor(S.rng() * 6);
  const ordina = (a) => a.sort((x, y) => y.v - x.v || TIPI.indexOf(x.t) - TIPI.indexOf(y.t));
  const ra = ordina(TIPI.flatMap((t) => Array.from({ length: dadiA[t] }, () => ({ t, v: tira() }))));
  // difensore: stessi dadi; se ha truppe ma nessun dado (es. 2 arcieri) tira comunque 1 dado del tipo più numeroso
  const dd = dadiDisponibili(d.u);
  if (dd.f + dd.a + dd.k === 0) { const t = TIPI.reduce((m, x) => (d.u[x] > d.u[m] ? x : m), "f"); dd[t] = 1; }
  const rd = ordina(TIPI.flatMap((t) => Array.from({ length: dd[t] }, () => ({ t, v: tira() }))));
  const coppie = [];
  for (let i = 0; i < Math.min(ra.length, rd.length); i++) coppie.push(ra[i].v > rd[i].v);   // true = vince l'attaccante; pareggio: vince il difensore
  const nD = coppie.filter(Boolean).length, nA = coppie.length - nD;
  S.round = { src, dst, c, nA, nD };
  return { ok: true, ra, rd, coppie, nA, nD, c, dadiA };
}

// perdite automatiche: prima arcieri, poi catapulte, poi fanti
export function perditeAuto(disp, n) {
  const r = { f: 0, a: 0, k: 0 };
  for (const t of ["a", "k", "f"]) { const x = Math.min(disp[t], n); r[t] = x; n -= x; }
  return r;
}

export function applicaPerdite(S, perseA, perseD) {
  const R = S.round;
  if (!R) return { ok: false, msg: "Nessun round da concludere." };
  const s = S.nodi[R.src], d = S.nodi[R.dst], p = S.turno;
  if (uTot(perseA) !== R.nA || uTot(perseD) !== R.nD) return { ok: false, msg: "Il numero di perdite scelte non è corretto." };
  if (!TIPI.every((t) => perseA[t] >= 0 && perseA[t] <= R.c[t] && perseD[t] >= 0 && perseD[t] <= d.u[t])) return { ok: false, msg: "Non puoi perdere truppe che non ci sono." };
  TIPI.forEach((t) => { s.u[t] -= perseA[t]; d.u[t] -= perseD[t]; });
  S.round = null;
  logMsg(S, `${S.giocatori[p].nome} attacca ${d.nome} da ${s.nome}: perde ${R.nA}, il difensore perde ${R.nD}.`);
  const esito = { ok: true, perseA: { ...perseA }, perseD: { ...perseD }, conquista: false, entrate: null };
  if (uTot(d.u) === 0) {
    // il difensore è senza truppe: l'attaccante deve scegliere con occupa() quante truppe portare nel territorio
    const consigliate = {}; TIPI.forEach((t) => { consigliate[t] = R.c[t] - perseA[t]; });
    S.occupazione = { src: R.src, dst: R.dst, consigliate };
    esito.conquista = true; esito.daOccupare = true; esito.consigliate = { ...consigliate };
  }
  return esito;
}

// l'attaccante porta nel territorio conquistato le truppe scelte: almeno quelle con cui ha tirato i dadi (sopravvissute), e almeno una resta nel territorio di partenza
export function occupa(S, mov) {
  const O = S.occupazione;
  if (!O) return { ok: false, msg: "Nessun territorio da occupare." };
  const s = S.nodi[O.src];
  const m = {}; TIPI.forEach((t) => { m[t] = Math.floor(mov?.[t] || 0); });
  if (!TIPI.every((t) => m[t] >= 0 && m[t] <= s.u[t])) return { ok: false, msg: "Non hai tante truppe di quel tipo." };
  if (!TIPI.every((t) => m[t] >= O.consigliate[t])) return { ok: false, msg: "Devi portare almeno le truppe con cui hai tirato i dadi (i sopravvissuti di ogni tipo)." };
  if (uTot(m) < 1) return { ok: false, msg: "Porta almeno una truppa nel territorio conquistato." };
  if (uTot(m) > uTot(s.u) - 1) return { ok: false, msg: "Una truppa deve restare nel territorio di partenza." };
  S.occupazione = null;
  conquista(S, O.src, O.dst, m);
  return { ok: true, entrate: { ...m }, conquista: true };
}

// round completo con perdite automatiche (bot e simulatore)
export function attacca(S, src, dst, sc) {
  const r = lancia(S, src, dst, sc);
  if (!r.ok) return r;
  const a = applicaPerdite(S, perditeAuto(r.c, r.nA), perditeAuto(S.nodi[dst].u, r.nD));
  if (a.ok && a.daOccupare) Object.assign(a, occupa(S, a.consigliate));   // bot: entrano i sopravvissuti
  return { ...r, ...a };
}

function conquista(S, src, dst, entrano) {
  const s = S.nodi[src], d = S.nodi[dst], p = S.turno;
  const vittima = d.own;
  TIPI.forEach((t) => { s.u[t] -= entrano[t]; });
  d.own = p;
  d.u = { ...entrano };
  if (d.capitale) {
    d.u.f += CFG.conquistaCapitale.fanti;
    logMsg(S, `Capitale conquistata: +${CFG.conquistaCapitale.fanti} fanti gratuiti.`);
  }
  S.conquistato = true;
  logMsg(S, `${d.nome} è conquistato da ${S.giocatori[p].nome}.`);
  if (vittima !== null && territoriDi(S, vittima).length === 0) eliminaGiocatore(S, vittima);
}

function eliminaGiocatore(S, p) {
  const g = S.giocatori[p];
  g.eliminato = true;
  S.scartiTerr.push(...g.carte.splice(0));
  RISORSE.forEach((r) => { S.mercato[r] += g.risorse[r]; g.risorse[r] = 0; });
  g.pool = [];
  logMsg(S, `${g.nome} è eliminato: carte e risorse scartate.`);
}

// ---------- spostamento finale ----------
export function termina_attacco(S) { if (S.occupazione) return { ok: false, msg: "Scegli quante truppe portare nel territorio conquistato." }; S.fase = "spostamento"; return { ok: true }; }

export function sposta(S, src, dst, n) {
  const p = S.turno, s = S.nodi[src], d = S.nodi[dst];
  if (S.fase !== "spostamento") return { ok: false, msg: "Lo spostamento è l'ultimo passo dell'attacco." };
  if (!s || !d || s.own !== p || d.own !== p) return { ok: false, msg: "Scegli due tuoi territori." };
  if (!s.adj.has(dst)) return { ok: false, msg: "I territori non sono adiacenti." };
  const pool = senzaPresidio(s.u);   // almeno una truppa (di qualsiasi tipo) resta nel territorio di partenza
  const max = uTot(pool);
  n = Math.max(0, Math.min(n, max));
  if (!n) return { ok: false, msg: "Nessuna truppa da spostare." };
  const mv = { f: 0, a: 0, k: 0 };
  let left = n;
  for (const t of ["a", "k", "f"]) { while (pool[t] > 0 && left > 0) { pool[t]--; mv[t]++; left--; } }
  s.u = { f: s.u.f - mv.f, a: s.u.a - mv.a, k: s.u.k - mv.k };
  d.u.f += mv.f; d.u.a += mv.a; d.u.k += mv.k;
  logMsg(S, `${S.giocatori[p].nome} sposta ${n} truppe da ${s.nome} a ${d.nome}.`);
  return { ok: true };
}

export function saltaSpostamento(S) { if (S.fase !== "spostamento" && S.fase !== "attacco") return { ok: false }; S.fase = "fine"; return { ok: true }; }

// ---------- fine turno ----------
export function fineTurno(S) {
  const p = S.turno, g = S.giocatori[p];
  if (S.fase === "attacco") S.fase = "spostamento";
  if (S.conquistato && S.mazzoTerr.length === 0) { S.mazzoTerr = shuffle(S.scartiTerr.splice(0), S.rng); }
  if (S.conquistato && S.mazzoTerr.length) { const c = S.mazzoTerr.pop(); g.carte.push(c); logMsg(S, `${g.nome} pesca una carta territorio.`); }
  if (tot(g.risorse) > CFG.maxRisorseMano) { S.fase = "scarto"; return { ok: true, scarto: true }; }
  return concludi(S);
}

export function scarta(S, r) {
  const g = S.giocatori[S.turno];
  if (S.fase !== "scarto") return { ok: false };
  if (g.risorse[r] < 1) return { ok: false, msg: `Non hai ${r}.` };
  g.risorse[r]--; S.mercato[r]++;
  if (tot(g.risorse) <= CFG.maxRisorseMano) return concludi(S);
  return { ok: true, scarto: true };
}

function concludi(S) {
  const p = S.turno, g = S.giocatori[p];
  if (territoriDi(S, p).length === 0 && !g.eliminato) eliminaGiocatore(S, p);
  const pt = punti(S, p);
  const vivi = S.giocatori.filter((x) => !x.eliminato).length;
  if (!g.eliminato && pt >= CFG.punti && territoriDi(S, p).length >= S.minTerr) {
    S.vincitore = p; S.fase = "fine_partita"; logMsg(S, `${g.nome} vince con ${pt} punti!`); return { ok: true, vittoria: true };
  }
  if (vivi <= 1) {
    const ultimo = S.giocatori.findIndex((x) => !x.eliminato);
    S.vincitore = ultimo; S.fase = "fine_partita"; logMsg(S, `${S.giocatori[ultimo].nome} è l'unico rimasto.`); return { ok: true, vittoria: true };
  }
  let prossimo = p;
  do { prossimo = (prossimo + 1) % S.giocatori.length; if (prossimo === 0) S.giro++; } while (S.giocatori[prossimo].eliminato);
  S.turno = prossimo;
  inizioTurno(S);
  return { ok: true };
}

// ---------- statistiche ----------
export function statistiche(S, p) {
  const terr = territoriDi(S, p);
  const u = terr.reduce((acc, n) => ({ f: acc.f + n.u.f, a: acc.a + n.u.a, k: acc.k + n.u.k }), { f: 0, a: 0, k: 0 });
  return {
    territori: terr.length, armate: u.f + u.a + u.k, fanti: u.f, arcieri: u.a, catapulte: u.k,
    punti: punti(S, p), risorse: { ...S.giocatori[p].risorse }, carte: S.giocatori[p].carte.length,
    edifici: terr.reduce((acc, n) => { Object.keys(n.edifici).forEach((e) => { acc[e] = (acc[e] || 0) + 1; }); return acc; }, {}),
    fazione: CFG.fazioni[S.giocatori[p].regione], regione: S.giocatori[p].regione,
  };
}

// ---------- scambio diretto tra giocatori ----------
// dare / ricevere: { legno: n, pietra: n, ferro: n, grano: n }; q = indice dell'altro giocatore
export function scambioTra(S, q, dare, ricevere) {
  const p = S.turno, a = S.giocatori[p], b = S.giocatori[q];
  if (S.fase !== "costruzione") return { ok: false, msg: "Lo scambio tra giocatori si fa solo in fase di costruzione." };
  if (!b || q === p || b.eliminato) return { ok: false, msg: "Scegli un altro giocatore attivo." };
  const totDare = tot(dare), totRic = tot(ricevere);
  if (!totDare && !totRic) return { ok: false, msg: "Non c'è nulla da scambiare." };
  if (!RISORSE.every((r) => (a.risorse[r] || 0) >= (dare[r] || 0))) return { ok: false, msg: "Non hai abbastanza risorse da dare." };
  if (!RISORSE.every((r) => (b.risorse[r] || 0) >= (ricevere[r] || 0))) return { ok: false, msg: `${b.nome} non ha abbastanza risorse.` };
  RISORSE.forEach((r) => {
    a.risorse[r] += (ricevere[r] || 0) - (dare[r] || 0);
    b.risorse[r] += (dare[r] || 0) - (ricevere[r] || 0);
  });
  logMsg(S, `${a.nome} scambia con ${b.nome}.`);
  return { ok: true };
}
