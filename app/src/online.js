// Multigiocatore: il motore delle regole è lo stesso di sempre; ogni azione fatta da chi è di turno viene eseguita subito in locale
// e inviata al server, che la controlla e la aggiunge al log. Gli altri giocatori leggono il log e rieseguono le stesse azioni.
import * as Ereal from "./game/engine.js";
import { creaRng } from "./game/rng.js";

// indirizzo del server: ?api=... (prove in locale) oppure VITE_API al momento della compilazione
export const API = (new URLSearchParams(location.search).get("api") || import.meta.env.VITE_API || "").replace(/\/$/, "");
export const ONLINE = { attivo: false, id: null, token: null, seat: null, inVolo: [], suErrore: null };

export async function api(op, body = {}) {
  const r = await fetch(API, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op, ...body }) });
  return r.json();
}

// sessione salvata nel browser, per rientrare nella partita dopo un ricaricamento
const CHIAVE = "valsesia-online";
export const leggiSessione = () => { try { return JSON.parse(localStorage.getItem(CHIAVE)); } catch { return null; } };
export const salvaSessione = () => { try { localStorage.setItem(CHIAVE, JSON.stringify({ id: ONLINE.id, token: ONLINE.token, seat: ONLINE.seat })); } catch { /* niente */ } };
export const dimenticaSessione = () => { try { localStorage.removeItem(CHIAVE); } catch { /* niente */ } };

// invio a coda: le azioni partono una alla volta, nell'ordine in cui sono state fatte
let coda = Promise.resolve();
function invia(fn, args) {
  ONLINE.inVolo.push(fn);
  coda = coda
    .then(() => api("azione", { id: ONLINE.id, token: ONLINE.token, fn, args }))
    .then((r) => { if (!r.ok) throw new Error(r.errore || "azione rifiutata"); })
    .catch((e) => ONLINE.suErrore?.(e.message));
}
export const inviaMessaggio = (fn, args) => invia(fn, args);   // messaggi che non cambiano lo stato: _proposta, _rifiuta, _perdD

const MUTANTI = ["compra", "costruisci", "baratta", "scambiaTris", "schieraPool", "fineCostruzione", "lancia", "applicaPerdite", "occupa", "termina_attacco", "sposta", "saltaSpostamento", "fineTurno", "scarta", "scambioTra"];

// E = il motore; online le funzioni che cambiano la partita sono riservate a chi può farle e vengono inviate al server
export const E = { ...Ereal };
for (const fn of MUTANTI) {
  E[fn] = (S, ...args) => {
    if (ONLINE.attivo) {
      if (fn === "scambioTra" ? args[0] !== ONLINE.seat : S.turno !== ONLINE.seat) return { ok: false, msg: "Non è il tuo turno." };
    }
    const r = Ereal[fn](S, ...args);
    if (ONLINE.attivo && (!r || r.ok !== false)) invia(fn, args);
    return r;
  };
}

export const applicaRemota = (S, fn, args) => Ereal[fn](S, ...args);
export const nuovaPartitaOnline = (mappa, nomi, seme) => Ereal.nuovaPartita(mappa, nomi, creaRng(seme));
