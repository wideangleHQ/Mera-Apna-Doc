/** End-to-end tests against a real Postgres database (meraapnadoc_test). Run `npm run db:dev` first. */
module.exports = {
  rootDir: '..',
  testRegex: 'test/.*\.e2e-spec\.ts$',
  transform: { '^.+\.ts$': 'ts-jest' },
  moduleFileExtensions: ['js', 'json', 'ts'],
  testEnvironment: 'node',
  globalSetup: '<rootDir>/test/global-setup.ts',
  setupFiles: ['<rootDir>/test/test-env.ts'],
  testTimeout: 30000,
};
