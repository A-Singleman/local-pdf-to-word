import { build } from './node_modules/esbuild/lib/main.js';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
delete process.env.NODE_PATH;
const read = name => readFile(name, 'utf8');
const json = async name => JSON.parse(await read(name));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const lock = (await json('package-lock.json')).packages;
const pkg = await json('package.json');
const modules = 'node_modules/';
const pdf = modules + 'pdfjs-dist/';
const ocr = modules + 'tesseract.js/';
const workerPackages = await json('licenses/worker.json');
const coreDeps = await json('licenses/core.json');
const bundled = ['pdfjs-dist', 'docx', 'tesseract.js', 'tesseract.js-core',
  '@tesseract.js-data/eng', '@tesseract.js-data/chi_sim', 'fflate', 'nanoid', 'pako'];
for (const name of [...bundled, 'esbuild']) {
  const file = modules + name;
  assert.equal((await json(file + '/package.json')).version, lock[file].version, name);
}
const { outputFiles, metafile } = await build({
  entryPoints: ['app.js'], bundle: true, minify: true, format: 'esm', target: ['es2022'],
  metafile: true, platform: 'browser', write: false, legalComments: 'inline',
});
for (const path of Object.keys(metafile.inputs)) {
  assert(!path.startsWith('..') && !path.startsWith('/') && !path.includes(':'));
  if (path.includes(modules)) assert(bundled.some(name => path.startsWith(modules + name + '/')), path);
}
const notices = [
  'Local PDF to Word ' + pkg.version + ' | A_Singleman\nThird-party components retain their own licenses. Original program code: Apache-2.0.\n' +
  'Assembled, minified and embedded for local operation. PDF.js copyright 2024 Mozilla Foundation.\n' +
  'This software is based in part on the work of the Independent JPEG Group.\n' +
  'Tesseract.js and Tesseract.js Core 7.0.0 (Apache-2.0). Includes upstream modified Tesseract.\n' +
  'Core build inputs listed conservatively. See https://github.com/naptha/tesseract.js-core/tree/v7.0.0/third_party\n' +
  'OCR: chi_sim and eng, integerized tessdata_best (4.0.0_best_int), Apache-2.0.\n' +
  'https://github.com/naptha/tessdata and https://github.com/tesseract-ocr/tessdata_best\n' +
  'The @tesseract.js-data packages declare MIT. Only the model bytes are embedded.\n' +
  bundled.map(n => n + ' ' + lock[modules + n].version + ' — ' + lock[modules + n].license).join('\n')
];
async function notice(path, label = path.replace(/^node_modules\//, '')) {
  const text = (await read(path)).trim();
  assert(text.length > 100, path);
  notices.push(label + '\n\n' + text);
}
for (const path of ['pdfjs-dist/LICENSE', 'docx/LICENSE','fflate/LICENSE','nanoid/LICENSE','pako/LICENSE',
  'tesseract.js/LICENSE.md','tesseract.js/dist/worker.min.js.LICENSE.txt','tesseract.js-core/LICENSE']) {
  await notice(modules + path);
}
const zlib = (await read(modules + 'pako/lib/zlib/inflate.js')).split('\n').filter(x => x.startsWith('//')).slice(0,18);
assert(zlib.join('').includes('source distribution'));
notices.push('pako/lib/zlib — zlib notice\n' + zlib.join('\n'));
await notice('licenses/upstream/tessdata.txt', 'OCR language data');
await notice('licenses/upstream/emscripten.txt', 'Emscripten 4.0.15 — Tesseract.js Core toolchain');
const pinned = await json('licenses/checksums.json');
for (const [path, digest] of Object.entries(pinned)) assert.equal(sha(await readFile('licenses/'+path)),digest,path);
const workerSources = (await json(ocr + 'dist/worker.min.js.map')).sources
  .filter(s => s.includes('/node_modules/')).map(s => s.split('/node_modules/')[1].split('/')[0]);
assert.deepEqual([...new Set(workerSources)].sort(), workerPackages.filter(p => p.name !== 'webpack').map(p => p.name).sort());
for (const item of workerPackages) {
  await notice('licenses/upstream/worker-' + item.name + '.txt', 'Worker / ' + item.name + ' ' + item.version);
}
const coreLicenses = {giflib:'MIT',leptonica:'BSD-2-Clause',libjpeg:'IJG',libpng:'libpng-2.0',
  libtiff:'libtiff',libwebp:'BSD-3-Clause',openlibm:'Mixed BSD, ISC, MIT and FDLIBM (see upstream file)',
  tesseract:'Apache-2.0',zlib:'Zlib'};
for (const {path, sha: commit} of coreDeps) {
  await notice('licenses/upstream/dep-' + path.split('/')[1] + '.txt', 'Core / ' + path + ' @ ' + commit);
}

const resources = [];
async function embed(file, name, owner, compress = false) {
  const bytes = await readFile(file);
  const data = compress ? gzipSync(bytes, { level: 9 }) : bytes;
  resources.push({ name, owner, sha256:sha(data), sourceSha256:sha(bytes), bytes:data.length });
  return data.toString('base64');
}
const assets = {}, models = {};
for (const directory of ['cmaps','standard_fonts','wasm']) {
  for (const name of (await readdir(pdf + directory)).sort()) {
    const path = directory + '/' + name;
    if (name.startsWith('LICENSE')) await notice(pdf + path);
    if (/\.(bcmap|pfb|ttf|wasm)$/.test(name)) assets[path] = await embed(pdf + path, path, 'pdfjs-dist');
  }
}
assert.equal(Object.keys(assets).length, 185);
for (const code of ['chi_sim','eng']) {
  const name = '@tesseract.js-data/' + code;
  models[code] = await embed(modules + name + '/4.0.0_best_int/' + code + '.traineddata.gz', code, name);
}
models.worker = await embed(ocr + 'dist/worker.min.js','worker','tesseract.js');
models.core = await embed(modules + 'tesseract.js-core/tesseract-core-lstm.wasm.js','core','tesseract.js-core', true);
const worker = await embed(pdf + 'build/pdf.worker.min.mjs','pdf-worker','pdfjs-dist');
const licenseText = notices.join('\n\n----------\n\n') + '\n';
const projectLicense = await read('LICENSE');
const projectNotice = await read('NOTICE');
assert.equal(pkg.license, 'Apache-2.0');
assert.equal(lock[''].license, pkg.license);
assert.equal(sha(projectLicense), pinned['Apache-2.0.reference.txt']);
const safe = script => script.replace(/<\/script/gi, '<\\/script');
const css = await read('style.css');
const html = (await read('index.html'))
  .replace('/* APP_CSS */', () => css)
  .replace('/* PDF_WORKER */', () => worker)
  .replace('/* PDF_ASSETS */', () => JSON.stringify(assets))
  .replace('/* OCR_ASSETS */', () => JSON.stringify(models))
  .replace('/* APP_JS */', () => safe(outputFiles[0].text))
  .replace('<!-- THIRD_PARTY_NOTICES -->', () => [
    ['project-license', projectLicense], ['project-notice', projectNotice], ['license-notices', licenseText]
  ].map(([id, value]) => `<script type="text/plain" id="${id}">${safe(value)}</script>`).join('\n'));
const folder = 'dist/site/tools/pdf-to-word';
await mkdir(folder,{recursive:true});
const files = {
  [folder + '/index.html']: html.replace('EDITION_PLACEHOLDER','web'),
  'dist/Local-PDF-to-Word.html': html.replace('EDITION_PLACEHOLDER','offline'),
  'dist/LICENSE': projectLicense, 'dist/NOTICE': projectNotice,
  'dist/THIRD-PARTY-NOTICES.txt': licenseText
};
const licenses = name => [{license:{name}}];
const components = Object.entries(lock).filter(([path]) => path).map(([path, item]) => {
  const name = path.slice(modules.length);
  return {
    type:'library', 'bom-ref':path, name, version:item.version,
    purl:'pkg:npm/' + name.replace('@','%40') + '@' + item.version, licenses:licenses(item.license),
    hashes:[{alg:'SHA-512',content:Buffer.from(item.integrity.split('-')[1],'base64').toString('hex')}],
    properties:[{name:'distribution',value:bundled.includes(name) ? 'embedded code or data' : 'installation graph only'}]
  };
});
for (const item of workerPackages) components.push({type:'library','bom-ref':'worker/'+item.name,
  group:'prebuilt-worker',name:item.name,version:item.version,licenses:licenses(item.license)});
components.push({type:'library','bom-ref':'core/emscripten',name:'Emscripten',version:'4.0.15',licenses:licenses('MIT OR NCSA')});
for (const item of coreDeps) components.push({type:'library','bom-ref':item.path,
  group:'upstream-core-build-input',name:item.path.split('/')[1],version:item.sha,licenses:licenses(coreLicenses[item.path.split('/')[1]])});
for (const item of resources) components.push({type:'file',name:item.name,'bom-ref':'resource/'+item.name,
  licenses:licenses(item.name.startsWith('cmaps/') ? 'Adobe CMap terms' :
    item.name.includes('Liberation') ? 'OFL-1.1' : item.name.includes('Foxit') ? 'BSD-3-Clause' :
    item.name.startsWith('wasm/') ? 'See PDF.js WASM notices for '+item.name :
    item.name==='worker' ? 'Apache-2.0 and bundled JavaScript notices' :
    item.name==='core' ? 'Apache-2.0 and upstream core notices' : 'Apache-2.0'),
  hashes:[{alg:'SHA-256',content:item.sha256}],properties:[{name:'origin',value:item.owner}]});
const dependencies = Object.entries(lock).map(([path,item]) => {
  const deps = Object.keys({...item.dependencies,...item.devDependencies,...item.optionalDependencies})
    .map(n => modules+n).filter(n => lock[n]);
  for (const r of resources) if (modules+r.owner===path) deps.push('resource/'+r.name);
  if (path===modules+'tesseract.js-core') deps.push('core/emscripten',...coreDeps.map(c=>c.path));
  if (path===modules+'tesseract.js') deps.push(...workerPackages.map(c=>'worker/'+c.name));
  return {ref:path||'app',dependsOn:[...new Set(deps)].sort()};
});
const serialize = data => JSON.stringify(data,null,2)+'\n';
files['dist/sbom.cdx.json'] = serialize({bomFormat:'CycloneDX', specVersion:'1.5', version:1,
  metadata:{component:{type:'application','bom-ref':'app',name:pkg.name,version:pkg.version,licenses:[{license:{id:pkg.license}}]}}, components,dependencies});
files['dist/resources.json'] = serialize(resources);
const manifest = Object.entries(files).map(([path,text])=>sha(text)+'  '+path.slice(5)).join('\n')+'\n';
files['dist/SHA256SUMS'] = manifest;
for (const [file, text] of Object.entries(files)) await writeFile(file,text);
console.log(manifest);
