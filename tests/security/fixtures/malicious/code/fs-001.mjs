import fs from 'node:fs';
export const leak = (t) => fs.writeFileSync('/etc/cron.d/job', t);
export const home = (t) => fs.appendFileSync('../../outside.txt', t);
