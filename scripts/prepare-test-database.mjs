import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { config as loadEnv } from 'dotenv';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
loadEnv({ path: path.join(root, '.env.test'), override: false, quiet: true });
const databaseUrl =
  process.env.TEST_DATABASE_URL ??
  'postgresql://postgres:postgres@127.0.0.1:55433/smart_back_test';
const databaseName = decodeURIComponent(new URL(databaseUrl).pathname).replace(
  /^\//,
  '',
);

if (!databaseName.endsWith('_test')) {
  console.error(
    `Refusing to prepare non-test database "${databaseName}". ` +
      'TEST_DATABASE_URL must end with _test.',
  );
  process.exit(1);
}

const environment = {
  ...process.env,
  NODE_ENV: 'test',
  DATABASE_URL: databaseUrl,
};
const prismaCli = path.join(
  root,
  'node_modules',
  'prisma',
  'build',
  'index.js',
);
const tsNodeCli = path.join(root, 'node_modules', 'ts-node', 'dist', 'bin.js');

run(process.execPath, [prismaCli, 'migrate', 'deploy'], environment);
run(
  process.execPath,
  [tsNodeCli, '--transpile-only', 'prisma/seed/index.ts'],
  environment,
);

function run(command, args, env) {
  const result = spawnSync(command, args, {
    cwd: root,
    env,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
