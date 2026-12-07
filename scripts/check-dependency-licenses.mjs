import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
const lock=JSON.parse(fs.readFileSync('package-lock.json','utf8'));
const allow=new Set(['Apache-2.0','BSD-2-Clause','BSD-3-Clause','ISC','MIT']);
const results=[];
for (const [location,record] of Object.entries(lock.packages)) {
  if (!location || !location.startsWith('node_modules/')) continue;
  const manifest=JSON.parse(fs.readFileSync(path.join(location,'package.json'),'utf8'));
  const files=fs.readdirSync(location).filter(name=>/^(?:license|licence|copying|notice|copyright)(?:[._ -]|$)/i.test(name));
  const nonempty=files.filter(name=>{const stat=fs.statSync(path.join(location,name));return stat.isFile()&&stat.size>0;});
  results.push({name:manifest.name,version:manifest.version,location,lockLicense:record.license??null,installedLicense:manifest.license??null,noticeFiles:nonempty});
}
const unknown=results.filter(item=>!allow.has(item.installedLicense)||item.installedLicense!==item.lockLicense);
const noNotices=results.filter(item=>!item.noticeFiles.length);
fs.writeFileSync(process.argv[2]||'dependency-licenses.json',JSON.stringify({packages:results.length,unknown,missingStandaloneNotice:noNotices,results},null,2)+'\n');
console.log('Installed packages: '+results.length+'; license metadata discrepancies: '+unknown.length+'; packages without standalone notice: '+noNotices.length);
for(const item of unknown)console.log(item.name+' '+item.version+': inspect license metadata');
for(const item of noNotices)console.log(item.name+' '+item.version+': inspect README or upstream license');
assert.equal(unknown.length,0,'Review dependency license metadata before publication');
console.log('License inventory produced; source-only distribution does not bundle these packages.');
