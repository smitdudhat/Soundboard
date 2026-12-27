// Writes latest.yml, the file installed copies of KeySound read to find a new version.
// It is generated from the final installer (after code signing), so the checksum matches
// the file users actually download.
//   node tools/make-update-manifest.js <installer.exe> <version> <output latest.yml>
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const [file, version, out] = process.argv.slice(2);
if (!file || !version || !out) {
  console.error('usage: make-update-manifest.js <installer.exe> <version> <latest.yml>');
  process.exit(1);
}
const data = fs.readFileSync(file);
const sha512 = crypto.createHash('sha512').update(data).digest('base64');
const name = path.basename(file);
fs.writeFileSync(out, [
  `version: ${version}`,
  'files:',
  `  - url: ${name}`,
  `    sha512: ${sha512}`,
  `    size: ${data.length}`,
  `path: ${name}`,
  `sha512: ${sha512}`,
  `releaseDate: '${new Date().toISOString()}'`,
  ''
].join('\n'));
console.log(`wrote ${out} for ${name} (${data.length} bytes)`);
