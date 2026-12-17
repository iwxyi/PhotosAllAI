import { mkdtemp, readFile, rm, writeFile, mkdir, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ExifTool } from 'exiftool-vendored';
import { afterEach, describe, expect, it } from 'vitest';

import { CatalogService } from './catalog-service';
import { XmpMetadataService } from './xmp-metadata-service';

const fixtures: Array<{ root: string; catalog: CatalogService; xmp: XmpMetadataService }> = [];

afterEach(async () => {
  for (const fixture of fixtures.splice(0)) {
    await fixture.xmp.close();
    fixture.catalog.close();
    await rm(fixture.root, { recursive: true, force: true });
  }
});

async function setup() {
  const root = await mkdtemp(path.join(tmpdir(), 'photoallisai-xmp-'));
  const source = path.join(root, 'photos');
  await mkdir(source);
  const sourcePath = path.join(source, 'capture.NEF');
  await writeFile(sourcePath, Buffer.from('raw-source-must-not-change'));
  await writeFile(path.join(source, 'preview.jpg'), Buffer.from('jpeg-source-must-not-change'));
  const photo = await realpath(sourcePath);
  const database = path.join(root, 'catalog.sqlite');
  const catalog = new CatalogService(database);
  await catalog.importFolders([source]);
  const xmp = new XmpMetadataService(catalog);
  const fixture = { root, catalog, xmp, photo };
  fixtures.push(fixture);
  return fixture;
}

describe('XMP metadata synchronization', () => {
  it('writes Lightroom rating and color to a sidecar without changing the source image', async () => {
    const fixture = await setup();
    const asset = fixture.catalog.listAssets().find((item) => item.fileName === 'capture.NEF')!;
    fixture.catalog.updateMetadata({ assetIds: [asset.id], rating: 5, labelColor: 'purple' });
    const before = await readFile(fixture.photo);

    const report = await fixture.xmp.sync({ direction: 'write', assetIds: [asset.id] });

    expect(report).toMatchObject({ processed: 1, updated: 1, failed: 0 });
    expect(await readFile(fixture.photo)).toEqual(before);
    const exiftool = new ExifTool({ maxProcs: 1 });
    try {
      await expect(exiftool.read(path.join(path.dirname(fixture.photo), 'capture.xmp')))
        .resolves.toMatchObject({ Rating: 5, Label: 'Purple' });
    } finally { await exiftool.end(); }
  });

  it('skips formats that Lightroom normally writes in-place instead of creating a misleading sidecar', async () => {
    const fixture = await setup();
    const jpeg = fixture.catalog.listAssets().find((item) => item.fileName === 'preview.jpg')!;
    fixture.catalog.updateMetadata({ assetIds: [jpeg.id], rating: 3, labelColor: 'green' });
    const before = await readFile(path.join(path.dirname(fixture.photo), 'preview.jpg'));

    const report = await fixture.xmp.sync({ direction: 'write', assetIds: [jpeg.id] });

    expect(report).toMatchObject({ processed: 1, updated: 0, skipped: 1, failed: 0 });
    expect(await readFile(path.join(path.dirname(fixture.photo), 'preview.jpg'))).toEqual(before);
  });

  it('writes a RAW sidecar even when its paired JPEG is encountered first', async () => {
    const fixture = await setup();
    await writeFile(path.join(path.dirname(fixture.photo), 'capture.JPG'), 'paired-preview');
    await fixture.catalog.importFolders([path.dirname(fixture.photo)]);
    const assets = fixture.catalog.listAssets();
    const jpeg = assets.find((asset) => asset.fileName === 'capture.JPG')!;
    const raw = assets.find((asset) => asset.fileName === 'capture.NEF')!;
    fixture.catalog.updateMetadata({ assetIds: [jpeg.id], rating: 4 }, true);
    const report = await fixture.xmp.sync({ direction: 'write', assetIds: [jpeg.id, raw.id] });
    expect(report).toMatchObject({ updated: 1, skipped: 1, failed: 0 });
    expect(await readFile(path.join(path.dirname(fixture.photo), 'capture.xmp'), 'utf8')).toContain('4');
  });

  it('imports external sidecar updates into the catalog and supports folder subtrees', async () => {
    const fixture = await setup();
    const sidecar = path.join(path.dirname(fixture.photo), 'capture.xmp');
    const exiftool = new ExifTool({ maxProcs: 1 });
    try {
      await writeFile(sidecar, '<?xml version="1.0"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/"/></rdf:RDF></x:xmpmeta>');
      await exiftool.write(sidecar, { 'XMP:Rating': 4, 'XMP:Label': 'Blue' } as never, ['-overwrite_original']);
    } finally { await exiftool.end(); }
    const asset = fixture.catalog.listAssets().find((item) => item.fileName === 'capture.NEF')!;

    await expect(fixture.xmp.importChangedFile(sidecar)).resolves.toBe(1);
    expect(fixture.catalog.listAssets().find((item) => item.id === asset.id)).toMatchObject({ rating: 4, labelColor: 'blue' });
    await expect(fixture.xmp.importChangedFile(sidecar)).resolves.toBe(0);
    await expect(fixture.xmp.sync({ direction: 'read', folderIds: [fixture.catalog.listFolders()[0]!.id] }))
      .resolves.toMatchObject({ processed: 2, updated: 0, skipped: 1, failed: 0 });
    expect(fixture.catalog.listAssets().find((item) => item.id === asset.id)).toMatchObject({ rating: 4, labelColor: 'blue' });
  });
});
