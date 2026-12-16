# Уровень прав — createPermissions, permissionsLevel

## Purpose

`createPermissions` из `@reformer/core/permissions` — уровень прав приложения: правила как данные в
стиле CASL и проверки `can`, `cannot`, `explain`. Правило говорит, какое действие (`action`) над
каким типом объектов (`subject`) разрешено или запрещено (`inverted`) — целиком или для полей
(`fields`), всегда или по условию над объектом (`when`).

- Проверка внутри `computed` реактивна: кнопка «Удалить» пропадает, когда сменились правила
  (`set`) или пользователь (выход, вход под другим).
- Пользователь для условий — `auth.user` уровня входа: зависимость по токену
  (`optional(AuthToken)`), код уровня входа в бандл прав не попадает. Без уровня входа — опция
  `user` или `null`.
- `permissionsLevel(options)` — тот же уровень определением (`@reformer/core/app`, рецепт
  `47-custom-level.md`); `createPermissions(options)` — это `createLevel(permissionsLevel(options))`.
- `PermissionsToken` — токен с тем же ключом (`reformer/permissions@1`): зависимость других
  уровней (маршрутизатор: `meta.can`) и микрофронтендов без кода уровня.

Права на клиенте — интерфейс: скрыть кнопку, не пустить на страницу, объяснить запрет. Защита —
на сервере: он проверяет каждое действие сам.

## Key Concepts

- **Последнее совпадение решает.** Правила проверяются с конца: общее разрешение — в начале
  списка, исключения — после него. Ни одно не совпало — запрещено (`explain` даёт `rule: null`).
- **`manage` и `all`.** `manage` в правиле — любое действие, `all` — любой тип. Проверка самого
  `can('manage', …)` находит только правила с `manage`. Действие и тип правила — строка или список.
- **Объект с типом.** `can('update', { type: 'Article', value: article })`: тип задаётся явно, а не
  угадывается по классу — значения модели простые объекты. Условие `when(value, user)` получает
  `value` и пользователя.
- **Без объекта — «хоть с каким-то».** `can('update', 'Article')`: разрешающее правило с `when`
  разрешает, запрещающее с `when` не запрещает — условие нечем проверить. Так кнопка «Править»
  в списке видна, а проверка конкретной статьи — строже.
- **Без поля — «хоть какое-то поле».** `can('update', 'Article')` учитывает правила с `fields`:
  разрешение части полей разрешает, запрет части — не запрещает. `can('update', 'Article',
  'published')` смотрит только правила этого поля и правила без полей.
- **`reason`** — причина запрета: `explain(…)` отдаёт итог, решившее правило и `reason`
  запрещающего правила.
- **Правила по роли — функцией от пользователя.** `rules: (user) => …` вызывается внутри `computed`
  и пересчитывается при входе и выходе. Роль в `when` не годится: проверка без объекта такое
  правило не проверяет и разрешает.
- **Код и данные.** Правила уровня — две части. Опция `rules` — код: условия `when` и функция
  от пользователя. Команда `set(rules)` — данные, например правила, загруженные с сервера. Итог
  (`rules` лица) — правила опций, затем правила `set`: при совпадении решает правило `set`.
- **`set(rules)`** — команда уровня (её видит трассировка, devtools): заменяет только
  правила-данные, правила опций и функция правил остаются и следят за пользователем. `set([])`
  убирает данные.
- **Снимок SSR.** В снимок идут только правила `set`, и клиент гидратируется с ними. Правила опций
  сервер и клиент строят одинаково: функцию не перенести в HTML, а пользователь едет снимком
  уровня входа, поэтому функция правил на клиенте даёт те же правила, что на сервере. Правило
  `set` с `when` — тоже функция: тогда в снимке вместо правил `set` — `null`, клиент остаётся без
  них, а в режиме разработки — предупреждение. Поэтому условия — в опции `rules`, в `set` — данные.
- **Перемотка в devtools** возвращает правила `set` того момента (тот же снимок): правила опций —
  код и не меняются. Правила `set` с `when` перемотка не возвращает — в снимке `null`.

## API Reference

```typescript
createPermissions<User>({
  // правила-код: [] по умолчанию; в снимок не идут
  rules?: readonly PermissionRule[] | ((user: User | null) => readonly PermissionRule[]),
  user?: ReadonlySignal<User | null> | (() => User | null), // не задан — auth.user или null
}): PermissionSet & { dispose(): void };

permissionsLevel(options?): LevelSpec<PermissionSet>; // для приложения, id 'reformer/permissions@1'
permissionsLevel.with(deps, (faces) => options); // опции от других уровней
PermissionsToken; // токен: ключ 'reformer/permissions@1', лицо — PermissionSet

interface PermissionRule<Value, User> {
  action: string | readonly string[]; // 'manage' — любое
  subject: string | readonly string[]; // 'all' — любой
  fields?: readonly string[];
  when?(value: Value, user: User | null): boolean;
  inverted?: boolean;
  reason?: string;
}

interface PermissionSet {
  rules: ReadonlySignal<readonly PermissionRule[]>; // правила опций, затем правила set
  can(action, subject: string | { type, value }, field?): boolean;
  cannot(action, subject, field?): boolean;
  explain(action, subject, field?): { allowed: boolean; rule: PermissionRule | null; reason?: string };
  set(rules: readonly PermissionRule[]): void; // команда: заменяет правила-данные, они — в снимке
}
```

## Examples

### Права в приложении: роль из входа, условие над объектом

```typescript
import { computed } from '@reformer/core/signals';
import { createApp } from '@reformer/core/app';
import { permissionsLevel, type PermissionRule } from '@reformer/core/permissions';

interface User {
  id: number;
  role: 'admin' | 'editor' | 'viewer';
}
interface Article {
  authorId: number;
}

const rulesFor = (user: User | null): PermissionRule[] => {
  if (user?.role === 'admin') return [{ action: 'manage', subject: 'all' }];
  const rules: PermissionRule[] = [{ action: 'read', subject: 'Article' }];
  if (user?.role === 'editor') {
    rules.push(
      { action: 'create', subject: 'Article' },
      {
        action: ['update', 'delete'],
        subject: 'Article',
        when: (article: Article, who: User | null) => article.authorId === who?.id,
      },
      {
        action: 'update',
        subject: 'Article',
        fields: ['published'],
        inverted: true,
        reason: 'Публикует администратор',
      }
    );
  }
  return rules;
};

export const app = createApp({
  levels: () => ({
    auth: authLevel({ transport }), // уровень входа: пользователь для правил
    permissions: permissionsLevel({ rules: rulesFor }),
  }),
});

// Кнопка «Создать» — проверка без объекта; «Удалить» в строке — с объектом.
const canCreate = computed(() => app.permissions.can('create', 'Article'));
const canDelete = (article: Article) =>
  app.permissions.can('delete', { type: 'Article', value: article });
app.permissions.explain('update', 'Article', 'published').reason; // 'Публикует администратор'
```

### Кнопка в React

```tsx
import { useComputed } from '@reformer/core/react';

function DeleteButton({ article }: { article: Article }) {
  // Перерисуется при смене правил или пользователя, а не на каждый рендер родителя.
  const allowed = useComputed(
    () => app.permissions.can('delete', { type: 'Article', value: article }),
    [article]
  );
  return allowed ? <Button onClick={() => remove(article)}>Удалить</Button> : null;
}
```

### Правила с сервера

```typescript
import { createApp, defineLevel } from '@reformer/core/app';
import { AuthToken } from '@reformer/core/auth';
import { permissionsLevel, PermissionsToken } from '@reformer/core/permissions';

// Свой уровень грузит правила-данные после входа и записывает их командой set.
const aclLevel = defineLevel({
  id: 'acme/acl@1',
  deps: { auth: AuthToken, permissions: PermissionsToken },
  setup(ctx) {
    ctx.onLoad(async ({ signal, hydrated }) => {
      // После гидратации правила set уже из снимка сервера: повторно не грузим.
      if (hydrated) return;
      await ctx.deps.auth.ready;
      const response = await ctx.deps.auth.fetch('/api/me/permissions', { signal });
      if (response.ok) ctx.deps.permissions.set(await response.json());
    });
    return {};
  },
});

export const app = createApp({
  levels: () => ({
    auth: authLevel({ transport }),
    // Условия над объектом — код: в опции rules. Сервер и клиент строят их сами.
    permissions: permissionsLevel({
      rules: [
        {
          action: ['update', 'delete'],
          subject: 'Article',
          when: (article: Article, who: User | null) => article.authorId === who?.id,
        },
      ],
    }),
    acl: aclLevel(),
  }),
});
```

- Правила из JSON — данные без `when`: `set` кладёт их после правил опций, они уходят в снимок
  SSR, и клиент начинает с ними — `hydrated` в `onLoad` говорит, что грузить не нужно.
- Загрузка в `onLoad` — вклад в `app.ready`, и защита маршрутов (`meta.can` маршрутизатора) решает
  о праве после неё: пока правила грузятся, страницу не закрывает, а сервер читает `redirect` после
  `app.ready`. Правила, загруженные позже (после входа), дождитесь до перехода на страницу с правом.
- `set` заменяет только правила-данные: условия из опций остаются. Сводить их в `set` вручную
  (`set([...условные, ...загруженные])`) не нужно и вредно: правило с `when` не перенести в
  снимок, и клиент остался бы без загруженных правил.
- Правила `set` решают поверх правил опций: запрет с сервера сильнее разрешения из кода. Нужен
  обратный порядок — исключение из кода поверх загруженных правил, — держите загруженные правила
  в сигнале своего уровня (`ctx.state` — в снимок) и сводите их функцией правил в нужном порядке:

```typescript
// Уровень acl отдаёт загруженные правила сигналом rules (лицо по своему токену AclToken).
permissionsLevel.with({ acl: AclToken }, ({ acl }) => ({
  rules: (user: User | null) => [...acl.rules.value, ...exceptionsFor(user)],
}));
```

### Зависимость другого уровня по токену

```typescript
import { computed } from '@reformer/core/signals';
import { defineLevel, optional } from '@reformer/core/app';
import { PermissionsToken } from '@reformer/core/permissions';

// Без уровня прав панель показывает только чтение.
const toolbarLevel = defineLevel({
  id: 'acme/toolbar@1',
  deps: { permissions: optional(PermissionsToken) },
  setup: (ctx) => ({
    canDelete: computed(() => ctx.deps.permissions?.can('delete', 'Article') ?? false),
  }),
});
```

### Реестр форм: права для FormRegistryProvider

`FormRegistryProvider` из `@reformer/form-registry/react` ждёт `context` с
`permissions: ReadonlySet<string>` — именами прав из `access.permissions` записей. Соответствие
имени реестра паре «действие, тип» — решение приложения, поэтому адаптер — `computed` над уровнем
прав и языка, а не ручные множества:

```tsx
import { computed } from '@reformer/core/signals';
import { useSignalSnapshot } from '@reformer/core/react';
import type { ResolveContext } from '@reformer/form-registry';
import { FormRegistryProvider } from '@reformer/form-registry/react';

// Имя права в записях реестра → проверка уровня прав.
const REGISTRY_PERMISSIONS: Record<string, readonly [action: string, subject: string]> = {
  'loans.apply': ['create', 'LoanApplication'],
  'loans.approve': ['approve', 'LoanApplication'],
};
const FLAGS: ReadonlySet<string> = new Set(['new-checkout']);

// Новый объект — только когда сменились права или язык: провайдер не пересобирает контекст зря.
const registryContext = computed<ResolveContext>(() => ({
  permissions: new Set(
    Object.keys(REGISTRY_PERMISSIONS).filter((name) => {
      const [action, subject] = REGISTRY_PERMISSIONS[name]!;
      return app.permissions.can(action, subject);
    })
  ),
  flags: FLAGS,
  locale: app.language.code.value,
}));

export function RegistryHost({ children }: { children: ReactNode }) {
  const context = useSignalSnapshot(registryContext);
  return (
    <FormRegistryProvider registry={registry} baseRegistry={baseRegistry} context={context}>
      {children}
    </FormRegistryProvider>
  );
}
```

### Вне приложения и в тестах

```typescript
import { signal } from '@reformer/core/signals';
import { createLevel } from '@reformer/core/app';
import { createPermissions, permissionsLevel } from '@reformer/core/permissions';

// Пользователь — опцией: уровня входа здесь нет.
const user = signal<User | null>({ id: 7, role: 'editor' });
const permissions = createPermissions({ user, rules: rulesFor });
permissions.can('update', { type: 'Article', value: { authorId: 7 } }); // true
permissions.dispose();

// Или лицо входа зависимостью по имени.
const withAuth = createLevel(permissionsLevel({ rules: rulesFor }), { deps: { auth } });
```

## Anti-patterns

### Роль в условии when

```typescript
// ❌ { action: 'delete', subject: 'Article', when: (_, user) => user?.role === 'admin' }
//    can('delete', 'Article') без объекта условие не проверяет и разрешает всем
// ✅ rules: (user) => (user?.role === 'admin' ? [{ action: 'delete', subject: 'Article' }] : [])
```

### Значение модели вместо объекта с типом

```typescript
// ❌ permissions.can('delete', article as never) — у значения нет type: совпадут только правила
//    с subject 'all' (в режиме разработки — предупреждение в консоли)
// ✅ permissions.can('delete', { type: 'Article', value: article })
```

### Права пропсами и своим контекстом

```tsx
// ❌ <Toolbar canDelete={user.role === 'admin'} /> — проверки роли размазаны по компонентам
// ✅ useComputed(() => app.permissions.can('delete', 'Article')) — одни правила на всё приложение
```

### Правка массива правил на месте

```typescript
// ❌ app.permissions.rules.value.push(rule) — сигнал не узнает о правке, проверки не пересчитаются
// ✅ app.permissions.set([...loaded, rule]) — новый список правил-данных. rules.value — итог вместе
//    с правилами опций: переданный в set, он задвоил бы их и унёс условия when в правила set
```

### Условия в set

```typescript
// ❌ permissions.set([...conditional, ...loaded]) — правило с when не перенести в снимок SSR: в
//    снимке null, и клиент после гидратации остаётся без загруженных правил
// ✅ permissionsLevel({ rules: conditional }) и permissions.set(loaded) — условия в опциях,
//    данные в set
```

### Права на клиенте как защита

```typescript
// ❌ if (permissions.can('delete', 'Article')) await api.deleteArticle(id) — и сервер не проверяет
// ✅ сервер проверяет каждое действие; клиентские права — только интерфейс
```

## See also

- `47-custom-level.md`, `48-app.md`, `44-ui-language.md`, `46-cross-level-rules.md`.
