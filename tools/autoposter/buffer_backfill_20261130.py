import json, os, pathlib, re, subprocess, sys, time, urllib.request
from src.publish.buffer import _graphql, list_channels, create_video_post, fetch_post
def _with_site_link(text, platform):
    site = "https://spec-avtoportal.ru/"
    if site.rstrip("/") not in text:
        text += "\n\nПодробнее на сайте: " + site
    def tag(match):
        url = match.group(0)
        if "utm_source=" in url:
            return url
        return url + ("&" if "?" in url else "?") + f"utm_source={platform}&utm_medium=video&utm_campaign=shorts"
    return re.sub(r"https://spec-avtoportal\.ru/[^\s)\]]*", tag, text)


ITEMS = [
 ("testdrive:why#2", 45312615885, ("instagram",)),
 ("2a761257c9d1", 45353237095, ("tiktok", "instagram")),
 ("c3372408c898", 45465787183, ("tiktok", "instagram")),
 ("df4fdca54a97", 45514551663, ("tiktok", "instagram")),
 ("f81b200099ac", 45780369190, ("tiktok", "instagram")),
 ("9ea53e552d42", 46030811452, ("tiktok", "instagram")),
 ("a10f5d8676cb", 46163354514, ("tiktok", "instagram")),
 ("c50ff18126ed", 46195469827, ("tiktok", "instagram")),
 ("guide:karta-voditelya", 46316561920, ("tiktok", "instagram")),
]
REPO = "MakeMamaMad/site-engine"
TMP = pathlib.Path(os.environ["RUNNER_TEMP"]) / "spec-backfill-20261130"
TMP.mkdir(exist_ok=True)
REPORT = TMP / "report.jsonl"
KEY = os.environ["BUFFER_API_KEY"].strip()
MODE = os.environ["BACKFILL_MODE"]
if MODE not in {"audit", "pilot", "all", "verify"}:
    raise SystemExit("Unexpected mode")

def record(**fields):
    line = json.dumps(fields, ensure_ascii=False)
    with REPORT.open("a", encoding="utf-8") as out:
        out.write(line + "\n")
    print(line, flush=True)

def norm(text):
    return " ".join(re.findall(r"\w+", text.casefold().replace("ё", "е")))

def same(a, b):
    return bool(a and b and (a == b or (min(len(a), len(b)) >= 55 and (a.startswith(b) or b.startswith(a)))))

def lookup(channel):
    q = """
    query Recent($input: PostsInput!, $after: String) {
      posts(first: 100, after: $after, input: $input) {
        edges { node { id text createdAt status schedulingType notificationStatus } }
        pageInfo { hasNextPage endCursor }
      }
    }"""
    result, after = [], None
    for _ in range(4):
        batch = _graphql(KEY, q, {"input": {"organizationId": channel["organizationId"],
            "sort": [{"field": "createdAt", "direction": "desc"}],
            "filter": {"channelIds": [channel["id"]]}}, "after": after})["posts"]
        for edge in batch["edges"]:
            if edge.get("node"):
                result.append(edge["node"])
        if result and str(result[-1].get("createdAt") or "") < "2026-11-22":
            return result
        if not batch["pageInfo"]["hasNextPage"]:
            return result
        after = batch["pageInfo"]["endCursor"]
        if not after:
            break
    raise RuntimeError("Recent Buffer history incomplete")

def prior(posts, caption):
    wanted = norm(caption)
    for post in posts:
        if post.get("status") not in {"error", "failed", "draft"} and same(norm(post.get("text") or ""), wanted):
            return post
    return None

if MODE == "verify":
    query = """query Verify($id: PostId!) { post(input:{id:$id}) {
      id status schedulingType notificationStatus externalLink error { message rawError }
    } }"""
    ids = [
      ("a10f5d8676cb", "tiktok", "6b0d0ddb3e3c7401221e2e31"),
      ("guide:karta-voditelya", "tiktok", "6b0d0e0ff861a56d875e118c"),
      ("guide:karta-voditelya", "instagram", "6b0d0e1bfdca5b489438fcf5"),
    ]
    for key, service, pid in ids:
        for attempt in range(16):
            post = _graphql(KEY, query, {"id": pid})["post"]
            status = post["status"]
            if status in {"sent", "published", "error", "failed"} or post.get("error") or attempt == 15:
                record(key=key, service=service, event="readback", post=pid,
                       status=status, notificationStatus=post.get("notificationStatus"),
                       error=post.get("error"), url=post.get("externalLink"))
                break
            time.sleep(10)
    sys.exit(0)


channels = {}
for service in ("tiktok", "instagram"):
    matches = [row for row in list_channels(KEY) if row.get("service") == service
               and any(str(row.get(f) or "").strip().lower() == "specavtoportal" for f in ("name", "displayName"))]
    if len(matches) != 1 or matches[0].get("isQueuePaused") is not False:
        raise SystemExit(f"{service}: target not unique or queue paused")
    channels[service] = matches[0]
history = {k:lookup(v) for k,v in channels.items()}
release = json.loads(subprocess.check_output(["gh","release","view","buffer-media","-R",REPO,"--json","assets"], text=True))
assets = {x["name"]: x["size"] for x in release["assets"]}
plans = []
for key, run, targets in ITEMS:
    folder = TMP / str(run)
    subprocess.run(["gh","run","download",str(run),"-R",REPO,"-n",f"social-shorts-v2-output-{run}","-D",str(folder)], check=True)
    manifest = json.loads((folder/"manifest.json").read_text(encoding="utf-8"))
    if manifest["content_key"] != key:
        raise RuntimeError(f"Unexpected artifact identity: {run}")
    for service in targets:
        cap = (folder/f"caption_{service}.txt").read_text(encoding="utf-8").strip()
        if not cap:
            raise RuntimeError(f"Missing caption: {key} {service}")
        caption = _with_site_link(cap, service)
        asset = f"{service}-{run}.mp4"
        media = folder / ("master.mp4" if service == "instagram" else "tiktok.mp4")
        if assets.get(asset) != media.stat().st_size or media.stat().st_size < 10000:
            raise RuntimeError(f"Existing hosted video does not match artifact size: {asset}")
        url = f"https://github.com/{REPO}/releases/download/buffer-media/{asset}"
        existing = prior(history[service], caption) or prior(history[service], cap)
        if existing:
            record(key=key, service=service, event="existing", post=existing["id"], status=existing["status"])
        else:
            plans.append((key, service, url, caption))
            record(key=key, service=service, event="ready")
if MODE == "audit":
    sys.exit(0)

pending = []
for key, service, url, caption in plans:
    if MODE == "pilot" and key != "2a761257c9d1":
        continue
    try:
        post = create_video_post(api_key=KEY, service=service, channel_id=channels[service]["id"],
                                 video_url=url, text=caption)
        record(key=key, service=service, event="created", post=post["id"], status=post["status"],
               schedulingType=post.get("schedulingType"))
        if str(post.get("schedulingType") or "").lower() != "automatic":
            raise RuntimeError("Non-automatic post; stopping")
        pending.append((key, service, post["id"]))
    except Exception as exc:
        record(key=key, service=service, event="create_error", error=str(exc)[:450])
        break
    time.sleep(2)
# Readback independent of accepting the mutation.
for attempt in range(12):
    if not pending:
        break
    time.sleep(10)
    still = []
    for key, service, pid in pending:
        try:
            post = fetch_post(KEY, pid)
            status = str(post["status"]).lower()
            if status in {"sent", "published", "error", "failed"} or post.get("error") or attempt == 11:
                record(key=key, service=service, event="readback", post=pid, status=status,
                       notificationStatus=post.get("notificationStatus"), error=post.get("error"))
            else:
                still.append((key,service,pid))
        except Exception as exc:
            record(key=key,service=service,event="readback_error",post=pid,error=str(exc)[:450])
    pending = still
