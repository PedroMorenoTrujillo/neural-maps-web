# Current user instructions

The user has authorized local commits for traceability and requires Neural Maps versions to remain 0.x (never 1.0). GitHub authentication returned HTTP 401; the user subsequently said to work locally and revisit pushing tomorrow. Do not push, create remote repositories, publish npm packages or deploy until that is resumed with the user. Local edits, commits, dependency installation, builds and verification are authorized. The showcase must use real Neural UI v2 components wherever available.

This repository is independent. Production source must resolve other Neural Maps packages through their package exports, never through another repository's src or dist paths. The development directory contains private local tooling; the root package manifest retains release dependency versions. The previous monorepo at ../neural-maps is a historical backup, not an active source dependency.
