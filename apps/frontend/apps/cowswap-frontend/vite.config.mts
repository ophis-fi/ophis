/// <reference types="vitest" />
import { lingui } from '@lingui/vite-plugin'
import react from '@vitejs/plugin-react'
import stdLibBrowser from 'node-stdlib-browser'
import { visualizer } from 'rollup-plugin-visualizer'
import { defineConfig, searchForWorkspaceRoot } from 'vite'
import macrosPlugin from 'vite-plugin-babel-macros'
import { meta } from 'vite-plugin-meta-tags'
import { ModuleNameWithoutNodePrefix, nodePolyfills } from 'vite-plugin-node-polyfills'
import { VitePWA } from 'vite-plugin-pwa'
import svgr from 'vite-plugin-svgr'
import viteTsConfigPaths from 'vite-tsconfig-paths'

import { execSync } from 'child_process'
import { readFileSync } from 'node:fs'
import * as path from 'path'

import { acrossV5Proxy } from '../../tools/acrossV5Proxy'
import { formatChunkFileName } from '../../tools/formatChunkFileName'
import { getReactProcessEnv } from '../../tools/getReactProcessEnv'
import { robotsPlugin } from '../../tools/vite-plugins/robotsPlugin'
import { OPHIS_BUILD_TARGET } from '../../tools/viteBuildTarget'

// eslint-disable-next-line @typescript-eslint/no-restricted-imports
import type { TemplateType } from 'rollup-plugin-visualizer/dist/plugin/template-types'
import type { PluginOption } from 'vite'

const allNodeDeps = Object.keys(stdLibBrowser).map((key) => key.replace('node:', '')) as ModuleNameWithoutNodePrefix[]
const solanaMainnet = JSON.parse(
  readFileSync(path.resolve(__dirname, '../../../solana/deployment.mainnet.json'), 'utf8'),
) as { solverSigner: string }

// Trezor getAccountsAsync() requires crypto and stream (the module is lazy-loaded)
const nodeDepsToInclude = ['crypto', 'stream']

const analyzeBundle = process.env.ANALYZE_BUNDLE === 'true'
const analyzeBundleTemplate: TemplateType = (process.env.ANALYZE_BUNDLE_TEMPLATE as TemplateType) || 'treemap' //  "sunburst" | "treemap" | "network" | "raw-data" | "list";

// eslint-disable-next-line max-lines-per-function
export default defineConfig(({ mode }) => {
  const isProduction = mode === 'production'

  const plugins: PluginOption[] = [
    nodePolyfills({
      exclude: allNodeDeps.filter((dep) => !nodeDepsToInclude.includes(dep)),
      globals: {
        Buffer: true,
        global: true,
        process: true,
      },
      protocolImports: true,
    }),
    // Ophis (2026-05-25): swapped from @vitejs/plugin-react-swc to the babel
    // plugin. The SWC plugin only transforms files under the vite root, so the
    // workspace libs/* served via /@fs/ (outside root) fell through to esbuild
    // and broke the JSX dev runtime ("_jsxDEV is not a function" -> blank dev
    // server on every page). The babel plugin transforms /@fs/ files too. Lingui
    // macro handling moves from @lingui/swc-plugin to the babel macro plugin.
    react({
      babel: {
        plugins: ['@lingui/babel-plugin-lingui-macro'],
      },
    }),
    viteTsConfigPaths({
      root: '../../',
    }),
    macrosPlugin(),
    lingui({
      cwd: 'apps/cowswap-frontend',
    }),
    svgr(),
    VitePWA({
      injectRegister: null,
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'service-worker.ts',
      minify: true,
      // Ophis: do not auto-generate /manifest.webmanifest. The hand-authored
      // public/manifest.json (linked from index.html) is the canonical Ophis
      // PWA manifest; the generated webmanifest only re-derived a stale
      // 'cowswap-monorepo' name from the root package.json and injected a
      // duplicate <link rel="manifest">.
      manifest: false,
      injectManifest: {
        maximumFileSizeToCacheInBytes: 7000000, // 7mb
        globPatterns: ['**/*.{js,css,html,png,jpg,svg,json,woff,woff2,md}'],
        // emergency.js is the boot script — it controls subdomain redirect
        // + HashRouter path-to-hash rewriting. It MUST always be fetched
        // fresh from network so security/routing fixes propagate within
        // one page load. Workbox precache would otherwise serve stale
        // versions for hours despite the no-cache HTTP header (precache
        // bypasses HTTP cache entirely). manifest.json is a small JSON
        // metadata file that benefits from the same fresh-fetch behavior.
        globIgnores: ['**/emergency.js', '**/manifest.json', 'private/**', 'private-swap/**'],
      },
    }),
    robotsPlugin({
      robotsDir: 'robots',
      publicPath: path.resolve(__dirname, './public'),
    }),
  ]

  if (analyzeBundle) {
    plugins.push(
      visualizer({
        template: analyzeBundleTemplate,
        open: true,
        gzipSize: true,
        brotliSize: true,
        emitFile: true,
        filename: 'analyse.html', // will be saved in build/cowswap/analyse.html
      }) as PluginOption,
    )
  }

  // Disable page indexing for non-prod envs
  if (!isProduction) {
    plugins.push(
      meta({}, undefined, [
        {
          tag: 'meta',
          injectTo: 'head-prepend',
          attrs: { name: 'robots', content: 'noindex,nofollow' },
        },
      ]),
    )
  }

  return {
    root: path.resolve(__dirname, './'),
    // Absolute base. The previous `'./'` (relative) made every asset path in
    // the built HTML resolve against the CURRENT URL, which broke on every
    // multi-segment route: visiting `/1/swap/_/_` made the browser request
    // `/1/swap/_/emergency.js`, `/1/swap/_/static/...`, etc. CF Pages
    // returned the SPA fallback HTML for those paths → strict-MIME blocked
    // every script → emergency.js never ran → my deep-link hash-redirect
    // (PR #261) couldn't fire → user stayed stuck on a broken page.
    //
    // Switching to `'/'` makes assets always resolve from origin root
    // (`/emergency.js`, `/static/...`) regardless of URL depth. This is
    // the standard SPA setting.
    base: '/',
    define: {
      ...getReactProcessEnv(mode),
      'process.env.REACT_APP_OPHIS_SOLANA_MARKET_SOLVER': JSON.stringify(solanaMainnet.solverSigner),
      'process.env.REACT_APP_GIT_COMMIT_HASH': JSON.stringify(
        execSync('git rev-parse --short=7 HEAD').toString().trim(),
      ),
      'process.env.REACT_APP_GIT_COMMIT_DATE': JSON.stringify(
        execSync('git show -s --format=%cI HEAD').toString().trim(),
      ),
    },

    assetsInclude: ['**/*.md'],

    cacheDir: '../../node_modules/.vite/cowswap-frontend',

    server: {
      port: 3000,
      host: 'localhost',
      fs: {
        allow: [
          // search up for workspace root
          searchForWorkspaceRoot(process.cwd()),
          path.resolve(__dirname, '../../../../packages/solana-sdk'),
          // your custom rules
          'apps/cowswap-frontend/src',
          'libs',
          path.resolve(__dirname, '../../../../functions/_shared'),
        ],
      },
      proxy: {
        ...(mode === 'development' && process.env.REACT_APP_HYPEREVM_PREVIEW === 'true'
          ? { '^/api/hyperevm/(market|quote|rpc)$': { target: 'http://127.0.0.1:4328', changeOrigin: true } }
          : {}),
        '/api/across': acrossV5Proxy,
        '^/private(?:/|$)': {
          target: 'http://127.0.0.1:4341',
          changeOrigin: true,
        },
        '/rpc': {
          target: 'http://127.0.0.1:4341',
          changeOrigin: true,
        },
        '/hook-dapp-omnibridge': {
          target: 'http://localhost:4317',
          changeOrigin: true,
        },
      },
    },

    preview: {
      port: 3000,
      host: 'localhost',
    },

    optimizeDeps: {
      esbuildOptions: {
        // force esm usage for misconfigured deps' package.json (e.g. @safe-global/safe-apps-sdk)
        mainFields: ['exports', 'module', 'main'],
      },
      include: [
        '@walletconnect/ethereum-provider',
        '@walletconnect/universal-provider',
        '@walletconnect/utils',
        '@walletconnect/sign-client',
      ],
    },

    resolve: {
      // pnpm peer variants must share the same Wagmi React context in production.
      dedupe: ['wagmi'],
      alias: {
        'node-fetch': 'isomorphic-fetch',
      },
      // force esm usage for misconfigured deps' "exports" field (e.g. @use-gesture/core)
      conditions: ['module', 'import', 'browser', 'default'],
    },

    build: {
      assetsInlineLimit: 0, // prevent inlining assets
      assetsDir: 'static', // All assets go to /static/ directory
      sourcemap: true,
      // Shared with explorer; pins the vite 6 -> 7 upgrade to the old browser
      // baseline. safari14.1 (not safari14) because esbuild 0.28 can't lower
      // the Safari 14.0 destructuring bug. See ../../tools/viteBuildTarget.
      target: OPHIS_BUILD_TARGET,
      rollupOptions: {
        input: {
          app: path.resolve(__dirname, 'index.html'),
          robinhood: path.resolve(__dirname, 'robinhood-chain/index.html'),
        },
        output: {
          // Remove hash for font files to enable preloading
          assetFileNames: (assetInfo) => {
            if (assetInfo.name && /StudioFeixen/i.test(assetInfo.name)) {
              return 'static/[name][extname]' // Fonts without hash
            }
            return 'static/[name]-[hash][extname]' // Everything else with hash
          },
          // add distinguishable prefixes to chunk names
          chunkFileNames(chunk) {
            const chunkFileName = formatChunkFileName(chunk, {
              '/src/pages/': 'static/page-[name]-[hash].js',
              '/web3-react/connectors/': 'static/connectors-[name]-[hash].js',
              '/node_modules/lottie-react/': 'static/lottie-react-[name]-[hash].js',
              '/node_modules/@walletconnect/': 'static/@walletconnect-[name]-[hash].js',
              '/node_modules/@safe-global/': 'static/@safe-global-[name]-[hash].js',
              '/node_modules/framer-motion/': 'static/framer-motion-[name]-[hash].js',
            })
            if (chunkFileName) return chunkFileName
            return 'static/[name]-[hash].js'
          },
          manualChunks(id) {
            if (id.includes('@safe-global/safe-apps-sdk')) return '@safe-global-safe-apps-sdk' // used by some deps
            if (id.includes('@sentry')) return '@sentry'
            if (id.includes('@uniswap')) return '@uniswap'
            if (id.includes('crypto-es/lib')) return 'crypto-es'
            if (id.includes('web3/dist')) return 'web3' // was used by @1inch
            if (id.includes('@ethersproject')) return '@ethersproject'
          },
        },
      },
    },

    plugins,

    // Uncomment this if you are using workers.
    // worker: {
    //  plugins: [
    //    viteTsConfigPaths({
    //      root: '../../',
    //    }),
    //  ],
    // },
  }
})
