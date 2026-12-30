import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const projectRoot = process.cwd();
const outDir = path.join(os.tmpdir(), 'drvet-tests');

fs.rmSync(outDir, { recursive: true, force: true });

const tscBin = path.join(
  projectRoot,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'tsc.cmd' : 'tsc',
);

const compile = spawnSync(
  tscBin,
  ['-p', 'tsconfig.test.json', '--outDir', outDir],
  {
    cwd: projectRoot,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  },
);

if (compile.status !== 0) {
  process.exit(compile.status ?? 1);
}

const compiledTestsDir = path.join(outDir, 'tests');
const testFiles = fs
  .readdirSync(compiledTestsDir)
  .filter((file) => file.endsWith('.test.js'))
  .sort()
  .map((file) => path.join(compiledTestsDir, file));

if (testFiles.length === 0) {
  console.error('Nenhum arquivo de teste compilado encontrado em', compiledTestsDir);
  process.exit(1);
}

const nodeModulesPath = path.join(projectRoot, 'node_modules');
const env = {
  ...process.env,
  NODE_PATH: process.env.NODE_PATH
    ? `${nodeModulesPath}${path.delimiter}${process.env.NODE_PATH}`
    : nodeModulesPath,
};

const run = spawnSync(process.execPath, ['--test', ...testFiles], {
  cwd: projectRoot,
  env,
  stdio: 'inherit',
});

process.exit(run.status ?? 1);
