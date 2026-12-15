# Keyboard-initiated changes never animate

The design system tracks whether the last input was a key or a pointer. Layers opened, collapsed or toggled from the keyboard appear in their final state at once; the same actions done with the pointer animate. We chose this over animating everything because keyboard actions repeat many times a day, and motion there reads as lag. Animating nothing would lose the spatial cues that help pointer users. The same signal decides the focus ring, which shows only after Tab or arrow-key navigation.
