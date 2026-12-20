// fallow-ignore-file unused-file -- mirror-branch-only test harness, never shipped
import path from 'node:path'

import { defineConfig } from 'vite'

const repoRoot = path.resolve(import.meta.dirname, '../..')

export default defineConfig({
  root: import.meta.dirname,
  resolve: {
    alias: [{ find: /^@\//, replacement: path.join(repoRoot, 'src') + '/' }],
  },
  server: {
    host: '0.0.0.0',
    port: Number(process.env.HARNESS_PORT ?? 5213),
    fs: { allow: [repoRoot] },
  },
})
