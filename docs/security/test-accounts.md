# Test accounts and credentials

Never store passwords, tokens, production connection strings, or a directory of
student login credentials in Git. Use the ignored environment files or a
secret manager.

- Create production administrators using the documented admin:create workflow.
- Use synthetic accounts in a disposable PostgreSQL database ending in _test.
- Supply DATABASE_URL and DIRECT_URL explicitly for real PostgreSQL tests;
  remote credential fallbacks were removed. Rotate the previously tracked
  database credential even if it was intended only for testing.
- For JavaScript demo account seeding, set DEMO_PASSWORD to a unique test-only
  password of at least 12 characters. Never reuse it in production.
- Legacy SQL demo fixtures contain known test password hashes. They are for
  disposable test databases only; do not execute them against a real deployment.
- The previous credential directory and seed defaults were tracked in Git.
  Review existing deployed accounts, rotate any previously shared password,
  revoke affected sessions, and disable unnecessary demo accounts before release.
  Removing a file does not remove credentials from Git history or deployed data.
- Do not run seed:prisma, seed:demo-roles, seed:demo-data, or legacy migrate-and-seed
  against production. Use the documented migration and address-only seed commands.

No credentials are listed here.
