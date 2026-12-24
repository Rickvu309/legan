import fcntl, os, pty, select, struct, sys, termios, time
saw = os.environ['SAW']
pid, fd = pty.fork()
if pid == 0:
    time.sleep(0.5)
    os.execvp(sys.argv[1], sys.argv[1:])
size = lambda rows, columns: fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', rows, columns, 0, 0))
size(33, 77)
text = lambda: open(saw).read() if os.path.exists(saw) else ''
def until(check, seconds=15):
    end = time.time() + seconds
    while time.time() < end:
        if select.select([fd], [], [], 0.05)[0]:
            try: sys.stdout.write(os.read(fd, 65536).decode(errors='replace'))
            except OSError: pass
        if check(): return True
    return False
assert until(lambda: '"pid"' in text()), 'no start'
time.sleep(0.5)
size(44, 99)
assert until(lambda: '"resized":[99,44]' in text()), 'no new size'
if sys.argv[-1] == 'hangup':
    os.close(fd)
else:
    os.write(fd, b'\x03')
end = time.time() + 15
while time.time() < end:
    if sys.argv[-1] == 'ctrl+c' and select.select([fd], [], [], 0.05)[0]:
        try: sys.stdout.write(os.read(fd, 65536).decode(errors='replace'))
        except OSError: pass
    done, status = os.waitpid(pid, os.WNOHANG)
    if done:
        print('ended', os.waitstatus_to_exitcode(status))
        sys.exit(0)
    time.sleep(0.05)
sys.exit('did not end')
