import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: { '@shared': resolve(import.meta.dirname, 'src/shared') } },
  test: {
    include: ['tests/**/*.test.ts'],
    // Live tests use real subscriptions and servers; they run only on request.
    exclude: process.env.LIVE ? [] : ['tests/live/**'],
    environment: 'node'
  }
})
