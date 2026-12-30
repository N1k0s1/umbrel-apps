#!/usr/bin/env python3
"""Reads the people Umbrel Photos has found, and makes one small crop of each. Runs on the Umbrel itself, and only ever reads.

Umbrel keeps which face is whose in its own databases, and has no way to ask for that from outside, so this reads them directly. If an update
to umbrelOS changes them, it stops and says which column is missing instead of guessing.

In, on stdin:  {"groups": [{"id", "key", "anchors": ["<photo>/<face>", ...]}]}   what Sauron has already
Out, on stdout: {"groups": [{"id", "photos", "first", "last", "key", "crop"?, "anchors"}], "moved": {"<old id>": "<new id>"}}
crop is a JPEG in base64, there only when it is new. Whole photos, file names, places and names never leave.
"""
import base64, json, os, sqlite3, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

OWNER = "0"        # umbrelOS's first account
FEWEST = 3         # photos someone has to be in, the same as Umbrel's own People page
MOST, SECONDS = 300, 420  # crops made in one go. The rest come next time.
SIZE, ROOM = 320, 1.8     # pixels, and how much wider than the face a crop is
ANCHORS, TRIES = 24, 4
NEEDS = {
    "umbrel": {"photos_people": "id account_id is_hidden hides_photos cover_content_hash", "photos_faces": "account_id content_hash face person_id clarity at_ms"},
    "embeddings": {"faces": "hash face x y width height score"},
    "files": {"photos_library_items": "account_id root_kind content_hash relative_path kind logical_taken_at taken_at_offset_minutes width height is_hidden"},
}


def stop(why):
    print(why, file=sys.stderr)
    sys.exit(1)


def connect(root):
    at = {"umbrel": "umbrel.db", "embeddings": "embeddings/embeddings.db", "files": "file-index/index.db"}
    c = sqlite3.connect(":memory:", uri=True, timeout=20)
    c.row_factory = sqlite3.Row
    for name, file in at.items():
        file = os.path.join(root, file)
        if not os.path.isfile(file):
            stop(f"Umbrel's database {os.path.basename(file)} is not where it was.")
        c.execute(f"ATTACH ? AS {name}", (f"file:{file}?mode=ro",))
        for table, columns in NEEDS[name].items():
            have = {r["name"] for r in c.execute(f"PRAGMA {name}.table_info({table})")}
            gone = [x for x in columns.split() if x not in have]
            if gone:
                stop(f"umbrelOS changed its photo database: {table} has no {', '.join(gone)}. The face reader needs an update.")
    return c


def kind_of(head):
    """Only these are opened, by what is in the file. ImageMagick reads far more, and some of it can run things."""
    if head.startswith(b"\xff\xd8\xff"): return "jpeg"
    if head.startswith(b"\x89PNG\r\n\x1a\n"): return "png"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP": return "webp"
    if head[4:8] == b"ftyp" and head[8:12] in (b"heic", b"heix", b"heim", b"heis", b"hevc", b"hevx", b"mif1", b"msf1"): return "heic"
    return None


def crop(home, f):
    """The face with some room around it, as a square JPEG. None when the picture cannot be read or is not the one Umbrel saw."""
    path = os.path.realpath(os.path.join(home, f["relative_path"]))
    if not path.startswith(home + os.sep):
        return None
    w, h = f["w"], f["h"]
    side = max(1, min(round(ROOM * max(f["fw"] * w, f["fh"] * h)), w, h))
    x = min(max(0, round((f["x"] + f["fw"] / 2) * w - side / 2)), w - side)
    y = min(max(0, round((f["y"] + f["fh"] / 2) * h - side / 2)), h - side)
    try:
        with open(path, "rb", buffering=0) as file:  # unbuffered, so going back to the start does so for ImageMagick too
            kind = kind_of(file.read(16))
            if not kind:
                return None
            file.seek(0)
            made = subprocess.run(["convert", "-limit", "memory", "256MiB", "-limit", "map", "512MiB", f"{kind}:-[0]", "-auto-orient", "-format", "%w %h\n", "-write", "info:fd:2",
                "-crop", f"{side}x{side}+{x}+{y}", "+repage", "-resize", f"{SIZE}x{SIZE}>", "-background", "white", "-alpha", "remove", "-colorspace", "sRGB", "-strip", "-quality", "82", "jpeg:-"],
                stdin=file, capture_output=True, timeout=60)
    except (OSError, subprocess.TimeoutExpired):
        return None
    # The face is placed by the size Umbrel saw. Any other size means another file, or one turned another way.
    if made.returncode or f"{w} {h}" not in made.stderr.decode("utf8", "replace").splitlines() or not made.stdout.startswith(b"\xff\xd8\xff"):
        return None
    return base64.b64encode(made.stdout).decode()


def day(f):
    try:
        d = datetime(1970, 1, 1, tzinfo=timezone.utc) + timedelta(milliseconds=f["taken"], minutes=f["offset"] or 0)
        return d.date().isoformat() if 1990 <= d.year <= datetime.now().year + 1 else None  # some saved files say 1970
    except (TypeError, OverflowError):
        return None


def main():
    root = os.path.realpath(sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser("~/umbrel"))
    home, until = os.path.join(root, "home"), time.monotonic() + SECONDS
    try:
        known = {g["id"]: g for g in json.loads(sys.stdin.read() or "{}").get("groups", [])}
    except (ValueError, KeyError, TypeError, AttributeError):
        stop("What is already known was not in the right form.")
    c = connect(root)
    # Someone hidden in Umbrel, and any photo in its Hidden section, stays there.
    people = {}
    for r in c.execute("""SELECT p.id, p.cover_content_hash AS cover, f.content_hash AS hash, f.face, f.clarity, f.at_ms, e.x, e.y, e.width AS fw, e.height AS fh, e.score,
          l.relative_path, l.kind, l.logical_taken_at AS taken, l.taken_at_offset_minutes AS offset, l.width AS w, l.height AS h
        FROM umbrel.photos_people p JOIN umbrel.photos_faces f ON f.person_id = p.id AND f.account_id = p.account_id
        JOIN files.photos_library_items l ON l.account_id = p.account_id AND l.content_hash = f.content_hash AND l.root_kind = 'home' AND l.is_hidden = 0
        LEFT JOIN embeddings.faces e ON e.hash = f.content_hash AND e.face = f.face
        WHERE p.account_id = ? AND p.is_hidden = 0 AND p.hides_photos = 0""", (OWNER,)):
        people.setdefault(r["id"], []).append(dict(r))

    groups, wanted = [], []
    for who, faces in people.items():
        photos = {f["hash"]: f for f in faces}
        if len(photos) < FEWEST:
            continue
        faces.sort(key=lambda f: (-(f["clarity"] or 0), f["hash"], f["face"]))
        still = [f for f in faces if f["kind"] == "photo" and f["at_ms"] is None and f["score"] and f["w"] and f["h"]]
        # The cover the owner chose in Umbrel, and then the best face: sure, and big enough in pixels to be worth showing.
        still.sort(key=lambda f: (f["cover"] != f["hash"] if f["cover"] else False, -f["score"] * min(f["fw"] * f["w"], f["fh"] * f["h"], 400)))
        days = sorted(d for d in map(day, photos.values()) if d)
        g = {"id": who, "photos": len(photos), "first": days[0] if days else None, "last": days[-1] if days else None, "key": known.get(who, {}).get("key") or "none",
             "anchors": [f"{f['hash'].hex()}/{f['face']}" for f in faces[:ANCHORS]]}
        groups.append(g)
        name = lambda f: f"{f['hash'].hex()[:12]}-{f['face']}-v1"
        if still and name(still[0]) != known.get(who, {}).get("key"):
            wanted.append((g, [(name(f), f) for f in still[:TRIES]]))
    groups.sort(key=lambda g: -g["photos"])
    wanted.sort(key=lambda x: -x[0]["photos"])

    def make(job):
        g, tries = job
        for key, f in tries:
            if time.monotonic() > until or key == known.get(g["id"], {}).get("key"):
                return
            made = crop(home, f)
            if made:
                g["key"], g["crop"] = key, made
                return
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(make, wanted[:MOST]))

    shown, moved = {g["id"] for g in groups}, {}
    for old, was in known.items():
        if old in shown or not was.get("anchors"):
            continue
        now = set()
        for a in was["anchors"]:
            photo, _, face = a.partition("/")
            r = c.execute("SELECT person_id FROM umbrel.photos_faces WHERE account_id = ? AND content_hash = ? AND face = ?", (OWNER, bytes.fromhex(photo), int(face))).fetchone()
            if r and r["person_id"]:
                now.add(r["person_id"])
        if len(now) == 1 and now <= shown:
            moved[old] = now.pop()
    json.dump({"groups": groups, "moved": moved}, sys.stdout)


if __name__ == "__main__":
    try:
        main()
    except sqlite3.Error as e:
        stop(f"Umbrel's photo database could not be read: {e}")
