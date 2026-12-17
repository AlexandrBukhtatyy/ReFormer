/**
 * Compile-time тест кодека снимка приложения. Проверяется `tsc`; vitest его не запускает.
 *
 * - Снимок — версия формата `v: 1` и необязательные части: модель, уровни, локальные уровни.
 * - `serializeSnapshot` отдаёт строку HTML, опции — только `id` и `nonce`.
 * - `readSnapshot` и `decodeSnapshot` отдают снимок или `undefined`.
 */

import { expectTypeOf } from 'vitest';
import {
  decodeSnapshot,
  encodeSnapshot,
  readSnapshot,
  serializeSnapshot,
  type AppSnapshot,
} from '../../src/app/index';

const snapshot: AppSnapshot = {
  v: 1,
  model: { birthDate: new Date() },
  levels: { theme: { preference: 'dark' } },
  local: { billing: { since: 1n } },
};
expectTypeOf(snapshot.v).toEqualTypeOf<1>();
expectTypeOf({ v: 1 } as const).toExtend<AppSnapshot>();
// @ts-expect-error версия формата — только 1
const future: AppSnapshot = { v: 2 };
// @ts-expect-error без версии — не снимок
const bare: AppSnapshot = { model: {} };
// @ts-expect-error состояние уровня — объект по именам ctx.state
const flat: AppSnapshot = { v: 1, levels: { theme: 'dark' } };
void [future, bare, flat];

expectTypeOf(serializeSnapshot(snapshot)).toEqualTypeOf<string>();
expectTypeOf(serializeSnapshot(snapshot, { id: 'state', nonce: 'abc' })).toEqualTypeOf<string>();
// @ts-expect-error опции — только id и nonce
serializeSnapshot(snapshot, { pretty: true });
// @ts-expect-error nonce — строка
serializeSnapshot(snapshot, { nonce: 1 });

expectTypeOf(readSnapshot()).toEqualTypeOf<AppSnapshot | undefined>();
expectTypeOf(readSnapshot('state')).toEqualTypeOf<AppSnapshot | undefined>();
expectTypeOf(encodeSnapshot(snapshot)).toEqualTypeOf<unknown>();
expectTypeOf(decodeSnapshot(JSON.parse('{}'))).toEqualTypeOf<AppSnapshot | undefined>();
// @ts-expect-error кодируется только снимок
encodeSnapshot({ model: 1 });
