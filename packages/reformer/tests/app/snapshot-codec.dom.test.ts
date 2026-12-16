// @vitest-environment happy-dom
/**
 * Снимок с сервера на клиент через HTML: `serializeSnapshot` на сервере → разбор HTML документом →
 * `readSnapshot` на клиенте.
 *
 * Node-близнец (`snapshot-codec.test.ts`) проверяет кодек и строку `<script>`. Здесь — настоящий
 * разбор HTML: строка `</script>` и U+2028/U+2029 в данных не ломают документ, элемент со снимком
 * после чтения удаляется, чужой элемент с тем же `id` не трогается, испорченный снимок и снимок
 * другой версии — `undefined` с предупреждением в режиме разработки.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { readSnapshot, serializeSnapshot } from '../../src/app/snapshot-codec';
import type { AppSnapshot } from '../../src/app/types';

afterEach(() => {
  vi.restoreAllMocks();
  document.head.innerHTML = '';
  document.body.innerHTML = '';
});

/** Ответ сервера: разметка приложения и снимок после неё, как в HTML потока. */
function respond(state: string): void {
  document.body.innerHTML = `<div id="root"><p>приложение</p></div>${state}<p id="after">конец</p>`;
}

describe('readSnapshot — снимок из HTML', () => {
  it('круг serialize → HTML → read: Date, Map, Set, BigInt, undefined и вложенные', () => {
    const snapshot: AppSnapshot = {
      v: 1,
      model: {
        user: { name: 'Анна', birthDate: new Date('1990-05-01T00:00:00.000Z'), note: undefined },
        orders: [{ id: 10n, at: new Date(1_700_000_000_000), tags: new Set(['new', 'paid']) }],
        totals: new Map<string, unknown>([
          ['RUB', 1500n],
          ['USD', undefined],
        ]),
      },
      levels: { theme: { preference: 'dark' }, table: { selected: new Set(['r1']) } },
      local: { billing: { since: new Date(5), list: [undefined, null] } },
    };
    respond(serializeSnapshot(snapshot));
    expect(document.getElementById('__REFORMER_STATE__')).not.toBeNull();

    const read = readSnapshot();
    expect(read).toEqual(snapshot);
    const model = read!.model as typeof snapshot.model & {
      user: { birthDate: Date; note: undefined };
      totals: Map<string, unknown>;
    };
    expect(model.user.birthDate).toBeInstanceOf(Date);
    expect('note' in model.user).toBe(true);
    expect(model.totals.get('RUB')).toBe(1500n);
    // Элемент удалён: данные не остаются в DOM, остальная разметка на месте.
    expect(document.getElementById('__REFORMER_STATE__')).toBeNull();
    expect(document.getElementById('after')?.textContent).toBe('конец');
    expect(readSnapshot()).toBeUndefined();
  });

  it('</script> и <!-- в данных не закрывают элемент: разметка после снимка цела', () => {
    const text = '</script><p id="injected">внедрено</p><script>window.hacked = 1</script><!--';
    respond(serializeSnapshot({ v: 1, model: { text } }));
    expect(document.getElementById('injected')).toBeNull();
    expect(document.querySelectorAll('script')).toHaveLength(1);
    expect(document.getElementById('after')?.textContent).toBe('конец');
    expect(readSnapshot()?.model).toEqual({ text });
  });

  it('U+2028 и U+2029 в данных — те же символы после чтения', () => {
    const separators = String.fromCharCode(0x2028) + '|' + String.fromCharCode(0x2029);
    respond(serializeSnapshot({ v: 1, levels: { notes: { text: separators } } }));
    expect(readSnapshot()?.levels).toEqual({ notes: { text: separators } });
  });

  it('свой id и nonce: nonce — атрибутом элемента, читается по своему id', () => {
    respond(serializeSnapshot({ v: 1, model: 1 }, { id: 'app-state', nonce: 'abc123' }));
    const element = document.getElementById('app-state')!;
    expect(element.localName).toBe('script');
    expect(element.getAttribute('type')).toBe('application/json');
    expect(element.getAttribute('nonce')).toBe('abc123');
    expect(readSnapshot()).toBeUndefined();
    expect(document.getElementById('app-state')).not.toBeNull();
    expect(readSnapshot('app-state')).toEqual({ v: 1, model: 1 });
    expect(document.getElementById('app-state')).toBeNull();
  });

  it('без элемента — undefined; чужой элемент с тем же id не трогается', () => {
    expect(readSnapshot()).toBeUndefined();
    document.body.innerHTML = '<div id="__REFORMER_STATE__">{"v":1}</div>';
    expect(readSnapshot()).toBeUndefined();
    expect(document.getElementById('__REFORMER_STATE__')?.localName).toBe('div');
  });

  it('испорченный JSON и другая версия — undefined, элемент удалён, в разработке предупреждение', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    respond('<script type="application/json" id="__REFORMER_STATE__">{"v":1,</script>');
    expect(readSnapshot()).toBeUndefined();
    expect(document.getElementById('__REFORMER_STATE__')).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toBe(
      '[@reformer/core] снимок приложения в <script id="__REFORMER_STATE__"> не прочитан — ' +
        'приложение стартует без снимка:'
    );
    expect(warn.mock.calls[0][1]).toBeInstanceOf(SyntaxError);

    respond('<script type="application/json" id="__REFORMER_STATE__">{"v":2}</script>');
    expect(readSnapshot()).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls[1][0]).toContain('версия формата 2');
  });

  it('в production — undefined без предупреждения', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    respond('<script type="application/json" id="__REFORMER_STATE__">не json</script>');
    expect(readSnapshot()).toBeUndefined();
    respond('<script type="application/json" id="__REFORMER_STATE__">{"v":3}</script>');
    expect(readSnapshot()).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });
});
