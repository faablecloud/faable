import js from "@eslint/js";
import tsPlugin from "@typescript-eslint/eslint-plugin";
import tsParser from "@typescript-eslint/parser";
import prettierConfig from "eslint-config-prettier";
import globals from "globals";
import faable from "./eslint/product-boundaries.js";

export default [
  {
    ignores: ["dist/**", "packages/*/dist/**", "node_modules/**", "**/.next/**"],
  },
  js.configs.recommended, // Configuración básica de ESLint
  {
    files: ["**/*.js", "**/*.jsx", "**/*.ts", "**/*.tsx"],
    languageOptions: {
      parser: tsParser, // Parser para TypeScript
      sourceType: "module",
      globals: {
        // Define las variables globales del entorno del navegador
        ...globals.node,
      },
    },
    plugins: {
      "@typescript-eslint": tsPlugin,
    },
    rules: {
      ...tsPlugin.configs.recommended.rules, // Reglas de TypeScript
      "no-console": ["error", { allow: ["warn", "error"] }], // Prohíbe console.log pero permite otros métodos
      "no-redeclare": "off", // TypeScript handles this and TypeBox patterns trigger it
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
      "@typescript-eslint/no-explicit-any": "off", // This codebase uses 'any' in test helpers and some plugins
      "@typescript-eslint/no-this-alias": "off", // Fastify decorators frequently use 'const req = this'
    },
  },
  {
    // A product sees the core only through @faable/cli-kit (eslint/product-boundaries.js).
    files: ["src/**/*.ts", "packages/*/src/**/*.ts"],
    plugins: { faable },
    rules: { "faable/product-boundaries": "error" },
  },
  {
    files: ["examples/**/*.{js,ts}"],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
      "no-console": "off",
    },
  },
  prettierConfig,
];
