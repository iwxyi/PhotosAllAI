import { Worker } from 'node:worker_threads';

export type GroupFeature = { device: string; time: number } | string | null;

export function groupFeatures(features: GroupFeature[], gap: number): number[][] {
  if (gap > 0) {
    const devices = new Map<string, Array<{ index: number; time: number }>>();
    features.forEach((feature, index) => {
      if (!feature || typeof feature === 'string') return;
      const items = devices.get(feature.device) ?? [];
      items.push({ index, time: feature.time });
      devices.set(feature.device, items);
    });
    const groups: number[][] = [];
    for (const items of devices.values()) {
      items.sort((a, b) => a.time - b.time);
      let start = 0;
      for (let end = 1; end <= items.length; end++) {
        if (end < items.length && items[end]!.time - items[end - 1]!.time <= gap) continue;
        if (end - start > 1) groups.push(items.slice(start, end).map(({ index }) => index));
        start = end;
      }
    }
    return groups;
  }

  const parent = Int32Array.from(features, (_, index) => index);
  const size = new Uint32Array(features.length).fill(1);
  const find = (index: number) => {
    while (index !== parent[index]) {
      parent[index] = parent[parent[index]!]!;
      index = parent[index]!;
    }
    return index;
  };
  const join = (left: number, right: number) => {
    let a = find(left);
    let b = find(right);
    if (a === b) return;
    if (size[a]! < size[b]!) [a, b] = [b, a];
    parent[b] = a;
    size[a] = size[a]! + size[b]!;
  };
  const popcount = (value: number) => {
    value -= (value >>> 1) & 0x55555555;
    value = (value & 0x33333333) + ((value >>> 2) & 0x33333333);
    return Math.imul((value + (value >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
  };
  const seen = new Map<string, number>();
  const high = new Uint32Array(features.length);
  const low = new Uint32Array(features.length);
  const visited = new Int32Array(features.length).fill(-1);
  // Either partition guarantees a shared band for every pair within four bits.
  const partitions = Array.from({ length: 2 }, () => Array.from({ length: 5 }, () => new Map<number, number[]>()));
  features.forEach((feature, index) => {
    if (typeof feature !== 'string') return;
    const representative = seen.get(feature);
    if (representative !== undefined) { join(representative, index); return; }
    seen.set(feature, index);
    low[index] = Number.parseInt(feature.slice(8), 16);
    high[index] = Number.parseInt(feature.slice(0, 8), 16);
    const value = BigInt(`0x${feature}`);
    const candidates = partitions.map((partition, partitionIndex) => partition.map((band, bandIndex) => {
      let key = 0;
      if (partitionIndex === 0) {
        key = Number((value >> BigInt(bandIndex * 13)) & 8191n);
      } else {
        for (let bit = bandIndex; bit < 64; bit += 5) key = (key << 1) | Number((value >> BigInt(bit)) & 1n);
      }
      let bucket = band.get(key);
      if (!bucket) { bucket = []; band.set(key, bucket); }
      return bucket;
    }));
    const cost = (buckets: number[][]) => buckets.reduce((sum, bucket) => sum + bucket.length, 0);
    const cheapest = cost(candidates[0]!) <= cost(candidates[1]!) ? candidates[0]! : candidates[1]!;
    for (const bucket of cheapest) {
      for (const other of bucket) {
        if (visited[other] === index) continue;
        visited[other] = index;
        if (popcount(low[index]! ^ low[other]!) + popcount(high[index]! ^ high[other]!) <= 4) join(index, other);
      }
    }
    for (const partition of candidates) for (const bucket of partition) bucket.push(index);
  });
  const groups = new Map<number, number[]>();
  features.forEach((_, index) => {
    const root = find(index);
    if (size[root]! < 2) return;
    const group = groups.get(root) ?? [];
    group.push(index);
    groups.set(root, group);
  });
  return [...groups.values()];
}

export function groupOnWorker(features: GroupFeature[], gap: number, signal: AbortSignal): Promise<number[][]> {
  signal.throwIfAborted();
  const worker = new Worker(`
    const { parentPort, workerData } = require('node:worker_threads');
    const group = ${groupFeatures.toString()};
    parentPort.postMessage(group(workerData.features, workerData.gap));
  `, { eval: true, execArgv: [], workerData: { features, gap } });
  return new Promise((resolve, reject) => {
    const abort = () => { reject(signal.reason); void worker.terminate(); };
    signal.addEventListener('abort', abort, { once: true });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', (code) => {
      signal.removeEventListener('abort', abort);
      reject(new Error(`分组工作进程已退出（${code}）`));
    });
  });
}
