import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Integration tests create real repositories, including a few 5 MiB files.
    testTimeout: 30_000,
  },
})
