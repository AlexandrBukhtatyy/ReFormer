import { defineConfig } from 'vitest/config';

// Сервер — в Node: обработчики входов React и Vue отвечают настоящему серверу node:http, хранилище
// на cookie — на заголовках запроса и ответа. Браузерная часть (гидратация, тема без мигания) —
// в e2e (playwright.config.ts).
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
