// Test del server: due giocatori, partita con il log di azioni; il "client" ricostruisce lo stato con lo stesso motore.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import * as E from "./game/engine.js";
import { creaRng } from "./game/rng.js";
import { creaHandler } from "./handler.mjs";
import { creaStoreMemoria } from "./store-memoria.mjs";

const MAPPA = JSON.parse(readFileSync(new URL("./mappa.json", import.meta.url), "utf8"));
const h = creaHandler(creaStoreMemoria());
const chiama = async (o) => JSON.parse((await h({ body: JSON.stringify(o) })).body);

const a = await chiama({ op: "crea", nome: "Aldo" });
assert(a.ok && a.id.length === 5);
assert.equal((await chiama({ op: "avvia", id: a.id, token: a.token })).ok, false, "servono 2 giocatori");
const b = await chiama({ op: "unisci", id: a.id, nome: "Bruna" });
assert(b.ok && b.seat === 1);
assert.equal((await chiama({ op: "avvia", id: a.id, token: b.token })).ok, false, "solo l'host avvia");
assert((await chiama({ op: "avvia", id: a.id, token: a.token })).ok);
assert.equal((await chiama({ op: "unisci", id: a.id, nome: "Carlo" })).ok, false, "partita già iniziata");

let s = await chiama({ op: "stato", id: a.id, da: 0 });
assert(s.stato === "in corso" && s.nomi.join() === "Aldo,Bruna");
const S = E.nuovaPartita(MAPPA, s.nomi, creaRng(s.seme));          // stato del client
const invia = async (giocatore, fn, args) => {
  const r = await chiama({ op: "azione", id: a.id, token: giocatore.token, fn, args });
  if (r.ok && !fn.startsWith("_")) E[fn](S, ...args);                                        // il client applica la stessa azione
  return r;
};

// fuori turno: rifiutata
assert.equal((await invia(b, "fineCostruzione", [])).ok, false, "fuori turno");
assert.equal((await invia(a, "vattelapesca", [])).ok, false, "azione sconosciuta");
// turno di Aldo: attacco a un territorio bandito adiacente alla sua capitale
assert((await invia(a, "fineCostruzione", [])).ok);
const mia = E.territoriDi(S, 0)[0];
const bersaglio = [...mia.adj].find((x) => S.nodi[x].own === null);
const sc = E.sceltaMassima(mia.u);
const r1 = await invia(a, "lancia", [mia.id, bersaglio, sc]);
assert(r1.ok, JSON.stringify(r1));
const R = S.round;
assert((await invia(a, "lancia", [mia.id, bersaglio, sc])).ok === false, "round già in corso o lancio doppio");
const perdA = E.perditeAuto(R.c, R.nA), perdD = E.perditeAuto(S.nodi[bersaglio].u, R.nD);
assert.equal((await invia(a, "applicaPerdite", [perdA, { f: 9, a: 0, k: 0 }])).ok, false, "perdite del difensore non valide");
assert((await invia(a, "applicaPerdite", [perdA, perdD])).ok);
if (S.occupazione) assert((await invia(a, "occupa", [S.occupazione.consigliate])).ok);
assert((await invia(a, "termina_attacco", [])).ok);
assert((await invia(a, "saltaSpostamento", [])).ok);
assert((await invia(a, "fineTurno", [])).ok);
assert.equal(S.turno, 1);

// scambio tra giocatori: proposta, poi accettazione solo dal destinatario e solo identica
S.giocatori[0].risorse.legno += 2; // (solo locale: il server ha le sue risorse) -> uso quantità che esistono davvero
const due = { legno: 0, pietra: 0, ferro: 0, grano: 0 };
assert.equal((await invia(a, "_proposta", [1, due, due])).ok, false, "Aldo non è di turno");
assert.equal((await invia(b, "scambioTra", [1, due, due])).ok, false, "nessuna proposta");
assert((await invia(b, "_proposta", [0, due, due])).ok);
assert.equal((await invia(b, "scambioTra", [0, due, due])).ok, false, "il proponente non può accettare");

// il client che entra dopo ricostruisce lo stesso stato dal log
s = await chiama({ op: "stato", id: a.id, da: 0 });
const S2 = E.nuovaPartita(MAPPA, s.nomi, creaRng(s.seme));
for (const x of s.azioni) if (!x.fn.startsWith("_")) E[x.fn](S2, ...x.args);
const sintesi = (T) => JSON.stringify(Object.values(T.nodi).map((n) => [n.id, n.own, n.u]));
assert.equal(sintesi(S2), sintesi(S), "stato ricostruito uguale");
assert.equal(S2.turno, S.turno);
console.log("OK: test del server superati (" + s.azioni.length + " azioni nel log)");
