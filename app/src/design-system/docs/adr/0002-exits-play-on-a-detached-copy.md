# Exit animations play on a detached copy

Popovers, menus, dialogs, the Peek and the agent card animate out on a clone of their DOM. The real element unmounts immediately. We chose this over delaying unmount (an exit state or a transition library) because the parent owns whether an overlay is mounted, and delaying would mean every caller managing a closing state. With a clone, an exit never blocks clicks, because the clone takes no pointer events. Focus can also return at once. The clone starts from the element's current computed opacity and transform, so closing mid-entrance never jumps.
