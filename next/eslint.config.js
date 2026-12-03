import vueParser from 'vue-eslint-parser';
import dialtone from '@dialpad/eslint-plugin-dialtone';

// Every rule the Dialtone plugin ships, as an error, over .vue and .js files.
const rules = Object.fromEntries(Object.keys(dialtone.rules).map(name => [`dialtone/${name}`, 'error']));

export default [
  { ignores: ['dist/**', 'node_modules/**'] },
  {
    files: ['**/*.{js,vue}'],
    languageOptions: { parser: vueParser, parserOptions: { ecmaVersion: 'latest', sourceType: 'module' } },
    plugins: { dialtone },
    rules,
  },
];
