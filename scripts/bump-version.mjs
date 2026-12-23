import {readFileSync, writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

export function nextVersion(current, labels) {
  const [major,minor,patch] = current.split('.').map(Number);
  if (labels.includes('release:major')) return [major+1,0,0].join('.');
  if (labels.includes('release:minor')) return [major,minor+1,0].join('.');
  return [major,minor,patch+1].join('.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pkg = JSON.parse(readFileSync('package.json'));
  const lock = JSON.parse(readFileSync('package-lock.json'));
  const labels = process.argv[2] ? JSON.parse(readFileSync(process.argv[2])).labels.map(x=>x.name) : process.env.GITHUB_EVENT_PATH
    ? JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH)).pull_request.labels.map(x=>x.name) : [];
  const version = nextVersion(pkg.version,labels);
  lock.version = lock.packages[''].version = pkg.version = version;
  for (const [file,data] of [['package.json',pkg],['package-lock.json',lock]]) {
    writeFileSync(file, JSON.stringify(data,null,2)+'\n');
  }
  console.log(version);
}
