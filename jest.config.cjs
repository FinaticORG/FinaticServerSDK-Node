module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  roots: ["<rootDir>/tests"],
  testMatch: ["**/__tests__/**/*.ts", "**/?(*.)+(spec|test).ts"],
  testPathIgnorePatterns:
    process.env.FINATIC_INTEGRATION === "1" ? [] : ["<rootDir>/tests/integration/"],
  testTimeout: process.env.FINATIC_INTEGRATION === "1" ? 120000 : 10000,
  moduleNameMapper: { "^@finatic/server-node$": "<rootDir>/src/index.ts" },
  moduleFileExtensions: ["ts", "js", "json"],
  transform: {
    "^.+\\.ts$": [
      "ts-jest",
      {
        useESM: false,
        tsconfig: "<rootDir>/tsconfig.jest.json",
      },
    ],
    "^.+\\.js$": [
      "ts-jest",
      {
        useESM: false,
        tsconfig: "<rootDir>/tsconfig.jest.json",
      },
    ],
  },
  transformIgnorePatterns: ["/node_modules/(?!(uuid)/)"],
  collectCoverageFrom: [
    "src/FinaticServer.ts",
    "src/helpers/**/*.ts",
    "src/config.ts",
    "src/utils/**/*.ts",
    "src/index.ts",
    "src/webhooks.ts",
    "src/core/**/*.ts",
    "src/realtime/**/*.ts",
    "!src/**/*.d.ts",
    "!src/**/*.test.ts",
    "!src/**/*.spec.ts",
    // Generated OpenAPI legacy wrappers — covered by smoke tests, excluded from gate denominator.
    "!src/openapi/**",
    "!src/openapi-legacy/**",
  ],
  coverageDirectory: "coverage",
  coverageReporters: ["text", "lcov"],
  // Gate sits ~2 points under measured actual (stmts 90.8, branches 82.4, funcs 82.6, lines 91.3); covers the hand-written runtime incl. webhooks and core/realtime.
  coverageThreshold: {
    global: {
      branches: 80,
      functions: 80,
      lines: 89,
      statements: 89,
    },
  },
};
