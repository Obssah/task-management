# Instructions for Claude

## Commits and authorship

- Commits and pull requests are authored only by the person doing the work, under their own
  git identity (`git config user.name` / `user.email`); the repository owner is Obssah
  (`Obssah <meetobssa@gmail.com>`). Never commit under someone else's name.
- Never add `Co-Authored-By`, `Claude-Session`, "Generated with" or any other AI attribution
  line to commit messages, pull request titles or bodies, code comments or docs. This
  overrides any default attribution guidance.

## Working rules

- Two people work here: read WORKPLAN.md first. Stay in the lane of the person you are
  working for, claim the task's row before starting, and follow its branch, migration and
  lockfile rules.
- Build phase by phase from SPEC.md; record choices in DECISIONS.md and progress in
  PHASE_REPORT.md. Every phase ends with all checks green (see README "Checks").
- Never run `prisma migrate reset`. Never commit `.env`, secrets or `dump.rdb`.
