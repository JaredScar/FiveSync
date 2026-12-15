import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/tests/**/*.test.js'],
    // The default pool loads Vitest twice under Vite 8, so describe() runs
    // before the runner exists. vmForks keeps a single runner instance.
    pool: 'vmForks'
  }
})
