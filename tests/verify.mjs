import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('../dist/',import.meta.url)));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const text = path => readFile(path, 'utf8');
const manifest = await text('SHA256SUMS');
for (const line of manifest.trim().split('\n')) {
  const [hash,path] = line.split('  ');
  assert.equal(hash, sha(await readFile(path)), path);
}
const html = await text('Local-PDF-to-Word.html');
const site = await text('site/tools/pdf-to-word/index.html');
assert.equal(html.replace('content="offline"','content="web"')===site,true,'editions diverged');
assert(!/offline-copy|cdn-cgi|cloudflareinsights|<script[^>]*\ssrc=|appgprj_|\/workspace\/|EDITION_PLACEHOLDER/i.test(html));
assert(html.includes("connect-src blob: data:") && html.includes("form-action 'none'"));
const notices = await text('THIRD-PARTY-NOTICES.txt');
const pkg = JSON.parse(await text('../package.json'));
const lock = JSON.parse(await text('../package-lock.json'));
assert.equal(pkg.license, 'Apache-2.0');
assert.equal(lock.packages[''].license, pkg.license);
for (const name of ['LICENSE', 'NOTICE']) {
  const original = await text('../' + name);
  assert.equal(await text(name), original);
  assert(html.includes('id="project-' + name.toLowerCase() + '">' + original + '</script>'));
}
assert.equal(lock.version, pkg.version);
assert.equal(lock.packages[''].version, pkg.version);
assert.equal(await text('../THIRD-PARTY-NOTICES.txt'), notices, 'Refresh root third-party notices');
assert(notices.startsWith('Local PDF to Word ' + pkg.version + ' |'));
assert(html.includes('by A_Singleman · ' + pkg.version + '</span>'));
assert(html.includes(notices.replace(/<\/script/gi,'<\\/script')));
for (const component of ['fflate/LICENSE','Arjun Barrett','pako/lib/zlib','docx/LICENSE','nanoid/LICENSE',
  'OFL','Independent JPEG Group','Worker / ieee754','Worker / buffer','tesseract.js-core/LICENSE',
  'Emscripten','tessdata_best','LICENSE_LIBERATION','LICENSE_FOXIT','LICENSE_QCMS','LICENSE_OPENJPEG',
  'LICENSE_JBIG2','cmaps/LICENSE','third_party/leptonica','third_party/libtiff','third_party/openlibm']) {
  assert(notices.includes(component),component);
}
const body = id => html.split('id="'+id+'">')[1].split('</script>')[0];
const resources = {...JSON.parse(body('pdf-assets')), ...JSON.parse(body('ocr-assets')), 'pdf-worker':body('pdf-worker')};
const list = JSON.parse(await text('resources.json'));
assert.equal(list.length,190);
assert.equal(Object.keys(resources).length,list.length);
for (const entry of list) {
  const decoded = Buffer.from(resources[entry.name],'base64');
  assert.equal(decoded.length,entry.bytes);
  assert.equal(sha(decoded),entry.sha256);
}
const bom=JSON.parse(await text('sbom.cdx.json'));
assert.equal(bom.metadata.component.version, pkg.version);
assert.equal(bom.metadata.component.licenses[0].license.id, pkg.license);
const ids = new Set(bom.components.map(c=>c['bom-ref']));
assert.equal(ids.size,bom.components.length);
for (const {dependsOn} of bom.dependencies) for (const id of dependsOn) assert(ids.has(id),id);
console.log('Verified both editions, notices, '+list.length+' embedded assets and '+ids.size+' SBOM component references.');
