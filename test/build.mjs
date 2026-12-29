// Bundles the tests and the worker they use into dist-test/.
import { build } from 'esbuild'
import { readdirSync } from 'node:fs'
await build({ entryPoints: [...readdirSync('test').filter((f) => f.endsWith('.ts')).map((f) => `test/${f}`), 'desktop/worker.ts'], bundle: true, platform: 'node', format: 'esm', alias: { '@capacitor/core': './test/stub/capacitor.ts' }, outdir: 'dist-test', entryNames: '[name]', outExtension: { '.js': '.mjs' }, logLevel: 'warning' })
