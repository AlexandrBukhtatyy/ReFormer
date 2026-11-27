// @vitest-environment happy-dom
/**
 * StepIndicator в DOM: клавиатура шага. `role="button"` обязывает к поведению нативной кнопки —
 * Enter и Space (ReFormer-d0j); SSR-тест (`form-wizard.test.tsx`) событий не видит. И прокрутка
 * плашки к текущему шагу, когда шаги не влезают в ширину.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { FormWizardIndicatorStepWithState } from '@reformer/cdk/form-wizard';
import { StepIndicator } from './index';

afterEach(cleanup);

const steps: FormWizardIndicatorStepWithState[] = [
  {
    number: 1,
    title: 'Кредит',
    icon: '1',
    isCurrent: false,
    isCompleted: true,
    canNavigate: true,
  },
  { number: 2, title: 'Данные', icon: '2', isCurrent: true, isCompleted: false, canNavigate: true },
  { number: 3, title: 'Итог', icon: '3', isCurrent: false, isCompleted: false, canNavigate: false },
];

function renderIndicator() {
  const goToStep = vi.fn(() => true);
  render(
    <StepIndicator
      steps={steps}
      goToStep={goToStep}
      currentStep={2}
      totalSteps={3}
      completedSteps={[1]}
    />
  );
  return goToStep;
}

describe('StepIndicator — клавиатура', () => {
  it('Space на доступном шаге переходит к нему и не прокручивает страницу', () => {
    const goToStep = renderIndicator();
    const target = screen.getByTestId('step-indicator-1');

    // Было: срабатывал только Enter.
    const notPrevented = fireEvent.keyDown(target, { key: ' ' });

    expect(goToStep).toHaveBeenCalledWith(1);
    expect(notPrevented).toBe(false);
  });

  it('Enter по-прежнему переходит к шагу', () => {
    const goToStep = renderIndicator();
    fireEvent.keyDown(screen.getByTestId('step-indicator-1'), { key: 'Enter' });
    expect(goToStep).toHaveBeenCalledWith(1);
  });

  it('недоступный шаг на Space и Enter не реагирует', () => {
    const goToStep = renderIndicator();
    const locked = screen.getByTestId('step-indicator-3');
    fireEvent.keyDown(locked, { key: ' ' });
    fireEvent.keyDown(locked, { key: 'Enter' });
    expect(goToStep).not.toHaveBeenCalled();
  });

  it('прочие клавиши не перехватываются (Tab уходит дальше)', () => {
    const goToStep = renderIndicator();
    const notPrevented = fireEvent.keyDown(screen.getByTestId('step-indicator-1'), { key: 'Tab' });
    expect(notPrevented).toBe(true);
    expect(goToStep).not.toHaveBeenCalled();
  });
});

/** Шаги с текущим `current`: шаги до него пройдены. */
const stepsAt = (current: number): FormWizardIndicatorStepWithState[] =>
  [1, 2, 3, 4, 5, 6].map((number) => ({
    number,
    title: `Шаг ${number}`,
    icon: String(number),
    isCurrent: number === current,
    isCompleted: number < current,
    canNavigate: number <= current,
  }));

/**
 * Раскладка плашки в 300 пикселей с шестью шагами по 150: happy-dom не считает раскладку, поэтому
 * размеры и прямоугольники заданы руками, а `scrollTo` плашки — шпион.
 */
function layOut(nav: HTMLElement, scrollLeft = 0) {
  Object.defineProperties(nav, {
    clientWidth: { configurable: true, value: 300 },
    scrollWidth: { configurable: true, value: 900 },
    scrollLeft: { configurable: true, value: scrollLeft },
  });
  nav.getBoundingClientRect = () => new DOMRect(0, 0, 300, 80);
  nav.querySelectorAll<HTMLElement>('[data-step-number]').forEach((el) => {
    const n = Number(el.dataset.stepNumber);
    el.getBoundingClientRect = () => new DOMRect((n - 1) * 150 - scrollLeft, 0, 150, 60);
  });
  const scrollTo = vi.fn();
  nav.scrollTo = scrollTo as unknown as HTMLElement['scrollTo'];
  return scrollTo;
}

describe('StepIndicator — шаги не влезают в ширину', () => {
  const indicator = (current: number) => (
    <StepIndicator
      steps={stepsAt(current)}
      goToStep={() => true}
      currentStep={current}
      totalSteps={6}
      completedSteps={stepsAt(current)
        .filter((s) => s.isCompleted)
        .map((s) => s.number)}
    />
  );

  it('плашка прокручивается по горизонтали, а не раздвигает раскладку', () => {
    render(indicator(1));
    expect(screen.getByTestId('step-indicator').className).toContain('overflow-x-auto');
  });

  it('новый текущий шаг за краем — плашка прокручивается к нему, окно — нет', () => {
    const windowScroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const { rerender } = render(indicator(1));
    const scrollTo = layOut(screen.getByTestId('step-indicator'));

    rerender(indicator(4));

    // Шаг 4 — с 450 по 600 пикселей: по центру плашки в 300 — прокрутка на 375.
    expect(scrollTo).toHaveBeenCalledWith({ left: 375, behavior: 'smooth' });
    expect(windowScroll).not.toHaveBeenCalled();
    windowScroll.mockRestore();
  });

  it('текущий шаг и так виден — плашка не двигается', () => {
    const { rerender } = render(indicator(1));
    const scrollTo = layOut(screen.getByTestId('step-indicator'));

    rerender(indicator(2));

    expect(scrollTo).not.toHaveBeenCalled();
  });
});
