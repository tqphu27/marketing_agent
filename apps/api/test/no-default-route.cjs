delete process.env.AI_DEFAULT_ROUTE;
// Cards in these tests add credit without paying; billing.test.cjs turns this off again.
process.env.FEATURE_SIMULATED_TOPUP = 'true';
