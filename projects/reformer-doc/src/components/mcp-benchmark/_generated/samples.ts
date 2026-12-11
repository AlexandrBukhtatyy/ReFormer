// Живые формы из батчей 20261210T144231Z-stage4-code-sonnet-core, 20261210T141149Z-stage4-code-sonnet-renderer-react, 20261210T150706Z-stage4-code-sonnet-renderer-json — пишет
// стенд замеров MCP (mcp-examples-docs.mjs), руками не править.
// Образец заполнения снимка — `sample` контракта запроса, ключи — пути модели.

export const MCP_SAMPLES: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  "journey-01": {"customerType":"person","contact.lastName":"Петров","contact.firstName":"Иван","email":"ivan@example.com","phone":"+7 (999) 123-45-67","birthDate":"1990-05-15","deliveryMethod":"pickup","items.0.title":"Ноутбук","items.0.quantity":1,"items.0.price":50000,"paymentMethod":"card","recipients.0.email":"ivan@example.com","agreeTerms":true},
  "journey-28": {"payerType":"person","contact.lastName":"Петров","contact.firstName":"Иван","email":"ivan@example.com","phone":"+7 (999) 123-45-67","birthDate":"1990-05-15","deliveryMethod":"pickup","items.0.title":"Ноутбук","items.0.quantity":1,"items.0.price":50000,"paymentMethod":"card","notifyTo.0.email":"ivan@example.com","agreeTerms":true},
  "journey-29": {"payerType":"person","contact.lastName":"Петров","contact.firstName":"Иван","email":"ivan@example.com","phone":"+7 (999) 123-45-67","birthDate":"1990-05-15","deliveryMethod":"pickup","items.0.title":"Ноутбук","items.0.quantity":1,"items.0.price":50000,"paymentMethod":"card","notifyTo.0.email":"ivan@example.com","agreeTerms":true},
};
