#!/usr/bin/env python3
"""Talks to the control socket of a running mdb-tgk-host (MDB_SPIKE_DEBUG=<dir>).

  ctl.py <dir> eval '<javascript expression>'   prints the value as JSON
  ctl.py <dir> shot <out.png>                   saves what the page shows now
"""
import json, os, shutil, socket, sys, time

folder, command = sys.argv[1], sys.argv[2]
line = "shot" if command == "shot" else "eval " + " ".join(sys.argv[3].split("\n"))
sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
sock.connect(os.path.join(folder, "ctl.sock"))
sock.sendall(line.encode() + b"\n")
request = sock.makefile().readline().strip()
if request == "error":
    sys.exit("the host refused the request")
name = f"shot-{request}.png" if command == "shot" else f"reply-{request}.json"
path = os.path.join(folder, name)
until = time.time() + 10
while not os.path.exists(path) or os.path.getsize(path) == 0:
    if time.time() > until:
        sys.exit(f"no answer for request {request}")
    time.sleep(0.02)
time.sleep(0.02)
if command == "shot":
    shutil.move(path, sys.argv[3])
    print(sys.argv[3])
else:
    reply = json.load(open(path))
    os.remove(path)
    if "error" in reply:
        sys.exit("page error: " + reply["error"])
    print(json.dumps(reply["value"]))
