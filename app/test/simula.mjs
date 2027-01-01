import { readFileSync } from "node:fs";
import * as E from "../src/game/engine.js";
import { CFG } from "../src/game/config.js";

const mappa = JSON.parse(readFileSync("public/data/mappa.json", "utf8"));
let seed = Number(process.argv[2] || 1);
const rng = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const N = Number(process.argv[3] || 4);
const partite = Number(process.argv[4] || 200);

const motivi = {};
let vittorie = Array(N).fill(0), pari = 0, errori = 0, giriTot = 0, vinte = 0;
for (let k = 0; k < partite; k++) {
  const S = E.nuovaPartita(mappa, Array.from({ length: N }, (_, i) => "G" + (i + 1)), rng);
  let passi = 0;
  while (!S.vincitore && S.vincitore !== 0 && passi < 20000 && S.giro <= 60) {
    passi++;
    const p = S.turno;
    if (S.fase === "fine_partita") break;
    if (S.fase === "scarto") { const r = Object.keys(S.giocatori[p].risorse).find((x) => S.giocatori[p].risorse[x] > 0); E.scarta(S, r); continue; }
    if (S.fase === "costruzione") {
      for (let i = 0; i < 6; i++) {
        const mie = E.territoriDi(S, p);
        if (!mie.length) break;
        const t = mie[Math.floor(rng() * mie.length)].id;
        const ordine = ["Mercato", "Mulino", "Miniera", "Cava", "Segheria", "Osteria", "Castello", "Villaggio"];
        const e = ordine.find((x) => E.costruisci(S, x, t).ok);
        if (!e) break;
      }
      for (let i = 0; i < 4; i++) { const mie = E.territoriDi(S, p); const t = mie[Math.floor(rng() * mie.length)]?.id; if (!t || !E.compra(S, "fante", t).ok) break; }
      // tris
      const g = S.giocatori[p];
      const idx = g.carte.map((_, i) => i);
      const trova = (f) => { for (let i = 0; i < idx.length; i++) for (let j = i + 1; j < idx.length; j++) for (let l = j + 1; l < idx.length; l++) if (f([i,j,l].map(x=>g.carte[x]))) return [i,j,l]; return null; };
      const tris = trova((c) => c.every((x) => x.tipo === c[0].tipo && x.tipo !== "jolly")) || trova((c) => new Set(c.map((x) => x.tipo)).size === 3 && !c.some((x) => x.tipo === "jolly"));
      if (tris) { const r = E.scambiaTris(S, tris); if (!r.ok) errori++; while (g.pool.length) { const t = E.territoriDi(S, p)[0]; if (!t) { motivi.nessunTerr = (motivi.nessunTerr||0)+1; errori++; break; } const it = g.pool[0]; const dest = it.vincolo ? S.nodi[it.vincolo] : t; const rr = E.schieraPool(S, 0, dest.id); if (!rr.ok) { motivi[rr.msg] = (motivi[rr.msg]||0)+1; errori++; break; } } }
      E.fineCostruzione(S);
    }
    if (S.fase === "attacco") {
      for (let i = 0; i < 6; i++) {
        const mie = E.territoriDi(S, p);
        let fatto = false;
        for (const s of mie) {
          for (const d of s.adj) {
            const dn = S.nodi[d];
            if (dn.own === p) continue;
            if (!E.puoAttaccare(S, s.id)) continue;
            let r = 0;
            while (r++ < 50 && S.nodi[d].own !== p && E.puoAttaccare(S, s.id)) { const x = E.attacca(S, s.id, d, E.sceltaMassima(s.u)); if (!x.ok) { errori++; motivi[x.msg] = (motivi[x.msg]||0)+1; break; } }
            fatto = true; break;
          }
          if (fatto) break;
        }
        if (!fatto) break;
      }
      E.termina_attacco(S);
    }
    if (S.fase === "spostamento") {
      const mie = E.territoriDi(S, p);
      for (const s of mie) { const dst = [...s.adj].find((d) => S.nodi[d].own === p); if (dst && s.u.f + s.u.a + s.u.k > 1) { E.sposta(S, s.id, dst, 1 + Math.floor(rng()*2)); break; } }
      E.saltaSpostamento(S);
    }
    if (S.fase === "fine") { const r = E.fineTurno(S); if (!r.ok) errori++; }
    // invarianti: nessun territorio posseduto senza truppe, nessun conteggio negativo
    Object.values(S.nodi).forEach((n) => { if (n.own !== null && n.u.f + n.u.a + n.u.k < 1) errori++; if (n.u.f < 0 || n.u.a < 0 || n.u.k < 0) errori++; });
  }
  giriTot += S.giro;
  if (S.vincitore !== null && S.vincitore >= 0 && S.fase === "fine_partita") { vittorie[S.vincitore]++; vinte++; } else pari++;
}
console.log(`partite ${partite}, con vincitore ${vinte}, parità ${pari}, giro medio ${(giriTot / partite).toFixed(1)}`);
console.log("vittorie per seggio:", vittorie.map((v, i) => `G${i + 1}=${v}`).join(" "));
console.log("errori di coerenza:", errori, motivi);
