// Giocatore automatico per la pagina mock e per i test: gioca un turno completo con il motore.
import * as E from "./engine.js";

export function giocaTurno(S) {
  const p = S.turno;
  let guard = 0;
  while (guard++ < 500 && S.fase !== "fine_partita") {
    if (S.fase === "scarto") {
      const r = Object.keys(S.giocatori[p].risorse).find((x) => S.giocatori[p].risorse[x] > 0);
      E.scarta(S, r);
      continue;
    }
    if (S.fase === "costruzione") {
      const g = S.giocatori[p];
      const mie = E.territoriDi(S, p);
      // edifici: prova in ordine, su territori diversi
      const ordine = ["Mercato", "Mulino", "Miniera", "Cava", "Segheria", "Villaggio", "Osteria", "Castello"];
      for (const e of ordine) {
        const t = mie.find((n) => !n.edifici[e]);
        if (t) E.costruisci(S, e, t.id);
      }
      // truppe: catapulte e arcieri quando possibile, altrimenti fanti
      for (let i = 0; i < 5; i++) {
        const t = mie[(i + S.giro) % mie.length];
        if (!t) break;
        if (!(E.compra(S, "catapulta", t.id).ok || E.compra(S, "arciere", t.id).ok || E.compra(S, "fante", t.id).ok)) break;
      }
      // tris di carte (se possibile)
      const idx = g.carte.map((_, i) => i);
      const trova = (f) => {
        for (let i = 0; i < idx.length; i++) for (let j = i + 1; j < idx.length; j++) for (let k = j + 1; k < idx.length; k++)
          if (f([g.carte[i], g.carte[j], g.carte[k]])) return [i, j, k];
        return null;
      };
      const tris = trova((c) => c.every((x) => x.tipo === c[0].tipo && x.tipo !== "jolly")) ||
                   trova((c) => new Set(c.map((x) => x.tipo)).size === 3 && !c.some((x) => x.tipo === "jolly"));
      if (tris) E.scambiaTris(S, tris);
      while (g.pool.length) {
        const it = g.pool[0];
        const t = it.vincolo ? S.nodi[it.vincolo] : E.territoriDi(S, p)[0];
        if (!t || !E.schieraPool(S, 0, t.id).ok) break;
      }
      if (g.pool.length) break;
      E.fineCostruzione(S);
      continue;
    }
    if (S.fase === "attacco") {
      for (const s of E.territoriDi(S, p)) {
        let fatto = false;
        for (const d of s.adj) {
          if (S.nodi[d].own === p) continue;
          if (!E.puoAttaccare(S, s.id)) continue;
          let r = 0;
          while (r++ < 60 && S.nodi[d].own !== p && E.puoAttaccare(S, s.id)) { if (!E.attacca(S, s.id, d, E.sceltaMassima(s.u)).ok) break; }
          fatto = true;
          break;
        }
        if (fatto) break;
      }
      E.termina_attacco(S);
      continue;
    }
    if (S.fase === "spostamento") {
      for (const s of E.territoriDi(S, p)) {
        const dst = [...s.adj].find((d) => S.nodi[d].own === p);
        if (dst && s.u.f + s.u.a + s.u.k > 1) { E.sposta(S, s.id, dst, 2); break; }
      }
      E.saltaSpostamento(S);
      continue;
    }
    if (S.fase === "fine") {
      const r = E.fineTurno(S);
      return r;
    }
    break;
  }
  return null;
}
