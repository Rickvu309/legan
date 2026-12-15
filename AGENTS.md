# Legan Design System

Storybook is the current deliverable. Start with the [glossary map](GLOSSARY-MAP.md) and follow the [app guide](app/AGENTS.md) when changing pages or components.

Work directly on `main`. Push directly to `origin/main` when publishing changes. Keep deployment manual, without CI or pull requests. Run `npm run deploy` in `app/` to publish Storybook to https://legan.app. The demo app and offline HTML exports stay local.

[LeganDsCli](cli/README.md) is a standalone development tool. The ts-packwerk modular monolith remains future work. Keep both out of the app build and deployment.
