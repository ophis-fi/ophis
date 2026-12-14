import { resolve } from 'node:path'

import { build } from 'vite'

// Kit's Node build imports keyfile APIs and its browser build requires a browser secure context.
// The native entry uses Web Crypto without either dependency.
await build({
  configFile: false,
  publicDir: false,
  envFile: false,
  define: { 'process.env': JSON.stringify({ NODE_ENV: 'production' }) },
  resolve: { conditions: ['react-native', 'module'] },
  build: {
    target: 'es2022',
    lib: {
      entry: resolve('../../functions/_shared/sunriseTrade.ts'),
      formats: ['es'],
      fileName: () => 'sunriseTrade.ts',
    },
    outDir: 'build/sunrise-worker',
    minify: false,
  },
})
