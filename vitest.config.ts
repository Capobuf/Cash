import { configDefaults, defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src/renderer', import.meta.url)) },
  },
  test: {
    environment: 'node',
    // Other sessions' worktrees hold whole copies of the repo.
    exclude: [...configDefaults.exclude, '.claude/**'],
    coverage: {
      reporter: ['text', 'html'],
      include: ['src/domain/**/*.ts', 'src/native/persistence.ts'],
    },
  },
});
