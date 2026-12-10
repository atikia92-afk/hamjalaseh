# GitHub synchronization

The user has given standing authorization to keep this project updated on GitHub after every authorized change. Follow this workflow without asking for permission again, unless the user explicitly instructs otherwise for the current task.

- After changing code, assets, documentation, or configuration, run the checks appropriate to the change and review the intended diff.
- Commit the completed task's changes and push them to this repository's existing GitHub remote before reporting completion. Preserve the existing branch workflow; use main when working on main.
- Stage only the intended task files. Preserve unrelated or concurrent work. Never include credentials, private runtime data, environment secrets, dependency caches, or temporary build/test output.
- Preserve the existing repository visibility. Never force-push, rewrite shared history, or overwrite another project's remote.
- Verify that the pushed remote branch points to the intended commit. If synchronization fails, report the failure clearly and preserve local changes for retry; do not claim that GitHub is current.
- A GitHub source backup is distinct from deployment. Follow the repository's existing deployment instructions; some projects deploy automatically when main changes.
