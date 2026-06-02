delete process.env.ELECTRON_RUN_AS_NODE;
const proc = require('child_process');
const electron = require('electron');
const child = proc.spawn(electron, ['.'], {
  stdio: 'inherit',
  cwd: __dirname,
  env: Object.assign({}, process.env)
});
child.on('close', (code) => process.exit(code));
