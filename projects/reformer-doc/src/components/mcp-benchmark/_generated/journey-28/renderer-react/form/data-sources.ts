/**
 * Справочники формы «Быстрый заказ» — варианты полей выбора. TS-схема кладёт их в
 * `componentProps.options`, реестр renderer-json регистрирует под теми же именами
 * (`$dataSource(NAME)` в схеме).
 */
import type { FormModel } from '@reformer/core';
import { onChange } from '@reformer/core/behaviors';
import { signal } from '@reformer/core/signals';
import type { Order } from './model';

/** Вариант поля выбора. */
export interface DataSourceOption {
  value: string;
  label: string;
}

/**
 * Варианты — с сервера: GET /api/cities.
 * @load /api/cities
 */
export const DELIVERY_ADDRESS_CITY_OPTIONS = signal<DataSourceOption[]>([]);

/**
 * Варианты — с сервера: GET /api/streets?city={deliveryAddress.city}.
 * @load /api/streets?city={deliveryAddress.city}
 */
export const DELIVERY_ADDRESS_STREET_OPTIONS = signal<DataSourceOption[]>([]);

/**
 * Варианты справочника с сервера: `GET url` → `{ value, label }`. Сбой или отменённый запрос —
 * пустой список: поле выбора остаётся без вариантов, а не роняет форму.
 */
async function fetchOptions(
  url: string,
  signal?: AbortSignal,
  keys: { value: string; label: string } = { value: 'value', label: 'label' }
): Promise<DataSourceOption[]> {
  try {
    const response = await fetch(url, { signal });
    if (!response.ok) return [];
    const items: unknown = await response.json();
    if (!Array.isArray(items)) return [];
    return items.map((item: Record<string, unknown>) => ({
      value: String(item[keys.value]),
      label: String(item[keys.label]),
    }));
  } catch {
    return [];
  }
}

/**
 * Справочники формы «Быстрый заказ» с сервера: загрузка при открытии формы и заново, когда
 * меняется поле, от которого справочник зависит; выбранное значение, которого нет среди новых
 * вариантов, сбрасывается. Зовёт поведение формы.
 */
export function connectDataSources(model: FormModel<Order>): void {
  void fetchOptions('/api/cities', undefined).then((options) => {
    DELIVERY_ADDRESS_CITY_OPTIONS.value = options;
  });

  // DELIVERY_ADDRESS_STREET_OPTIONS — по `deliveryAddress.city`.
  const loadDeliveryAddressStreetOptions = async (signal: AbortSignal): Promise<void> => {
    const options = model.deliveryAddress.city
      ? await fetchOptions(
          `/api/streets?city=${encodeURIComponent(String(model.deliveryAddress.city ?? ''))}`,
          signal
        )
      : [];
    if (signal.aborted) return;
    DELIVERY_ADDRESS_STREET_OPTIONS.value = options;
    if (
      model.deliveryAddress.street &&
      !options.some((option) => option.value === model.deliveryAddress.street)
    ) {
      model.deliveryAddress.street = '';
    }
  };
  onChange(
    model.$.deliveryAddress.city,
    (_value, { signal }) => void loadDeliveryAddressStreetOptions(signal),
    {
      debounce: 300,
      immediate: true,
    }
  );
}
