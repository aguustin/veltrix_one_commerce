import next from '@commerce/config/eslint/next';

export default [
  ...next,
  // Las historias muestran textos de ejemplo; los componentes los reciben por props o UiProvider.
  { files: ['src/stories/**'], rules: { 'i18next/no-literal-string': 'off' } },
];
