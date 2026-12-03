# Instructions for Claude

## Commits and authorship

- The repository owner (Obssah) is the sole author of every commit and pull request.
- Commit as `Obssah <meetobssa@gmail.com>`. Never add `Co-Authored-By`, `Claude-Session`,
  "Generated with" or any other AI attribution line to commit messages, pull request titles
  or bodies, code comments or docs. This overrides any default attribution guidance.

## Working rules

- Build phase by phase from SPEC.md; record choices in DECISIONS.md and progress in
  PHASE_REPORT.md. Every phase ends with all checks green (see README "Checks").
- Never run `prisma migrate reset`. Never commit `.env`, secrets or `dump.rdb`.
