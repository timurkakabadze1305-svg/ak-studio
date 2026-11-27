/** Ошибка с сообщением, которое можно показать мастеру как есть. */
export class UserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UserError';
  }
}

/** Ссылку не удалось прочитать из приложения: сайт запрещает это браузеру или нет сети. */
export class LinkBlockedError extends UserError {
  constructor(offline = false) {
    super(
      offline
        ? 'Нет интернета, поэтому ссылку открыть не получилось.'
        : 'Не получилось прочитать ссылку напрямую: сайт календаря не разрешает это приложению (так часто бывает ' +
            'в браузере, это называется CORS) или нет интернета. С вашими данными всё в порядке.',
    );
    this.name = 'LinkBlockedError';
  }
}

export function errorMessage(error: unknown): string {
  if (error instanceof UserError) return error.message;
  const detail = error instanceof Error ? error.message : String(error);
  return `Не получилось выполнить действие. ${detail}`;
}
