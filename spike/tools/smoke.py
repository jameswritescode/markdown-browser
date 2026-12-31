#!/usr/bin/env python3
"""Starts mdb with the tgk engine in a pseudo-terminal, and makes sure that it shows a document.

  smoke.py [--remote] <output folder>

tgk draws only in a terminal that answers its questions. This script is the smallest terminal that
tgk accepts: it says yes to the graphics commands, and answers the questions for the device
attributes, the cell size, and the colors. With --remote, it takes pixels only in the terminal
stream, as a terminal on a different computer does. The output folder gets a picture of the page.
"""
import base64, fcntl, glob, json, os, pty, re, select, shutil, signal, socket, struct
import subprocess, sys, tempfile, termios, time

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
REMOTE = "--remote" in sys.argv
OUT = os.path.abspath([a for a in sys.argv[1:] if not a.startswith("--")][0])
ROWS, COLS, CELL_W, CELL_H = 45, 140, 8, 18
START_S = 60

shutil.rmtree(OUT, ignore_errors=True)
os.makedirs(OUT)
# The path of a socket has a limit of about 100 characters, so the state gets a short folder.
STATE = tempfile.mkdtemp(prefix="mdb-", dir="/tmp")

SEQUENCE = re.compile(
    rb"\x1b_G(?P<keys>[^;\x1b]*)(?:;(?P<data>[^\x1b]*))?\x1b\\"  # graphics
    rb"|\x1b\](?P<osc>[^\x07\x1b]*)(?:\x07|\x1b\\)"
    rb"|\x1b[P_^X][^\x1b]*\x1b\\"
    rb"|\x1b\[(?P<csi>[<-?]?[0-9;:]*[ -/]*[@-~])"
)


class Terminal:
    def __init__(self, fd):
        self.fd, self.rest, self.open_keys = fd, b"", None
        self.graphics = self.pixels = 0
        self.media, self.titles = {}, []
        self.last = b""

    def answer(self, data):
        os.write(self.fd, data)

    def read(self, seconds):
        """Reads and answers for some time. False when mdb closed the terminal."""
        until = time.time() + seconds
        while (left := until - time.time()) > 0:
            if not select.select([self.fd], [], [], left)[0]:
                continue
            try:
                data = os.read(self.fd, 1 << 20)
            except OSError:
                return False
            if not data:
                return False
            self.take(data)
        return True

    def take(self, data):
        self.rest += data
        self.last = (self.last + data)[-20000:]
        end = 0
        for match in SEQUENCE.finditer(self.rest):
            end = match.end()
            if match["keys"] is not None:
                self.graphic(match["keys"], match["data"] or b"")
            elif match["csi"] is not None:
                self.control(match["csi"])
            elif match["osc"] is not None:
                self.system(match["osc"])
        start = self.rest.rfind(b"\x1b")
        self.rest = self.rest[start:] if start >= end else b""

    def control(self, csi):
        if csi in (b"c", b"0c"):
            self.answer(b"\x1b[?62;4c")
        elif csi == b"16t":
            self.answer(b"\x1b[6;%d;%dt" % (CELL_H, CELL_W))

    def system(self, osc):
        if osc in (b"10;?", b"11;?"):
            color = b"e6e6/eded/f3f3" if osc == b"10;?" else b"0d0d/1111/1717"
            self.answer(b"\x1b]" + osc[:2] + b";rgb:" + color + b"\x1b\\")
        elif osc.startswith(b"2;"):
            self.titles.append(osc[2:].decode())

    def graphic(self, text, data):
        self.graphics += 1
        keys = dict(part.split(b"=", 1) for part in text.split(b",") if b"=" in part)
        # Only the first part of a command in many parts has all the keys.
        more, first = keys.get(b"m") == b"1", self.open_keys or keys
        self.open_keys = first if more else None
        action, medium = first.get(b"a", b"t"), first.get(b"t", b"d")
        sends = action in (b"t", b"T", b"q", b"f")
        problem = None
        if sends and medium != b"d":
            problem = self.load(medium, data)
        if sends and action != b"q" and not problem:
            self.media[medium.decode()] = self.media.get(medium.decode(), 0) + 1
            self.pixels += len(data)
        if more or action == b"d" or b"i" not in first:
            return
        quiet = first.get(b"q", b"0")
        if quiet == b"2" or (quiet == b"1" and not problem):
            return
        self.answer(b"\x1b_Gi=" + first[b"i"] + b";" + (problem or b"OK") + b"\x1b\\")

    def load(self, medium, data):
        """Opens the shared memory or the file of the pixels, as a terminal on this computer does."""
        if REMOTE:
            return b"EBADF:not on this computer"
        name = base64.b64decode(data + b"=" * (-len(data) % 4)).decode()
        try:
            if medium == b"s":
                import _posixshmem

                fd = _posixshmem.shm_open(name, os.O_RDONLY, 0)
                _posixshmem.shm_unlink(name)
            else:
                fd = os.open(name, os.O_RDONLY)
                if medium == b"t":
                    os.unlink(name)
            self.pixels += os.fstat(fd).st_size
            os.close(fd)
        except (OSError, ImportError) as error:
            return f"ENOENT:{error}".encode()
        return None


def ask(terminal, *args):
    """Runs ctl.py, and reads the terminal in the meantime."""
    ctl = [sys.executable, os.path.join(ROOT, "spike", "tools", "ctl.py"), OUT, *args]
    child = subprocess.Popen(ctl, stdout=subprocess.PIPE, text=True)
    while child.poll() is None:
        terminal.read(0.05)
    return child.stdout.read().strip()


failures = []


def check(what, good, shown=""):
    print(f"{'ok  ' if good else 'FAIL'} {what}{f': {shown}' if shown != '' else ''}", flush=True)
    if not good:
        failures.append(what)
    return good


env = {k: v for k, v in os.environ.items() if not k.startswith(("REX_", "HERDR_", "TERM_PROGRAM", "TMUX", "CMUX_"))}
env.update(MDB_ENGINE="tgk", XDG_STATE_HOME=STATE, MDB_SPIKE_DEBUG=OUT, TERM="xterm-256color")
command = ["node", os.path.join(ROOT, "bin", "mdb"), os.path.join(ROOT, "docs", "showcase.md")]

pid, master = pty.fork()
if pid == 0:
    # mdb must not start before the terminal has its size.
    os.read(0, 1)
    os.execvpe(command[0], command, env)
fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack("HHHH", ROWS, COLS, COLS * CELL_W, ROWS * CELL_H))
os.write(master, b"\n")
terminal = Terminal(master)
exited = None
try:
    record, until, running = None, time.time() + START_S, True
    while running and not record and time.time() < until:
        running = terminal.read(0.2)
        for file in glob.glob(f"{STATE}/mdb/instances/*.json"):
            record = json.load(open(file))
    if check("the page is ready, and the pane has its record", record is not None):
        running = terminal.read(3)
        check("mdb runs", running)
        check("mdb sent frames", terminal.pixels > 1000, f"{terminal.media}, {terminal.pixels} bytes")
        check("the frames use the correct way", ("d" if REMOTE else "s") in terminal.media)
        title = ask(terminal, "eval", "document.title")
        check("the page shows the document", "showcase" in title.lower(), title)
        before = terminal.pixels
        # The reply comes while the terminal is read, so the other process must not wait for it.
        document = os.path.join(ROOT, "docs", "testing.md")
        sender = subprocess.Popen(
            [sys.executable, "-c", "import socket,sys;s=socket.socket(socket.AF_UNIX);s.settimeout(20);s.connect(sys.argv[1]);s.sendall(sys.argv[2].encode()+b'\\n');print(s.makefile().readline())",
             record["socket"], json.dumps({"cmd": "open", "path": document, "root": os.path.dirname(document), "heading": None, "mode": "tab"})],
            stdout=subprocess.PIPE, text=True)
        while sender.poll() is None:
            terminal.read(0.05)
        reply = sender.stdout.read().strip()
        check("a document opens through the control socket", '"ok":true' in reply, reply)
        terminal.read(1)
        check("the new document gets a frame", terminal.pixels > before)
        check("the terminal has the title", any(t.startswith("mdb \u00b7 ") for t in terminal.titles), terminal.titles)
        picture = os.path.join(OUT, "page.png")
        ask(terminal, "shot", picture)
        check("the page gives a picture", os.path.exists(picture) and os.path.getsize(picture) > 10_000)
        os.write(master, b"\x11")
        until = time.time() + 10
        while exited is None and time.time() < until:
            terminal.read(0.2)
            done, status = os.waitpid(pid, os.WNOHANG)
            exited = os.waitstatus_to_exitcode(status) if done else None
        check("ctrl+q ends mdb with no error", exited == 0, exited)
        check("the record is gone", not glob.glob(f"{STATE}/mdb/instances/*.json"))
finally:
    if exited is None:
        try:
            os.killpg(pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
    shutil.rmtree(STATE, ignore_errors=True)
if failures:
    print("\nmdb wrote:", SEQUENCE.sub(b"", terminal.last).decode(errors="replace")[-2000:])
    for name in ("host.log", "sidecar.log", "ladybird.log"):
        path = os.path.join(OUT, name)
        if os.path.exists(path):
            print(f"\n{name}:\n" + "".join(line[:300] + "\n" for line in open(path, errors="replace").read().splitlines()[-30:]))
sys.exit(1 if failures else 0)
