# tests/security/fixtures

SYNTHETIC, DELIBERATELY MALICIOUS samples used only by `tests/security/*.test.mjs` to prove each scanner rule fires,
and a `clean/` tree that must pass. Nothing here is real: hosts are invented, no secrets exist (secret-shaped and
invisible-character cases are generated at test time into a temp directory so that no secret-looking string or hidden
character is committed).

These directories are excluded from the repo scan by the `.eba-scan-fixture` marker file and by path
(`tests/security/fixtures/`); `scripts/security-scan.mjs` only reads them when a test passes `includeFixtures: true`.
Never copy anything from here into skills/, agents/ or connectors/.
