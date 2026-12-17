/**
 * Контракт хоста и ремоутов демо микрофронтенда — то, что в настоящем проекте лежало бы общим
 * пакетом (`@acme/app-contract`): типы лиц, которые хост даёт ремоутам, токены зависимостей и форма
 * точки монтирования.
 *
 * Ремоут типизирует приложение хоста контрактом, а не `typeof app` хоста: регистрация типа
 * (`Register` из `@reformer/core/app`) описывает только приложение хоста, и ремоут её не видит.
 * Контракт ничего не знает о том, как хост собран (`createDemoApp`): хост проверяет совместимость
 * своего приложения с {@link HostApp} при передаче его в `mount` — это проверка типов хоста.
 */
import { defineToken, type AppApi, type FaceOf, type Token } from '@reformer/core/app';
import { AuthToken, type AuthState } from '@reformer/core/auth';
import type { LanguageToken } from '@reformer/core/language';
import type { NotificationsToken } from '@reformer/core/notifications';
import type { PermissionsToken } from '@reformer/core/permissions';
import type { RouterToken } from '@reformer/core/router';
import type { Theme } from '@reformer/core/theme';

/** Роль пользователя хоста. */
export type HostRole = 'admin' | 'viewer';

/** Пользователь, которого вход хоста отдаёт ремоутам. */
export interface HostUser {
  /** Имя для входа. */
  readonly login: string;
  /** Имя для показа. */
  readonly name: string;
  /** Роль: от неё зависят права. */
  readonly role: HostRole;
}

/** Лицо уровня входа хоста с пользователем контракта. */
export type HostAuth = AuthState<HostUser>;

/**
 * Вход хоста зависимостью уровня ремоута — с типом пользователя контракта.
 *
 * Ключ — ключ токена входа ядра (`reformer/auth@1`): токены сравниваются по ключу, поэтому
 * зависимость находит уровень входа хоста (или своего приложения ремоута, запущенного отдельно), а
 * `ctx.deps.auth.user` типизирован {@link HostUser}, а не `unknown`.
 */
export const HostAuthToken: Token<HostAuth> = defineToken<HostAuth>(AuthToken.id);

/** Лица уровней, которые хост даёт ремоутам. */
export interface HostApp extends AppApi {
  /** Тема страницы: одиночка, общая с хостом. */
  readonly theme: Omit<Theme, 'dispose'>;
  /** Язык страницы: ремоут добавляет к нему свои словари (`extend`). */
  readonly language: FaceOf<typeof LanguageToken>;
  /** Вход хоста. */
  readonly auth: HostAuth;
  /** Права вошедшего. */
  readonly permissions: FaceOf<typeof PermissionsToken>;
  /** Уведомления: показывает хост. */
  readonly notifications: FaceOf<typeof NotificationsToken>;
  /** Маршрутизатор хоста: ремоут работает с его видом `scope(base)`. */
  readonly router: FaceOf<typeof RouterToken>;
}

/** Размонтирование ремоута: снимает его дерево и его уровни, приложение хоста остаётся. */
export type Unmount = () => void;

/** Что хост передаёт ремоуту при монтировании. */
export interface RemoteMountOptions {
  /** Приложение хоста: готовый экземпляр, ремоут его не снимает. */
  readonly app: HostApp;
}

/**
 * Точка монтирования ремоута: `mount(element, { app }) → unmount`. Содержимое `element` — ремоута.
 */
export type RemoteMount = (
  element: HTMLElement,
  options: RemoteMountOptions
) => Unmount | Promise<Unmount>;

/** Модуль ремоута: встраивание в хост и запуск отдельно — со своим приложением. */
export interface RemoteModule {
  /** Встроить в хост: приложение — хоста. */
  readonly mount: RemoteMount;
  /** Запустить отдельно: своё корневое приложение с теми же уровнями, что дал бы хост. */
  readonly standalone: (element: HTMLElement) => Unmount | Promise<Unmount>;
}

/** Ремоуты демо: базовый путь в адресе хоста и модуль на странице. */
export const REMOTES = {
  billing: { base: '/billing', url: '/remotes/billing/billing.js' },
  reports: { base: '/reports', url: '/remotes/reports/main.js' },
} as const;

/** Имя ремоута демо. */
export type RemoteName = keyof typeof REMOTES;

/** Тип объектов прав ремоута счетов. */
export const INVOICE_SUBJECT = 'Invoice';

/** Тип объектов прав ремоута отчётов. */
export const REPORT_SUBJECT = 'Report';
