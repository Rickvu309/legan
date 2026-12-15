import './Kbd.css'

// kind: '' (outlined key cap), 'plain' (filled, inside menus) or 'on-accent' (on a primary button)
export const Kbd = ({ children, kind = '', ...props }) => <kbd className={'kbd ' + kind} {...props}>{children}</kbd>
