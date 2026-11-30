# Contributing to MZSH

Use the repository's exact Bun and tool pins from `mise.toml` and `package.json`. Run focused tests while developing, then run `bun run validate` and `lefthook run pre-commit` before requesting review.

Keep TypeScript strict with zero `any`, zero suppression directives, and zero code comments in `.ts` and sourced `.zsh` files (only line-1 shebangs are allowed on executable scripts). Keep every `.ts` file at 399 lines or fewer and keep at most 10 `.ts` files directly inside any single folder. Keep changes within the managed-shell ownership boundary and use checkout-local commands such as `bun run mzsh -- audit` in examples.

For profile-switcher apps (`agyp`, `claudep`, `railwayp`, and new switchers), read [Profile-switcher apps](../architecture/profile-switcher-apps.md), [Register a profile-switcher app](../guide/register-a-profile-switcher-app.md), and [Profile Switchers](../reference/profile-switchers.md) before making changes.
