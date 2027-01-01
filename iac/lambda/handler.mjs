// Logica del multigiocatore. Lo stato della partita non è salvato: si salva solo l'elenco delle azioni (log) e il seme casuale.
// Il motore delle regole è deterministico, quindi server e client ricostruiscono lo stesso stato rigiocando il log.
import { readFileSync } from "node:fs";
import { randomUUID, randomInt } from "node:crypto";
import * as E from "./game/engine.js";
import { creaRng } from "./game/rng.js";
import { CFG } from "./game/config.js";

const MAPPA = JSON.parse(readFileSync(new URL("./mappa.json", import.meta.url), "utf8"));
const TURNO = new Set(["compra", "costruisci", "baratta", "scambiaTris", "schieraPool", "fineCostruzione", "lancia", "applicaPerdite", "occupa", "termina_attacco", "sposta", "saltaSpostamento", "fineTurno", "scarta"]);
const SPECIALI = new Set(["_proposta", "_rifiuta", "_perdD", "scambioTra"]);
const TTL = 7 * 24 * 3600;
const ALFABETO = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const pulisciNome = (n, def) => String(n ?? "").trim().slice(0, 18) || def;
const uguali = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const somma = (o) => E.TIPI.reduce((x, t) => x + (o[t] || 0), 0);
const oggettoTruppe = (o) => o && typeof o === "object" && E.TIPI.every((t) => Number.isInteger(o[t]) && o[t] >= 0 && o[t] <= 999);
const oggettoRisorse = (o) => o && typeof o === "object" && E.RISORSE.every((r) => Number.isInteger(o[r]) && o[r] >= 0 && o[r] <= 999);
const ora = () => Math.floor(Date.now() / 1000);

export function creaHandler(store) {
  const cache = new Map();   // id -> { S, n, pend, seme }: stato ricostruito, riutilizzato finché il contenitore Lambda resta caldo

  async function ricostruisci(id, meta) {
    let c = cache.get(id);
    if (!c || c.seme !== meta.seme) {
      c = { S: E.nuovaPartita(MAPPA, meta.giocatori.map((g) => g.nome), creaRng(meta.seme)), n: 0, pend: {}, seme: meta.seme };
      cache.set(id, c);
    }
    const nuove = await store.azioni(id, c.n);
    for (const a of nuove) {
      if (a.n !== c.n) { cache.delete(id); return ricostruisci(id, meta); }   // buco nel log: ripartire da zero
      applica(c, a.fn, a.args);
      c.n++;
    }
    return c;
  }

  // applica un'azione già validata (o letta dal log)
  function applica(c, fn, args) {
    const S = c.S;
    if (fn === "_proposta") { c.pend.proposta = { q: args[0], dare: args[1], ric: args[2], turno: S.turno }; return; }
    if (fn === "_rifiuta") { delete c.pend.proposta; return; }
    if (fn === "_perdD") { c.pend.perdD = args[0]; return; }
    E[fn](S, ...args);
    if (fn === "scambioTra") delete c.pend.proposta;
    if (fn === "applicaPerdite" || fn === "lancia") delete c.pend.perdD;
  }

  // controlli di autorizzazione: chi può fare cosa e quando
  function valida(c, seat, fn, args) {
    const S = c.S;
    if (!Array.isArray(args) || JSON.stringify(args).length > 2000) return "Argomenti non validi.";
    if (S.vincitore !== null && S.fase === "fine_partita") return "La partita è finita.";
    if (TURNO.has(fn)) {
      if (seat !== S.turno) return "Non è il tuo turno.";
      if (fn === "applicaPerdite") {
        const R = S.round;
        if (!R) return "Nessun round da concludere.";
        if (!oggettoTruppe(args[0]) || !oggettoTruppe(args[1])) return "Perdite non valide.";
        const d = S.nodi[R.dst];
        const attesa = d.own === null || R.nD === 0 ? E.perditeAuto(d.u, R.nD) : c.pend.perdD;   // banditi: perdite automatiche; giocatore: deve aver scelto lui
        if (!attesa) return "Il difensore non ha ancora scelto le sue perdite.";
        if (!uguali(E.TIPI.map((t) => attesa[t] || 0), E.TIPI.map((t) => args[1][t] || 0))) return "Le perdite del difensore non coincidono con la sua scelta.";
      }
      return null;
    }
    if (fn === "_proposta") {
      if (seat !== S.turno || S.fase !== "costruzione") return "Puoi proporre scambi solo nella tua fase di costruzione.";
      const [q, dare, ric] = args;
      if (!Number.isInteger(q) || q === seat || !S.giocatori[q] || S.giocatori[q].eliminato) return "Giocatore non valido.";
      if (!oggettoRisorse(dare) || !oggettoRisorse(ric)) return "Scambio non valido.";
      return null;
    }
    if (fn === "_rifiuta") {
      const p = c.pend.proposta;
      return p && p.turno === S.turno && (p.q === seat || seat === S.turno) ? null : "Nessuna proposta da rifiutare.";   // la rifiuta il destinatario o la ritira chi l'ha fatta
    }
    if (fn === "scambioTra") {
      const p = c.pend.proposta;
      if (!p || p.turno !== S.turno) return "Nessuna proposta di scambio.";
      if (seat !== p.q || !uguali(args, [p.q, p.dare, p.ric])) return "Lo scambio non coincide con la proposta.";
      return null;
    }
    if (fn === "_perdD") {
      const R = S.round;
      if (!R) return "Nessun round in corso.";
      const d = S.nodi[R.dst];
      if (d.own !== seat) return "Non sei tu il difensore.";
      const p = args[0];
      if (!oggettoTruppe(p) || somma(p) !== R.nD || !E.TIPI.every((t) => p[t] <= d.u[t])) return "Perdite non valide.";
      return null;
    }
    return "Azione sconosciuta.";
  }

  const seatDi = (meta, token) => meta.giocatori.findIndex((g) => g.token === token);

  const ops = {
    async crea({ nome }) {
      for (let i = 0; i < 6; i++) {
        const id = Array.from({ length: 5 }, () => ALFABETO[randomInt(ALFABETO.length)]).join("");
        const token = randomUUID();
        const meta = { id, k: "meta", stato: "lobby", seme: randomInt(1, 2 ** 31 - 1), giocatori: [{ nome: pulisciNome(nome, "Giocatore 1"), token }], v: 0, ttl: ora() + TTL };
        try { await store.creaMeta(meta); } catch { continue; }
        return { ok: true, id, token, seat: 0 };
      }
      return { ok: false, errore: "Impossibile creare la partita, riprova." };
    },
    async unisci({ id, nome }) {
      for (let i = 0; i < 3; i++) {
        const meta = await store.getMeta(id);
        if (!meta) return { ok: false, errore: "Partita non trovata." };
        if (meta.stato !== "lobby") return { ok: false, errore: "La partita è già iniziata." };
        if (meta.giocatori.length >= CFG.giocatoriMax) return { ok: false, errore: "La partita è piena." };
        const token = randomUUID();
        const nuovo = { ...meta, giocatori: [...meta.giocatori, { nome: pulisciNome(nome, `Giocatore ${meta.giocatori.length + 1}`), token }], v: meta.v + 1, ttl: ora() + TTL };
        try { await store.setMeta(nuovo, meta.v); } catch { continue; }
        return { ok: true, token, seat: meta.giocatori.length };
      }
      return { ok: false, errore: "Troppe richieste insieme, riprova." };
    },
    async avvia({ id, token }) {
      const meta = await store.getMeta(id);
      if (!meta) return { ok: false, errore: "Partita non trovata." };
      if (seatDi(meta, token) !== 0) return { ok: false, errore: "Solo chi ha creato la partita può avviarla." };
      if (meta.stato !== "lobby") return { ok: true };
      if (meta.giocatori.length < CFG.giocatoriMin) return { ok: false, errore: `Servono almeno ${CFG.giocatoriMin} giocatori.` };
      try { await store.setMeta({ ...meta, stato: "in corso", v: meta.v + 1 }, meta.v); } catch { return { ok: false, errore: "Riprova." }; }
      return { ok: true };
    },
    async stato({ id, da }) {
      const meta = await store.getMeta(id);
      if (!meta) return { ok: false, errore: "Partita non trovata." };
      const r = { ok: true, stato: meta.stato, nomi: meta.giocatori.map((g) => g.nome) };
      if (meta.stato === "in corso") {
        r.seme = meta.seme;
        r.azioni = (await store.azioni(id, Math.max(0, Number(da) || 0))).map((a) => ({ n: a.n, seat: a.seat, fn: a.fn, args: a.args }));
      }
      return r;
    },
    async azione({ id, token, fn, args }) {
      const meta = await store.getMeta(id);
      if (!meta) return { ok: false, errore: "Partita non trovata." };
      if (meta.stato !== "in corso") return { ok: false, errore: "La partita non è iniziata." };
      const seat = seatDi(meta, token);
      if (seat < 0) return { ok: false, errore: "Non fai parte di questa partita." };
      if (typeof fn !== "string" || !(TURNO.has(fn) || SPECIALI.has(fn))) return { ok: false, errore: "Azione sconosciuta." };
      const c = await ricostruisci(id, meta);
      const err = valida(c, seat, fn, args);
      if (err) return { ok: false, errore: err };
      if (!fn.startsWith("_")) {
        const r = E[fn](c.S, ...args);
        if (r && r.ok === false) { cache.delete(id); return { ok: false, errore: r.msg || "Azione non valida." }; }
        if (fn === "scambioTra") delete c.pend.proposta;
        if (fn === "applicaPerdite" || fn === "lancia") delete c.pend.perdD;
      } else {
        applica(c, fn, args);
      }
      try { await store.aggiungiAzione({ id, k: "", n: c.n, seat, fn, args, ttl: ora() + TTL }); }
      catch { cache.delete(id); return { ok: false, errore: "Conflitto: stato non aggiornato, riprova." }; }
      c.n++;
      return { ok: true, n: c.n };
    },
  };

  // gestore per Lambda (Function URL): riceve un POST con un JSON { op, ... }
  return async (event) => {
    let body;
    try {
      const testo = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : event.body || "";
      if (testo.length > 20000) throw new Error("troppo grande");
      body = JSON.parse(testo);
    } catch { return { statusCode: 400, headers: { "content-type": "application/json" }, body: JSON.stringify({ ok: false, errore: "Richiesta non valida." }) }; }
    const op = ops[body?.op];
    let out;
    if (!op || body.op === "constructor") out = { ok: false, errore: "Operazione sconosciuta." };
    else { try { out = await op(body); } catch (e) { console.error(e); out = { ok: false, errore: "Errore del server." }; } }
    return { statusCode: 200, headers: { "content-type": "application/json" }, body: JSON.stringify(out) };
  };
}
