import { currentLanguage, translate } from '@/lib/i18n';

export function formatDisplayTime(value?: string): string {
  if (!value) {
    return translate('尚未更新');
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat(currentLanguage(), {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}
