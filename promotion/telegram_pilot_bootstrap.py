import json, os, urllib.request, urllib.error, html
token=os.environ["TELEGRAM_BOT_TOKEN"].strip()
chat=os.environ["TELEGRAM_CHAT_ID"].strip()
def api(method, **data):
    req=urllib.request.Request("https://api.telegram.org/bot"+token+"/"+method,
        data=json.dumps(data).encode(), headers={"Content-Type":"application/json"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            out=json.load(r)
    except urllib.error.HTTPError as e:
        out=json.load(e)
    if not out.get("ok"):
        raise RuntimeError(f"{method}: {out.get('description','request failed')}")
    return out["result"]

me=api("getMe")
info=api("getChat",chat_id=chat)
if info.get("username","").lower()!="specavtoportal" or info.get("type")!="channel":
    raise SystemExit("Wrong Telegram destination")
member=api("getChatMember",chat_id=chat,user_id=me["id"])
desc="СпецАвтоПортал для перевозчиков и владельцев автопарков: памятки перед рейсом, расчёты загрузки и затрат, важные изменения правил с источниками. Главное по рынку грузовиков, прицепов и полуприцепов. Калькуляторы: https://spec-avtoportal.ru/tools/"
if not member.get("can_post_messages"):
    raise SystemExit("Bot lacks permission to publish")
print(json.dumps({"op":"preflight","can_change_info":member.get("can_change_info"),
    "can_edit_messages":member.get("can_edit_messages"),"can_invite_users":member.get("can_invite_users"),
    "previous_description":info.get("description"),"previous_pinned":(info.get("pinned_message") or {}).get("message_id"),
    "members":api("getChatMemberCount",chat_id=chat)},ensure_ascii=False),flush=True)
old_pin=info.get("pinned_message") or {}
if "Начните здесь" in (old_pin.get("text") or ""):
    raise SystemExit("Welcome post already pinned; do not repeat bootstrap")
if member.get("can_change_info"):
    api("setChatDescription",chat_id=chat,description=desc)
    assert api("getChat",chat_id=chat)["description"]==desc
    print('{"op":"description_verified"}',flush=True)

def post(text):
    return api("sendMessage",chat_id=chat,text=text,parse_mode="HTML",
               disable_notification=True,link_preview_options={"is_disabled":True})["message_id"]

first=post("""<b>Шпаргалка: сколько европаллет войдёт в фуру?</b>

Для кузова 13,6 × 2,45 м и европаллет 1200 × 800 мм: 3 паллеты поперёк занимают 2,40 м, а 11 рядов вдоль — 13,20 м. Получается <b>33 места на полу</b> при ровной укладке в один ярус.

Перед загрузкой проверьте три вещи:
• Измерьте полезные размеры кузова и проём. Учитывайте выступы, упаковку и нужные зазоры.
• Посчитайте массу паллет вместе с грузом и тарой. Например, 33 × 500 кг = 16,5 т.
• Проверьте допустимую массу и нагрузку на каждую ось, а также схему крепления. Если паллеты поместились, это ещё не значит, что загрузка допустима.

<a href="https://spec-avtoportal.ru/tools/skolko-pallet-v-furu/?utm_source=telegram&amp;utm_medium=post&amp;utm_campaign=tg_practical_pilot">Рассчитать для своего кузова ↗</a>""")
print(json.dumps({"op":"pallet_post","id":first}),flush=True)
welcome=post(f"""<b>Начните здесь: СпецАвтоПортал для перевозчиков</b>

Здесь не нужно читать всю новостную ленту. Собираем то, что пригодится в работе: памятки перед рейсом, примеры расчётов и изменения правил с указанием источника.

• <a href="https://t.me/specavtoportal/{first}">Сколько европаллет войдёт в фуру: пример и три проверки</a>
• <a href="https://spec-avtoportal.ru/tools/?utm_source=telegram&amp;utm_medium=pinned&amp;utm_campaign=tg_practical_pilot">Калькуляторы для перевозчиков</a>
• <a href="https://spec-avtoportal.ru/knowledge.html">База знаний: нормы и разборы</a>

Если памятка пригодилась, перешлите её диспетчеру или водителю.""")
print(json.dumps({"op":"welcome_post","id":welcome}),flush=True)
if member.get("can_edit_messages"):
    api("pinChatMessage",chat_id=chat,message_id=welcome,disable_notification=True)
    assert api("getChat",chat_id=chat)["pinned_message"]["message_id"]==welcome
    print(json.dumps({"op":"pin_verified","id":welcome}),flush=True)
if member.get("can_invite_users"):
    invites={}
    for label in ("site","youtube","tiktok","instagram"):
        link=api("createChatInviteLink",chat_id=chat,name="pilot-2026-11-"+label,creates_join_request=False)
        invites[label]=link["invite_link"]
        print(json.dumps({"op":"invite_created","source":label}),flush=True)
    with open(os.path.join(os.environ["RUNNER_TEMP"],"telegram-pilot-invites.json"),"w") as out:
        json.dump(invites,out)
