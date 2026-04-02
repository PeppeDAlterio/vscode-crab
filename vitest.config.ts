import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    include: ['src/__tests__/**/*.test.ts'],
    exclude: ['src/__tests__/integration/**'],
    alias: {
      vscode: path.resolve(__dirname, 'src/__tests__/mocks/vscode.ts'),
    },
  },
});
