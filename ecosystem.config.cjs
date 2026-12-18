const fs = require('fs');
const env = Object.fromEntries((fs.existsSync(__dirname + '/.env') ? fs.readFileSync(__dirname + '/.env', 'utf8') : '').split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
module.exports = { apps: [{ name: 'alparta', script: 'server.js', cwd: __dirname, env, max_memory_restart: '1200M' }] };
