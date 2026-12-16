if (import.meta.env.MODE === 'system' && !location.hash) history.replaceState(null, '', location.pathname + location.search + '#/design-system')
