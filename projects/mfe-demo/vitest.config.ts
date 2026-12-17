import { defineConfig } from 'vitest/config';

// Уровни ремоутов, своё приложение ремоута и сборочные помощники — в Node: история и хранилище в
// памяти. Оболочка отдельного запуска — в happy-dom (окружение — в самом файле теста). Хост и
// ремоуты целиком проверяет e2e на собранных бандлах (playwright.config.ts).
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
