# Working on Saathi

Read `SPEC.md` for what we build and `ROADMAP.md` for where we are.

## Branches

- `main` always works. Never build a feature directly on it.
- Each feature gets its own branch from the latest `main`, named `feature/<name>`. Fixes use `fix/<name>`.
- Commit and push the branch after every working step.
- Merge into `main` only when `npm run typecheck`, `npm test` and `npm run build` pass, and the owner has tested it on the Windows laptop and said it works.
- Merge with `git merge --no-ff` so the daily commits stay in the history. Do not squash or rebase pushed commits.
- Update `ROADMAP.md` in the same branch as the feature.

## Rules

- Never commit keys, tokens or private chats.
- Before changing code that calls Sarvam, read https://docs.sarvam.ai/api/developer-tools/build-with-ai.md and look up models and parameters there.
- Nothing is sent without the user's approval of that exact message.
