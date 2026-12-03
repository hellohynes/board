// Dev-only check (npm run lint:css). Reads the CSS source and the inline <style> in the built page.
const P = '@dialpad/stylelint-plugin-dialtone';
export default {
  plugins: [P],
  rules: {
    [`${P}/no-base-color-tokens`]: true,
    [`${P}/no-deprecated-size-tokens`]: true,
    [`${P}/no-deprecated-space-tokens`]: true,
    [`${P}/no-deprecated-success-tokens`]: true,
    [`${P}/no-mixins`]: true,
    [`${P}/use-dialtone-tokens`]: true,
    // the plugin does not look at colors: no hex, no rgb/hsl, no color keywords
    'color-no-hex': true,
    'color-named': 'never',
    'function-disallowed-list': ['rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch'],
  },
  overrides: [{ files: ['**/*.html'], customSyntax: 'postcss-html' }],
};
