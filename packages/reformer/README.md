# @reformer/core

[![npm version](https://img.shields.io/npm/v/@reformer/core.svg)](https://www.npmjs.com/package/@reformer/core)
[![npm downloads](https://img.shields.io/npm/dm/@reformer/core.svg)](https://www.npmjs.com/package/@reformer/core)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

Application state on signals. The **model** holds the values; everything else is a **level** over
it — a proxy with its own state and commands but no copies of the values: a form, a table, the
theme, the language, sign-in, permissions, notifications, the router or a level of your own.
`createApp` (`@reformer/core/app`) assembles the model and the levels with dependency injection, a
shared lifecycle and a snapshot for SSR and devtools. The core is UI-agnostic (works on a server and
in tests); bindings live in `@reformer/core/react`, `@reformer/core/vue` and `@reformer/core/angular`.

A form is the richest of these levels: four parts bound to the model's handles (`model.$.<field>`):
the **model** (values), the **form schema** (a tree of nodes), the **validation** (rules over the
model, separate from the schema) and the **behavior** (computed values, links between fields).
`createForm` assembles them in one call — on its own or over a part of the application model.

[![Open in StackBlitz](https://developer.stackblitz.com/img/open_in_stackblitz_small.svg)](https://stackblitz.com/~/github.com/AlexandrBukhtatyy/ReFormer/tree/main/projects/react-playground?file=projects/react-playground/src/App.tsx)

## Installation

```bash
npm install @reformer/core
```

`react` and `react-dom` are optional peers — needed only for `@reformer/core/react`; the same goes
for `vue` and `@reformer/core/vue`, `@angular/core` and `@reformer/core/angular`.

## Quick start

```tsx
import { createForm, type FormControl, type FormModel, type FormSchemaNode } from '@reformer/core';
import { useFormBundle, useFormControl } from '@reformer/core/react';
import { defineValidation, validate } from '@reformer/core/validation';
import { required, email } from '@reformer/core/validators';

type Contact = { email: string };

// Form schema: a tree of nodes bound to model handles. No rules here.
const schema = (model: FormModel<Contact>): FormSchemaNode => ({
  children: [{ model: model.$.email }],
});

// Validation is a separate contract. A rule reports a code, not a text.
const rules = defineValidation<Contact>(({ model }) => {
  validate(model.$.email, [required(), email()]);
});

const createContact = () =>
  createForm<Contact>({ initial: { email: '' }, schema, validation: rules });

function EmailInput({ control }: { control: FormControl<string> }) {
  const { value, shouldShowError, issues } = useFormControl(control);
  return (
    <label>
      Email
      <input
        value={value}
        onChange={(e) => control.setValue(e.target.value)}
        onBlur={() => control.markAsTouched()}
      />
      {shouldShowError && <span role="alert">{issues[0]?.code}</span>}
    </label>
  );
}

export function ContactForm() {
  // The factory runs once; the bundle stays stable between renders.
  const bundle = useFormBundle(createContact);
  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    // One run of all rules; the handler is called only when the form is valid.
    await bundle.submission.submit((values) => console.log(values));
  };
  return (
    <form onSubmit={send}>
      <EmailInput control={bundle.form.email} />
      <button type="submit">Send</button>
    </form>
  );
}
```

Issue texts come from the locale (`I18nProvider`) and a form dictionary
(`defineIssueMessages`, `useIssueMessage`). Ready-made fields with a label and an error —
`FormField` from [`@reformer/ui-kit`](https://www.npmjs.com/package/@reformer/ui-kit).

## Package entries

| Import                                             | Contains                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@reformer/core`                                   | `createForm`, `createModel`, `arrayOf`, `opaque`, `nullable`, `compileSchema`, `createFormFlow`, `createSubmission`, node types                                                                                                                                                                                                                                                |
| `@reformer/core/react`                             | `useFormBundle`, `useFormControl`, `useFormFlow`, `useFormValidation`, `I18nProvider`, `useIssueMessage`; model and store hooks `useSignalSnapshot`, `useComputed`, `useStore`                                                                                                                                                                                                 |
| `@reformer/core/react` (application)               | app bindings: `AppProvider` (start after mount), `useApp`, `useLevel` (values of a level face), `useAppLevel` (component-owned level)                                                                                                                                                                                                                                          |
| `@reformer/core/vue`                               | Vue bindings: `provideApp` / `reformerPlugin`, `useApp`, `useLevel` (a face as refs), `useAppLevel`, `useSignalValue`, `useCoreComputed`, `provideLanguage`, `useI18n`                                                                                                                                                                                                         |
| `@reformer/core/angular`                           | Angular bindings without components: `provideReformerApp` (start after the first render, `TransferState`), `injectApp`, `injectLevel`, `injectAppLevel`, `fromCoreSignal`, `injectCoreComputed`, `provideReformerLanguage`                                                                                                                                                     |
| `@reformer/core/render`                            | field binding for renderers without React: `getFieldAdapter`, `bindControlledFieldProps`, `splitFieldProps`, `mergeNodeProps`, `stableKey`, `withComponentEvents`, `primaryIssue`                                                                                                                                                                                              |
| `@reformer/core/validation`                        | `defineValidation`, `validate`, `validateAsync`, `validateWhen`, `apply`, `applyEach`, `validateModel`                                                                                                                                                                                                                                                                         |
| `@reformer/core/validators`                        | rule factories: `required`, `min`, `max`, `minLength`, `email`, `pattern`, `url`, `phone`, numbers, dates, files                                                                                                                                                                                                                                                               |
| `@reformer/core/validators/<name>`                 | one rule per entry (`required`, `email`, `min-length`, `is-date`, `min-age`, …)                                                                                                                                                                                                                                                                                                |
| `@reformer/core/behaviors`                         | `defineFormBehavior`, `compute`, `copyFrom`, `onChange`, `enableWhen`, `resetWhen`, `hideWhen`, …                                                                                                                                                                                                                                                                              |
| `@reformer/core/model`                             | the model without forms: `createModel`, `arrayOf`, `modelOf`, value operations; app store: `createStore`, `createScope`, `signalFrom`, `defineBehavior`                                                                                                                                                                                                                        |
| `@reformer/core/signals`                           | `signal`, `computed`, `effect`, `batch`, `untracked` — the single copy of the reactive runtime                                                                                                                                                                                                                                                                                 |
| `@reformer/core/app`                               | `createApp` — the application: model, levels by dependencies, start with a counter, snapshot and hydration, plugins; `serializeSnapshot` / `readSnapshot` — the SSR snapshot from server to client; `defineLevel`, `createLevel`, `defineToken`, `optional`, `persistSignal`, `webStorage` — your own levels: a pure `setup`, first load in `onLoad`, client work in `onStart` |
| `@reformer/core/app/form`                          | `formBundleLevel` — a form as an app level: nodes in a pure `setup`, behavior, array sync and live validation in `onStart`; in a component — `useAppLevel` / `injectAppLevel`                                                                                                                                                                                                  |
| `@reformer/core/resource`                          | `resource`, `resourceLevel` — loading by a reactive key; stale requests are aborted and their answers dropped                                                                                                                                                                                                                                                                  |
| `@reformer/core/theme`                             | `createTheme`, `themeLevel` — light, dark or system theme, bound to a model field; `inlineScript()` against the flash before hydration                                                                                                                                                                                                                                         |
| `@reformer/core/language`                          | `createLanguage`, `languageLevel` — interface language: dictionary loading, `<html lang>` and text direction                                                                                                                                                                                                                                                                   |
| `@reformer/core/table`                             | `createTable` — sorting, filters, paging and selection over a model array or a server source; `tableLevel` — the same level for `createLevel` and the app                                                                                                                                                                                                                      |
| `@reformer/core/notifications`                     | `createNotifications`, `notificationsLevel` — toast queue without rendering: `max` on screen, the rest queued; text or translation key, re-translated on language change; `NotificationsToken`                                                                                                                                                                                 |
| `@reformer/core/permissions`                       | `createPermissions`, `permissionsLevel` — CASL-style rules as data (`action`, `subject`, `fields`, `when`, `inverted`); `can` is reactive inside `computed`; `PermissionsToken`                                                                                                                                                                                                |
| `@reformer/core/auth`                              | `authLevel`, `createAuth`, `httpAuth` — sign-in status, user and in-memory session; `fetch` with a shared token refresh; `AuthToken`                                                                                                                                                                                                                                           |
| `@reformer/core/router`                            | `routerLevel`, `createRouter` — the address as signals, `navigate` with an outcome, `meta.auth`/`meta.can` guards, `bindQuery` (URL parameter ↔ model field), `scope(base)`; `browserHistory`, `hashHistory`, `memoryHistory`, `codecs`, `RouterToken`                                                                                                                         |
| `@reformer/core/persist`                           | `persist` — keep a signal or a model handle in storage: versioned envelope with migration, async restore, debounced writes, other tabs; `webStorage`                                                                                                                                                                                                                           |
| `@reformer/core/undo`                              | `createUndo` — undo and redo over a model subtree: snapshot steps, one step per tick, command or time window, `transaction`, `pause`                                                                                                                                                                                                                                           |
| `@reformer/core/devtools`                          | `reduxDevtools` — an app plugin for Redux DevTools: level commands and model writes in the log, time travel by live hydration, secrets and masked fields are not sent; `inspectApp` — app overview with values                                                                                                                                                                 |
| `@reformer/core/i18n`                              | localization without React: `defineIssueMessages`, `createLocaleLoader`, `createI18n`, `msg`                                                                                                                                                                                                                                                                                   |
| `@reformer/core/locale`                            | `loadCoreLocale` — built-in locales (`en`, `ru`), one chunk per language                                                                                                                                                                                                                                                                                                       |
| `@reformer/core/locale/en`, `/locale/ru`           | synchronous locale modules (SSR, tests)                                                                                                                                                                                                                                                                                                                                        |
| `@reformer/core/locale/en.json`, `/locale/ru.json` | dictionaries as JSON                                                                                                                                                                                                                                                                                                                                                           |

## Links

- Documentation: [quick start](https://alexandrbukhtatyy.github.io/ReFormer/docs/getting-started/quick-start),
  [validation](https://alexandrbukhtatyy.github.io/ReFormer/docs/validation/overview),
  [behaviors](https://alexandrbukhtatyy.github.io/ReFormer/docs/behaviors/overview),
  [the model as an app store](https://alexandrbukhtatyy.github.io/ReFormer/docs/core-concepts/app-store),
  [the application: `createApp`](https://alexandrbukhtatyy.github.io/ReFormer/docs/app),
  [SSR](https://alexandrbukhtatyy.github.io/ReFormer/docs/app/ssr),
  [microfrontends](https://alexandrbukhtatyy.github.io/ReFormer/docs/app/microfrontends),
  [API reference](https://alexandrbukhtatyy.github.io/ReFormer/docs/api)
- Recipes for AI assistants: [`docs/llms`](./docs/llms) (start with
  [`39-overview.md`](./docs/llms/39-overview.md)); they ship in the package together with `llms.txt`
- MCP server for AI assistants: [`@reformer/mcp`](https://www.npmjs.com/package/@reformer/mcp)

## License

MIT
