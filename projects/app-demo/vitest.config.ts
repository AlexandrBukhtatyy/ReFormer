import { defineConfig } from 'vitest/config';

// Сценарии приложения — в Node, без DOM: история в памяти, хранилище в памяти. Так же модуль
// работает на сервере (SSR) и в тестах хостов.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
