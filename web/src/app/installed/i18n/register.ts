import i18next from 'i18next';
import { bundlesFrom } from '../../../i18n/bundles';
import '../../i18n/register';

const bundles = bundlesFrom(import.meta.glob('./*.json', { eager: true, import: 'default' }));
for (const [lang, bundle] of Object.entries(bundles)) {
  i18next.addResourceBundle(lang, 'installed', bundle);
}
