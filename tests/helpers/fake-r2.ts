// Minimal in-memory R2 stand-in covering the calls the app makes.
type Obj = { key: string; body: Uint8Array; contentType?: string; customMetadata?: Record<string, string> };

export function fakeR2() {
  const store = new Map<string, Obj>();
  const bucket = {
    store,
    async put(key: string, body: ArrayBuffer | string, opts?: { httpMetadata?: { contentType?: string }; customMetadata?: Record<string, string> }) {
      const bytes = typeof body === "string" ? new TextEncoder().encode(body) : new Uint8Array(body);
      store.set(key, { key, body: bytes, contentType: opts?.httpMetadata?.contentType, customMetadata: opts?.customMetadata });
      return { key };
    },
    async get(key: string) {
      const o = store.get(key);
      if (!o) return null;
      return {
        body: new Blob([o.body as BlobPart]).stream(),
        httpMetadata: { contentType: o.contentType },
        arrayBuffer: async () => o.body.slice().buffer,
        text: async () => new TextDecoder().decode(o.body),
        json: async () => JSON.parse(new TextDecoder().decode(o.body)),
      };
    },
    async head(key: string) {
      return store.has(key) ? { key } : null;
    },
    async delete(keys: string | string[]) {
      for (const k of Array.isArray(keys) ? keys : [keys]) store.delete(k);
    },
    async list({ prefix = "" }: { prefix?: string } = {}) {
      const objects = [...store.values()].filter((o) => o.key.startsWith(prefix)).sort((a, b) => a.key.localeCompare(b.key)).map((o) => ({ key: o.key, customMetadata: o.customMetadata }));
      return { objects, truncated: false };
    },
  };
  return bucket as unknown as R2Bucket & { store: Map<string, Obj> };
}
