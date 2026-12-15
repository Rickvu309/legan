// Runs before the router reads the URL. `npm run system` builds a copy that opens on the design system page.
if (import.meta.env.MODE === 'system' && !location.hash) history.replaceState(null, '', location.pathname + location.search + '#/design-system')
