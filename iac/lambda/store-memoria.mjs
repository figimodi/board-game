// Archivio in memoria: per i test e per provare il multigiocatore in locale senza AWS.
export function creaStoreMemoria() {
  const metas = new Map(), azioni = new Map();
  return {
    async getMeta(id) { return metas.get(id) ? structuredClone(metas.get(id)) : null; },
    async creaMeta(m) { if (metas.has(m.id)) throw new Error("esiste"); metas.set(m.id, structuredClone(m)); },
    async setMeta(m, vAtteso) { if (!metas.has(m.id) || metas.get(m.id).v !== vAtteso) throw new Error("conflitto"); metas.set(m.id, structuredClone(m)); },
    async azioni(id, da) { return (azioni.get(id) || []).filter((a) => a.n >= da).map((a) => structuredClone(a)); },
    async aggiungiAzione(a) {
      const l = azioni.get(a.id) || []; if (l.length !== a.n) throw new Error("conflitto");
      l.push(structuredClone(a)); azioni.set(a.id, l);
    },
  };
}
