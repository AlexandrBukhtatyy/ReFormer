import { describe, it, expect, vi } from 'vitest';
import { forwardRef } from 'react';
import { signal } from '@preact/signals-core';
import {
  bindFieldProps,
  getFieldAdapter,
  hasInlineLabel,
  type FieldAdapter,
} from './field-adapter';
import { bindControlledFieldProps } from '../../../render/field-adapter';
import { resolveFieldHandle, type FieldHandle } from './field-handle';

const seam = (value: unknown = null) => ({
  value,
  onChange: vi.fn<(v: unknown) => void>(),
  onBlur: vi.fn<() => void>(),
});

/** Источник значения неуправляемой привязки — как у ноды поля. */
const signalSource = (initial: unknown) => ({ value: signal(initial) });

describe('bindFieldProps', () => {
  it('без адаптера: value-based seam как есть, componentProps сохраняются', () => {
    const s = seam('hello');
    const props = bindFieldProps(undefined, s, { placeholder: 'X' });

    expect(props.value).toBe('hello');
    expect(props.placeholder).toBe('X');
    (props.onChange as (v: unknown) => void)('world');
    expect(s.onChange).toHaveBeenCalledWith('world');
    expect(props.onBlur).toBe(s.onBlur);
  });

  it('срезает strip адаптера', () => {
    const props = bindFieldProps({ strip: ['mask'] }, seam(), { mask: '99', placeholder: 'p' });

    expect('mask' in props).toBe(false);
    expect(props.placeholder).toBe('p');
  });

  // ReFormer-66d: подпись, описание и обязательность рисует обёртка поля. Нативный `required` на
  // `<input>` включал проверку браузера, и она блокировала отправку раньше валидации формы.
  it('срезает props обёртки: label, description, required, labelTooltip', () => {
    const wrapperProps = { label: 'Имя', description: 'd', required: true, labelTooltip: 'hint' };

    for (const adapter of [undefined, { valueProp: 'checked' }]) {
      const props = bindFieldProps(adapter, seam(), { ...wrapperProps, placeholder: 'p' });

      for (const key of Object.keys(wrapperProps)) expect(key in props).toBe(false);
      expect(props.placeholder).toBe('p');
    }
  });

  it('контрол с inline-подписью получает label и required, но не description и labelTooltip', () => {
    const InlineControl = Object.assign(() => null, { reformerLayout: 'inline-label' });
    const props = bindFieldProps(
      undefined,
      seam(),
      { label: 'Согласен', required: true, description: 'd', labelTooltip: 'hint' },
      InlineControl
    );

    expect(props.label).toBe('Согласен');
    expect(props.required).toBe(true);
    expect('description' in props).toBe(false);
    expect('labelTooltip' in props).toBe(false);
  });

  it('адаптер: valueProp/changeProp/fromEmit/toValue', () => {
    const adapter: FieldAdapter = {
      valueProp: 'checked',
      changeProp: 'onCheckedChange',
      fromEmit: (c) => c === true,
      toValue: (v) => v ?? false,
    };
    const s = seam(undefined);
    const props = bindFieldProps(adapter, s, {});

    expect(props.checked).toBe(false);
    expect('value' in props).toBe(false);
    expect('onChange' in props).toBe(false);
    (props.onCheckedChange as (c: unknown) => void)('indeterminate');
    expect(s.onChange).toHaveBeenCalledWith(false);
  });

  it('fromEmit получает прочие props контрола', () => {
    const fromEmit = vi.fn((v: unknown) => v);
    const props = bindFieldProps({ fromEmit }, seam(), { options: [1], labelTooltip: 'x' });
    (props.onChange as (v: unknown) => void)('a');
    expect(fromEmit).toHaveBeenCalledWith('a', { options: [1] });
  });

  it('bindBlur заменяет onBlur', () => {
    const s = seam();
    const props = bindFieldProps(
      { bindBlur: (onBlur) => ({ onOpenChange: (open: boolean) => !open && onBlur() }) },
      s,
      {}
    );
    expect('onBlur' in props).toBe(false);
    (props.onOpenChange as (o: boolean) => void)(false);
    expect(s.onBlur).toHaveBeenCalledTimes(1);
  });

  it('seam перекрывает одноимённые componentProps', () => {
    const props = bindFieldProps(undefined, seam('real'), { value: 'stale' });
    expect(props.value).toBe('real');
  });

  // Управляемая ветка — общая с рендерерами схемы на других слоях представления: одна схема
  // даёт контролу одни и те же props в React, Vue и Angular.
  it('управляемая ветка совпадает с нейтральной привязкой bindControlledFieldProps', () => {
    const adapter: FieldAdapter = {
      valueProp: 'checked',
      changeProp: 'onCheckedChange',
      toValue: (value) => value === true,
      strip: ['mask'],
    };
    const componentProps = { label: 'L', mask: '9', placeholder: 'p' };
    const s = seam(true);
    const react = bindFieldProps(adapter, s, componentProps);
    const neutral = bindControlledFieldProps(adapter, s, componentProps);

    expect(Object.keys(react)).toEqual(Object.keys(neutral));
    expect(react.checked).toBe(neutral.checked);
    expect(react.onBlur).toBe(neutral.onBlur);
    (react.onCheckedChange as (v: unknown) => void)(false);
    (neutral.onCheckedChange as (v: unknown) => void)(true);
    expect(s.onChange.mock.calls).toEqual([[false], [true]]);
  });

  const uncontrolled: FieldAdapter = {
    uncontrolled: true,
    fromEmit: (e) => (e as { target: { value: string } }).target.value,
    toValue: (v) => v ?? '',
  };

  it('uncontrolled без ноды в seam — управляемая привязка', () => {
    const props = bindFieldProps(uncontrolled, seam('Анна'));
    expect(props.value).toBe('Анна');
    expect(props.ref).toBeUndefined();
  });

  it('uncontrolled с нодой: defaultValue и ref вместо value, seam.value не читается', () => {
    const control = signalSource(null);
    const read = vi.fn(() => 'Анна');
    const s = {
      ...seam(),
      control,
      get value() {
        return read();
      },
    };
    const props = bindFieldProps(uncontrolled, s, { placeholder: 'Имя' });
    expect(props).not.toHaveProperty('value');
    expect(props.defaultValue).toBe('');
    expect(props.placeholder).toBe('Имя');
    expect(typeof props.ref).toBe('function');
    expect(read).not.toHaveBeenCalled();
    (props.onChange as (e: unknown) => void)({ target: { value: 'Пётр' } });
    expect(s.onChange).toHaveBeenCalledWith('Пётр');
    // Ссылка стабильна между рендерами: React не переподключает элемент.
    expect(bindFieldProps(uncontrolled, s).ref).toBe(props.ref);
  });

  it('uncontrolled чекбокс — defaultChecked', () => {
    const adapter: FieldAdapter = { uncontrolled: true, valueProp: 'checked', toValue: Boolean };
    const props = bindFieldProps(adapter, { ...seam(), control: signalSource(1) });
    expect(props.defaultChecked).toBe(true);
    expect(props).not.toHaveProperty('checked');
  });

  it('uncontrolled без toValue и fromEmit — значение и эмит как есть', () => {
    const s = { ...seam(), control: signalSource('Анна') };
    const props = bindFieldProps({ uncontrolled: true }, s);

    expect(props.defaultValue).toBe('Анна');
    (props.onChange as (v: unknown) => void)('Иван');
    expect(s.onChange).toHaveBeenCalledWith('Иван');
    expect(props.onBlur).toBe(s.onBlur);
  });

  it('uncontrolled с valueProp без default-пропа и своим bindBlur', () => {
    const s = { ...seam(), control: signalSource('x') };
    const adapter: FieldAdapter = {
      uncontrolled: true,
      valueProp: 'files',
      bindBlur: (onBlur) => ({ onFocusOut: onBlur }),
    };
    const props = bindFieldProps(adapter, s);

    expect(props).not.toHaveProperty('defaultValue');
    expect(props).not.toHaveProperty('files');
    expect(props.onFocusOut).toBe(s.onBlur);
    expect(props).not.toHaveProperty('onBlur');
    expect(typeof props.ref).toBe('function');
  });
});

describe('hasInlineLabel', () => {
  it('читает статику reformerLayout у функции и у forwardRef-объекта', () => {
    const fn = Object.assign(() => null, { reformerLayout: 'inline-label' });
    const ref = Object.assign(
      forwardRef(() => null),
      { reformerLayout: 'inline-label' }
    );

    expect(hasInlineLabel(fn)).toBe(true);
    expect(hasInlineLabel(ref)).toBe(true);
    expect(hasInlineLabel(() => null)).toBe(false);
    expect(hasInlineLabel('input')).toBe(false);
    expect(hasInlineLabel(undefined)).toBe(false);
  });
});

describe('getFieldAdapter', () => {
  it('читает статику reformerAdapter у функции и у forwardRef-объекта', () => {
    const adapter: FieldAdapter = { valueProp: 'checked' };
    const Fn = Object.assign(() => null, { reformerAdapter: adapter });
    const Fwd = Object.assign(
      forwardRef(() => null),
      { reformerAdapter: adapter }
    );

    expect(getFieldAdapter(Fn)).toBe(adapter);
    expect(getFieldAdapter(Fwd)).toBe(adapter);
    expect(getFieldAdapter(() => null)).toBeUndefined();
    expect(getFieldAdapter('input')).toBeUndefined();
    expect(getFieldAdapter(undefined)).toBeUndefined();
  });
});

describe('resolveFieldHandle', () => {
  it('DOM-узел → базовый FieldHandle, делегирующий на узел', () => {
    const el = { nodeType: 1, focus: vi.fn(), blur: vi.fn(), scrollIntoView: vi.fn() };
    const handle = resolveFieldHandle({ current: el }) as FieldHandle;

    handle.focus();
    handle.scrollIntoView({ block: 'center' });
    expect(el.focus).toHaveBeenCalledTimes(1);
    expect(el.scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
    expect(handle.getElement()).toBe(el);
  });

  it('handle композита → как есть', () => {
    const rich = { open: vi.fn() };
    expect(resolveFieldHandle({ current: rich })).toBe(rich);
  });

  it('пустой ref → null-safe базовый handle, подхватывающий узел позже', () => {
    const inner: { current: unknown } = { current: null };
    const handle = resolveFieldHandle(inner) as FieldHandle;

    expect(handle.getElement()).toBeNull();
    expect(() => handle.focus()).not.toThrow();
    const el = { nodeType: 1, focus: vi.fn() };
    inner.current = el;
    handle.focus();
    expect(el.focus).toHaveBeenCalledTimes(1);
  });
});
