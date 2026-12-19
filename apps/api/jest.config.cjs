module.exports = {
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.test.cjs'],
  // The server's default model would make every test that expects the template call a model.
  setupFiles: ['<rootDir>/test/no-default-route.cjs'],
};
