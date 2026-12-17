type Measurement = { calls: number; elapsedMs: number; cpuMs: number; maxMs: number };

const enabled = process.env.PHOTOALLISAI_WATCH_PROFILE === '1';
const measurements = new Map<string, Measurement>();

export function recordCatalogSync(label: string, elapsedMs: number, cpuMs = 0): void {
  if (!enabled) return;
  const entry = measurements.get(label) ?? { calls: 0, elapsedMs: 0, cpuMs: 0, maxMs: 0 };
  entry.calls += 1;
  entry.elapsedMs += elapsedMs;
  entry.cpuMs += cpuMs;
  entry.maxMs = Math.max(entry.maxMs, elapsedMs);
  measurements.set(label, entry);
}

export function measureCatalogSync(label: string, cpu = true): () => void {
  if (!enabled) return () => {};
  const started = performance.now();
  const usage = cpu ? process.threadCpuUsage?.() : undefined;
  return () => {
    const spent = usage ? process.threadCpuUsage?.(usage) : undefined;
    recordCatalogSync(label, performance.now() - started, spent ? (spent.user + spent.system) / 1000 : 0);
  };
}

if (enabled) Object.assign(globalThis, {
  readCatalogSyncMeasurements: (reset = false) => {
    const snapshot = Object.fromEntries([...measurements].map(([label, value]) => [label, { ...value }]));
    if (reset) measurements.clear();
    return snapshot;
  }
});
