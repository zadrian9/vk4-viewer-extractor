import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { zipSync, unzipSync } from 'fflate';
import { parseVkFile, createDemoVk4Scan } from '../src/core/vk4Parser';
import {
  computeBearingCurve,
  computeEnclosedVolume,
  createDefaultSettings,
  processScan,
} from '../src/core/processing';
import { createDefaultQcRules, evaluateQc } from '../src/core/qc';
import { exportPly, exportXyz } from '../src/core/exporters/pointCloud';
import { exportCsv } from '../src/core/exporters/csv';
import { exportStl } from '../src/core/exporters/stl';
import { exportGlb, exportObjZip } from '../src/core/exporters/texturedMesh';
import { exportHeightTiff, exportMetadataJson } from '../src/core/exporters/images';

async function main() {
  const customSampleArg = process.argv[2];
  let scan = createDemoVk4Scan();

  if (customSampleArg) {
    const samplePath = path.resolve(customSampleArg);
    console.log('1. Reading provided sample file:', samplePath);
    const fileBuf = fs.readFileSync(samplePath);
    const arrayBuf = fileBuf.buffer.slice(
      fileBuf.byteOffset,
      fileBuf.byteOffset + fileBuf.byteLength
    );
    scan = parseVkFile(arrayBuf, path.basename(samplePath));

    // Also test .vk6 ZIP container path
    console.log('2. Verifying .vk6 ZIP container extraction...');
    const zippedVk6 = zipSync({ Vk4File: new Uint8Array(arrayBuf) });
    const vk6Buf = zippedVk6.buffer.slice(
      zippedVk6.byteOffset,
      zippedVk6.byteOffset + zippedVk6.byteLength
    );
    const vk6Scan = parseVkFile(vk6Buf, 'sample.vk6');
    assert.equal(vk6Scan.metadata.sourceFormat, 'vk6');
    assert.equal(vk6Scan.width, scan.width);
    assert.equal(vk6Scan.height, scan.height);
  } else {
    console.log('1. Using synthetic calibrated demo VK4 scan (512x384)...');
    assert.equal(scan.width, 512);
    assert.equal(scan.height, 384);
  }

  console.log('   Metadata:', {
    dims: `${scan.width}x${scan.height}`,
    title: scan.metadata.title,
    lens: scan.metadata.lensName,
    mag: `${scan.metadata.lensMag}x`,
    xUm: scan.metadata.xLengthPerPixelPm * 1e-6,
    yUm: scan.metadata.yLengthPerPixelPm * 1e-6,
  });

  // Test raw processing
  console.log('2. Testing processing pipeline...');
  const rawSettings = createDefaultSettings();
  const procRaw = processScan(scan, rawSettings);
  assert.equal(procRaw.stats.validCount, scan.width * scan.height);
  assert.ok(procRaw.stats.sz > 0, 'Expected positive height range Sz');

  // Test plane leveling + spike filter + hole fill + ROI + mm conversion
  const leveledSettings = {
    ...createDefaultSettings(),
    unit: 'mm' as const,
    zOrigin: 'mean' as const,
    leveling: 'plane' as const,
    spikeFilter: true,
    holeFill: true,
    roi: { x0: 50, y0: 50, x1: 249, y1: 249 },
    stride: 2,
  };
  const procLeveled = processScan(scan, leveledSettings);
  assert.equal(procLeveled.width, 100);
  assert.equal(procLeveled.height, 100);
  assert.equal(procLeveled.unit, 'mm');
  assert.ok(Math.abs(procLeveled.stats.mean) < 1e-4);

  // Test Exporters on downsampled scan (stride 4)
  console.log('3. Verifying exporters (PLY, XYZ, CSV, Open STL, Solid Watertight STL, TIFF)...');
  const exportSettings = { ...createDefaultSettings(), stride: 4 };
  const procExp = processScan(scan, exportSettings);
  const expW = procExp.width;
  const expH = procExp.height;

  // PLY Binary & ASCII
  const plyBin = exportPly(procExp, { binary: true, includeRgb: true, includeIntensity: true });
  assert.equal(plyBin.pointCount, expW * expH);
  assert.ok(plyBin.blob.size > expW * expH * 17);
  const plyAscii = exportPly(procExp, { binary: false, includeRgb: true, includeIntensity: false });
  const plyText = await plyAscii.blob.text();
  assert.ok(plyText.startsWith('ply\nformat ascii 1.0\n'));

  // XYZ
  const xyz = exportXyz(procExp, { includeRgb: true });
  const xyzLines = (await xyz.blob.text()).trim().split('\n');
  assert.equal(xyzLines.length, expW * expH);

  // CSV Table & Matrix
  const csvTable = exportCsv(procExp, scan.metadata, {
    layout: 'table',
    includeHeader: true,
    includeRgb: true,
    includeIntensity: true,
    precision: 4,
  });
  const csvTableLines = (await csvTable.blob.text()).trim().split('\n');
  assert.equal(csvTableLines.length, 5 + 1 + expW * expH);

  const csvMatrix = exportCsv(procExp, scan.metadata, {
    layout: 'matrix',
    includeHeader: false,
    includeRgb: false,
    includeIntensity: false,
    precision: 4,
  });
  const csvMatrixLines = (await csvMatrix.blob.text()).trim().split('\n');
  assert.equal(csvMatrixLines.length, expH);
  assert.equal(csvMatrixLines[0].split(',').length, expW);

  // Open Surface Binary STL
  const openStl = exportStl(procExp, {
    binary: true,
    solid: false,
    baseThickness: 20,
    downsample: 1,
    downsampleMethod: 'average',
    compressZip: false,
  });
  assert.equal(openStl.triangleCount, 2 * (expW - 1) * (expH - 1));
  assert.equal(openStl.blob.size, 84 + openStl.triangleCount * 50);

  // Watertight Solid Binary STL + exact directed half-edge manifold verification!
  const solidStl = exportStl(procExp, {
    binary: true,
    solid: true,
    baseThickness: 25,
    downsample: 1,
    downsampleMethod: 'average',
    compressZip: false,
  });
  const expectedPerim = 2 * (expW - 1) + 2 * (expH - 1);
  assert.equal(
    solidStl.triangleCount,
    2 * (expW - 1) * (expH - 1) + 2 * expectedPerim + expectedPerim
  );
  assert.equal(solidStl.blob.size, 84 + solidStl.triangleCount * 50);

  // Verify Plane-as-Z=0 for both 3-point and auto least-squares plane leveling
  console.log('4. Verifying plane-as-Z=0 leveling & STL downsize/compression...');
  const threePts = [
    { col: 40, row: 40 },
    { col: scan.width - 40, row: 50 },
    { col: Math.floor(scan.width / 2), row: scan.height - 40 },
  ];
  const proc3PtZero = processScan(scan, {
    ...createDefaultSettings(),
    zOrigin: 'min',
    leveling: 'three-point',
    planeAsZero: true,
    threePoints: threePts,
  });
  for (const pt of threePts) {
    const zAtPt = proc3PtZero.z[pt.row * proc3PtZero.width + pt.col];
    assert.ok(Math.abs(zAtPt) < 1e-3, `Expected 3-pt datum at Z=0, got ${zAtPt}`);
  }
  const procAutoZero = processScan(scan, {
    ...createDefaultSettings(),
    zOrigin: 'min',
    leveling: 'plane',
    planeAsZero: true,
  });
  assert.ok(Math.abs(procAutoZero.stats.mean) < 0.05, `Expected auto-plane mean ~0, got ${procAutoZero.stats.mean}`);
  assert.ok(procAutoZero.stats.min < 0 && procAutoZero.stats.max > 0, 'Expected +/- deviations around Z=0 plane');

  // Verify STL 2x downsize preserves FOV and watertightness
  const downStl = exportStl(procExp, {
    binary: true,
    solid: true,
    baseThickness: 25,
    downsample: 2,
    downsampleMethod: 'average',
    compressZip: false,
  });
  assert.ok(downStl.triangleCount < solidStl.triangleCount * 0.35, 'Expected ~75% triangle reduction on 2x downsize');
  assert.equal(downStl.blob.size, 84 + downStl.triangleCount * 50);

  // Verify STL ZIP compression
  const zipStl = exportStl(
    procExp,
    {
      binary: true,
      solid: true,
      baseThickness: 25,
      downsample: 1,
      downsampleMethod: 'average',
      compressZip: true,
    },
    'sample'
  );
  assert.equal(zipStl.ext, 'stl.zip');
  assert.ok(zipStl.blob.size < solidStl.blob.size, 'Expected compressed .stl.zip to be smaller than raw .stl');
  const zipBytes = new Uint8Array(await zipStl.blob.arrayBuffer());
  assert.equal(zipBytes[0], 0x50);
  assert.equal(zipBytes[1], 0x4b);
  const unzipped = unzipSync(zipBytes);
  assert.equal(unzipped['sample.stl'].byteLength, solidStl.blob.size);

  // Verify every directed half-edge has an exact opposite half-edge (0 boundary edges, manifold!)
  const stlBuf = await solidStl.blob.arrayBuffer();
  const stlView = new DataView(stlBuf);
  const triCount = stlView.getUint32(80, true);
  assert.equal(triCount, solidStl.triangleCount);

  const edgeCounts = new Map<string, number>();
  const keyPt = (off: number) =>
    `${stlView.getFloat32(off, true).toFixed(4)},${stlView.getFloat32(off + 4, true).toFixed(4)},${stlView.getFloat32(off + 8, true).toFixed(4)}`;

  for (let t = 0; t < triCount; t++) {
    const base = 84 + t * 50;
    const a = keyPt(base + 12);
    const b = keyPt(base + 24);
    const c = keyPt(base + 36);
    for (const [u, v] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      const ek = `${u}->${v}`;
      edgeCounts.set(ek, (edgeCounts.get(ek) ?? 0) + 1);
    }
  }

  let unmatchedHalfEdges = 0;
  let nonManifoldEdges = 0;
  for (const [ek, count] of edgeCounts.entries()) {
    if (count !== 1) nonManifoldEdges++;
    const [u, v] = ek.split('->');
    if (edgeCounts.get(`${v}->${u}`) !== 1) unmatchedHalfEdges++;
  }
  console.log(
    `   Solid STL manifold check: ${triCount} tris, ${edgeCounts.size} half-edges, unmatched=${unmatchedHalfEdges}, nonManifold=${nonManifoldEdges}`
  );
  assert.equal(nonManifoldEdges, 0, 'Solid STL has duplicate directed edges');
  assert.equal(unmatchedHalfEdges, 0, 'Solid STL is not watertight!');

  // 16-bit & 32-bit TIFF + Metadata JSON + Tilt + Gaussian + Histogram + GLB & OBJ.ZIP
  console.log('5. Verifying TIFF, tilt readout, Gaussian filters, histogram, GLB & OBJ.ZIP...');
  const tif16 = exportHeightTiff(procExp, 16);
  const tif32 = exportHeightTiff(procExp, 32);
  assert.equal(tif16.size, 8 + expW * expH * 2 + 2 + 10 * 12 + 4);
  assert.equal(tif32.size, 8 + expW * expH * 4 + 2 + 10 * 12 + 4);
  const metaJson = JSON.parse(await exportMetadataJson(scan, procExp).text());
  assert.equal(metaJson.source.fileName, scan.metadata.fileName);

  assert.ok(procAutoZero.appliedTilt !== null);
  assert.ok(Number.isFinite(procAutoZero.appliedTilt.xDeg));
  assert.equal(procAutoZero.histogram.length, 48);
  assert.ok(procAutoZero.histogram.some((v) => v === 1));

  const procLowpass = processScan(scan, {
    ...createDefaultSettings(),
    stride: 4,
    gaussianFilter: 'lowpass',
    gaussianSigmaPx: 2.5,
  });
  const procHighpass = processScan(scan, {
    ...createDefaultSettings(),
    stride: 4,
    gaussianFilter: 'highpass',
    gaussianSigmaPx: 2.5,
  });
  assert.ok(procLowpass.stats.sq <= procRaw.stats.sq);
  assert.ok(procHighpass.stats.sz < procRaw.stats.sz);

  const glbRes = await exportGlb(
    procExp,
    {
      format: 'glb',
      downsample: 1,
      downsampleMethod: 'average',
      textureSource: 'rgb',
      matchViewportContrast: true,
    },
    'turbo',
    scan.nativeHeightLut
  );
  const glbBuf = await glbRes.blob.arrayBuffer();
  const glbView = new DataView(glbBuf);
  assert.equal(glbView.getUint32(0, true), 0x46546c67, 'Invalid GLB magic');
  assert.equal(glbView.getUint32(4, true), 2, 'Invalid GLB version');
  assert.equal(glbView.getUint32(8, true), glbBuf.byteLength, 'GLB byteLength mismatch');
  assert.equal(glbBuf.byteLength % 4, 0, 'GLB must be 4-byte aligned');

  const objZipRes = await exportObjZip(
    procExp,
    {
      format: 'obj-zip',
      downsample: 1,
      downsampleMethod: 'average',
      textureSource: 'height',
      matchViewportContrast: true,
    },
    'turbo',
    scan.nativeHeightLut,
    'sample'
  );
  const objZipFiles = unzipSync(new Uint8Array(await objZipRes.blob.arrayBuffer()));
  assert.ok('sample.obj' in objZipFiles && 'sample.mtl' in objZipFiles && 'sample_tex.png' in objZipFiles);

  // Verify ISO 25178 parameters, Bearing Curve, Enclosed Volume & QC evaluation
  console.log('6. Verifying ISO 25178 (Sp/Sv/Ssk/Sku/Sdr), Bearing Curve, Volume & QC...');
  assert.ok(procRaw.stats.sp > 0 && procRaw.stats.sv > 0);
  assert.ok(Number.isFinite(procRaw.stats.ssk) && procRaw.stats.sku > 0);
  assert.ok(procRaw.stats.sdr >= 0);

  const bc = computeBearingCurve(procRaw.z, procRaw.stats);
  assert.equal(bc.points.length, 51);
  for (let i = 1; i < bc.points.length; i++) {
    assert.ok(
      bc.points[i].height <= bc.points[i - 1].height + 1e-6,
      'Bearing curve must be monotonically non-increasing'
    );
  }

  // Analytical box volume test: 10x10 region with height = 5 -> Volume = 10*10*5 = 500
  const syntheticBox = {
    ...procExp,
    width: 20,
    height: 20,
    xStep: 1,
    yStep: 1,
    z: new Float32Array(400).fill(5),
  };
  const vol = computeEnclosedVolume(
    syntheticBox,
    [
      { col: 2, row: 2 },
      { col: 12, row: 2 },
      { col: 12, row: 12 },
      { col: 2, row: 12 },
    ],
    'zero'
  );
  assert.equal(vol.pixelCount, 100);
  assert.ok(Math.abs(vol.projectedArea - 100) < 1e-6);
  assert.ok(Math.abs(vol.positiveVol - 500) < 1e-4);

  const rules = createDefaultQcRules().map((r) =>
    r.metric === 'sz' ? { ...r, enabled: true, min: 10, max: 1000 } : r
  );
  assert.equal(evaluateQc(procRaw.stats, rules).overall, 'pass');
  const failRules = createDefaultQcRules().map((r) =>
    r.metric === 'sz' ? { ...r, enabled: true, min: 0, max: 1 } : r
  );
  assert.equal(evaluateQc(procRaw.stats, failRules).overall, 'fail');

  console.log('ALL VERIFICATION CHECKS PASSED!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
