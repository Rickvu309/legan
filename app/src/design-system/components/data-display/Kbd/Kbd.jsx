import './Kbd.css'

export const Kbd = ({ children, kind = '', ...props }) => <kbd className={'kbd ' + kind} {...props}>{children}</kbd>
