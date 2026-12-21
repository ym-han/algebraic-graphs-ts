import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, posix, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = fileURLToPath(new URL('../../', import.meta.url))
const work = mkdtempSync(join(tmpdir(), 'algebraic-graphs-package-'))
const [effectVersion = '4.0.0', typescriptVersion = '5.9.2'] = process.argv.slice(2)

const run = (command, args, cwd = repo) => execFileSync(command, args, { cwd, stdio: 'inherit' })

console.log(`Package check workspace: ${work}`)
assert(
  relative(repo, work).startsWith('..'),
  'Package check requires a workspace outside the repository',
)

// Reproduce the stale-output regression even in a freshly cloned CI checkout.
const staleOutput = `dist/__stale-${basename(work)}.js`
mkdirSync(join(repo, 'dist'), { recursive: true })
writeFileSync(join(repo, staleOutput), '// Stale build output\n')

// Exercise prepack and inspect the same tarball that the consumer will install.
const [pack] = JSON.parse(
  execFileSync('npm', ['pack', '--json', '--pack-destination', work], {
    cwd: repo,
    encoding: 'utf8',
  }),
)
const tarball = join(work, pack.filename)
const files = new Set(pack.files.map((file) => file.path))
assert(!files.has(staleOutput), 'The package build left stale output behind')
for (const file of ['LICENSE', 'README.md', 'package.json']) assert(files.has(file), file)
for (const file of files) {
  assert(!/(^|\/)(test-support|cc-notes|\.hegel|node_modules)\/|\.test\./.test(file), file)
}
console.log(`Packed ${pack.filename} (${files.size} files)`)
run('pnpm', ['exec', 'publint', '--strict', tarball])
run('pnpm', ['exec', 'attw', '--profile', 'esm-only', tarball])

const consumer = join(work, 'consumer')
mkdirSync(consumer)
writeFileSync(join(consumer, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
copyFileSync(join(repo, 'tools/package-check/consumer.ts'), join(consumer, 'consumer.ts'))
run(
  'npm',
  [
    'install',
    '--no-package-lock',
    '--no-audit',
    '--no-fund',
    '--save-exact',
    tarball,
    `effect@${effectVersion}`,
    `typescript@${typescriptVersion}`,
    '@types/node@22.19.0',
  ],
  consumer,
)

// Source and declaration maps should resolve within the installed package.
const installed = join(consumer, 'node_modules', pack.name)
const manifest = JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8'))
for (const entry of Object.values(manifest.exports)) {
  if (typeof entry !== 'object') continue
  for (const target of [entry.types, entry.import]) {
    assert(files.has(posix.normalize(`${target}.map`)), `Missing map for ${target}`)
  }
}
for (const file of files) {
  if (!file.endsWith('.map')) continue
  const map = JSON.parse(readFileSync(join(installed, file), 'utf8'))
  for (const source of map.sources) {
    const relativePath = posix.join(posix.dirname(file), map.sourceRoot ?? '', source)
    assert(files.has(relativePath), `${file} refers to missing source ${relativePath}`)
  }
}

writeFileSync(
  join(consumer, 'tsconfig.json'),
  JSON.stringify({
    compilerOptions: {
      target: 'ES2024',
      module: 'NodeNext',
      types: ['node'],
      strict: true,
      noUncheckedIndexedAccess: true,
      skipLibCheck: false,
      outDir: 'dist',
    },
    files: ['consumer.ts'],
  }),
)
const tsc = join(consumer, 'node_modules/typescript/bin/tsc')
run(process.execPath, [tsc], consumer)
run(process.execPath, [join(consumer, 'dist/consumer.js')], consumer)
run(
  process.execPath,
  [tsc, '--module', 'ESNext', '--moduleResolution', 'Bundler', '--noEmit'],
  consumer,
)

// Preserve the isolated workspace for inspection if any earlier check fails.
rmSync(work, { recursive: true, force: true })
console.log(
  `Package checks passed with Node ${process.version}, Effect ${effectVersion} and TypeScript ${typescriptVersion}`,
)
