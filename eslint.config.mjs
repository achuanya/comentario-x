// @ts-check
import eslint from '@eslint/js';
import tsESLint from 'typescript-eslint';
import angular from 'angular-eslint';
import pluginCypress from 'eslint-plugin-cypress';
import pluginNoOnlyTests from 'eslint-plugin-no-only-tests';

export default tsESLint.config(
    // Generated code, build output and coverage reports. Kept global: a per-section ignores only holds for that one
    // section, so anything added later would trip over the generated API client
    {
        ignores: [
            'build/**',
            '**/coverage/**',
            'frontend/generated-api/**',
        ],
    },

    // Everything Typescript. A separate `import type` from a module is fine: merging it into the value import would
    // only blur what's type-only
    {
        files: ['frontend/**/*.ts', 'embed/**/*.ts', 'shared/**/*.ts', 'cypress/**/*.ts'],
        rules: {
            'no-duplicate-imports': ['error', {allowSeparateTypeImports: true}],
        },
    },

    // Frontend Typescript
    {
        files: ['frontend/**/*.ts'],
        extends: [
            eslint.configs.recommended,
            ...tsESLint.configs.recommended,
            ...tsESLint.configs.stylistic,
            ...angular.configs.tsRecommended,
        ],
        processor: angular.processInlineTemplates,
        plugins: {
            'no-only-tests': pluginNoOnlyTests,
        },
        rules: {
            '@angular-eslint/component-selector': [
                'error',
                {
                    type: 'element',
                    prefix: 'app',
                    style: 'kebab-case',
                },
            ],
            '@angular-eslint/directive-selector': [
                'error',
                {
                    type: 'attribute',
                    prefix: 'app',
                    style: 'camelCase',
                },
            ],
            '@angular-eslint/prefer-on-push-component-change-detection': 'off',
            '@typescript-eslint/no-explicit-any': 'off',
            'brace-style': 'error',
            'no-only-tests/no-only-tests': ['error', {focus: ['only', 'skip']}],
            curly: ['error', 'all'],
            quotes: ['error', 'single'],
            semi: ['error', 'always'],
        },
    },

    // Frontend HTML templates
    {
        files: ['frontend/**/*.html'],
        extends: [
            ...angular.configs.templateRecommended,
            ...angular.configs.templateAccessibility,
        ],
    },

    // Embed typescript, and the framework-free code it shares with the frontend
    {
        files: ['embed/**/*.ts', 'shared/**/*.ts'],
        extends: [
            eslint.configs.recommended,
            ...tsESLint.configs.recommended,
            ...tsESLint.configs.stylistic,
        ],
        plugins: {
            'no-only-tests': pluginNoOnlyTests,
        },
        rules: {
            '@typescript-eslint/no-explicit-any': 'off',
            'brace-style': 'error',
            'no-only-tests/no-only-tests': ['error', {focus: ['only', 'skip'], functions: ['fdescribe', 'fit', 'xdescribe', 'xit', 'xtest']}],
            curly: ['error', 'all'],
            quotes: ['error', 'single'],
            semi: ['error', 'always'],
        },
    },

    // Cypress Typescript
    {
        files: ['cypress/**/*.ts'],
        extends: [
            eslint.configs.recommended,
            ...tsESLint.configs.recommended,
            ...tsESLint.configs.stylistic,
            pluginCypress.configs.recommended,
        ],
        plugins: {
            'no-only-tests': pluginNoOnlyTests,
        },
        rules: {
            '@typescript-eslint/no-explicit-any': 'off',
            '@typescript-eslint/no-unused-expressions': 'off',
            'cypress/no-and': 'error',
            'cypress/no-assigning-return-values': 'error',
            'cypress/no-async-before': 'error',
            'cypress/no-chained-get': 'error',
            'cypress/no-debug': 'error',
            'cypress/no-force': 'error',
            'cypress/no-pause': 'error',
            // Debounces, live-update propagation and "nothing arrives" assertions have no event to wait for, so fixed
            // waits are the only option
            'cypress/no-unnecessary-waiting': 'off',
            // Some custom commands in re-yield their subject on purpose
            'cypress/unsafe-to-chain-command': 'off',
            'no-empty-pattern': 'off',
            'no-only-tests/no-only-tests': ['error', {focus: ['only', 'skip'], functions: ['xcontext', 'xdescribe', 'xit', 'xspecify']}],
            quotes: ['error', 'single'],
            semi: ['error', 'always'],
        },
    },
);
