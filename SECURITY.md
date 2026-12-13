# Security policy

## Supported versions

tickback is pre-1.0: only the latest release on `master` receives fixes.

## Reporting a vulnerability

Please **do not open a public issue**. Use [GitHub private vulnerability reporting](https://github.com/jnr-rodrigues/tickback/security/advisories/new) instead. You should get a first response within 7 days.

## Known limitations (by design)

tickback is peer-to-peer and every client runs the full simulation. A modified client can therefore read state it should not see (e.g. players hidden by fog or bushes). Strong anti-cheat would require an authoritative server, which is out of scope. Ranked results are protected differently: both peers submit replays and the matchmaker re-simulates them before updating ratings.
