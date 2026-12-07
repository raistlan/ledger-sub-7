import type { Config } from "jest";

const config: Config = {
  preset: "ts-jest",
  testEnvironment: "jsdom",
  moduleNameMapper: {
    "^~/(.*)$": "<rootDir>/app/$1",
  },
  transform: {
    "^.+\\.tsx?$": ["ts-jest", {
      tsconfig: {
        jsx: "react-jsx",
        verbatimModuleSyntax: false,
        module: "CommonJS",
        moduleResolution: "bundler",
        types: ["jest", "node"],
        // Transpile only: type errors are caught by `npm run typecheck`, which
        // includes test files. Type-checking here tripled the suite time.
        isolatedModules: true,
      },
    }],
  },
  testMatch: ["**/*.test.ts", "**/*.test.tsx"],
};

export default config;
