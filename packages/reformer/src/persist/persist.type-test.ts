/**
 * Compile-time тест типизации {@link persist}. Проверяется `tsc` (файл под `src`); vitest его НЕ
 * запускает — нет суффикса `.test.`.
 *
 * Значение цели выводится из ручки без явных generic-ов: группа, массив, лист и сигнал. `parse`
 * отдаёт значение цели, а не любое.
 */

import { signal } from '@preact/signals-core';
import type { FormModel } from '../model/types';
import { persist } from './persist-binding';

interface Settings {
  theme: 'light' | 'dark';
  pageSize: number;
}
interface User {
  id: number;
  name: string;
}
interface Shape {
  settings: Settings;
  users: User[];
  draft: string;
}

export function persistTypeChecks(model: FormModel<Shape>): void {
  const settings = persist(model.$.settings, {
    key: 'settings',
    parse: (data): Settings | undefined => data as Settings,
    restore: 'set',
  });
  persist(model.$.users, { key: 'users', parse: (data) => data as User[] });
  persist(model.$.draft, {
    key: 'draft',
    parse: (data) => (typeof data === 'string' ? data : undefined),
  });
  persist(signal(0), {
    key: 'count',
    version: 2,
    migrate: (from, data) => (from === 1 ? data : undefined),
  });

  const restored: boolean = settings.restored.value;
  const ready: Promise<void> = settings.ready;

  // @ts-expect-error — parse группы отдаёт значение группы, а не строку
  persist(model.$.settings, { key: 'settings', parse: (data) => String(data) });
  // @ts-expect-error — способа восстановления 'merge' нет
  persist(model.$.settings, { key: 'settings', restore: 'merge' });
  // @ts-expect-error — без ключа сохранять некуда
  persist(model.$.draft, {});

  void [restored, ready];
}
