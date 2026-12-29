#!/usr/bin/env python3
"""Fetch reciters + surah names from the official mp3quran.net API v3 and bake them into data.js.

Run: python3 build_data.py   (re-run whenever you want the latest reciters)
"""
import json
import os
import re
import urllib.parse
import urllib.request

API = 'https://www.mp3quran.net/api/v3/'
HERE = os.path.dirname(os.path.abspath(__file__))

# Well-known reciters shown first, in this order. Matched loosely against the API names
# (spaces / hamza forms ignored); any that can't be found are skipped with a warning.
POPULAR = ['عبد الباسط عبد الصمد', 'محمود خليل الحصري', 'محمد صديق المنشاوي',
           'ماهر المعيقلي', 'سعد الغامدي', 'عبد الرحمن السديس', 'سعود الشريم', 'ياسر الدوسري',
           'أحمد العجمي', 'ناصر القطامي', 'فارس عباد', 'إدريس أبكر', 'هزاع البلوشي', 'فيصل الهاجري', 'سلمان المطيري']

# Reciters that mp3quran.net doesn't have, from other public libraries. Same shape as the app's own entries: the surahs are
# files 001.mp3 … 114.mp3 under one address. Ids from 800000 up never clash with mp3quran's, and stay below the private
# lists (900000 up), so the public builds include them. Name each source in the app's sources screen too (app.js, sources()).
OTHER = [{'i': 800001, 'n': 'سلمان المطيري',
          'm': [{'i': 800001, 'n': 'حفص عن عاصم - مرتل', 's': 'https://archive.org/download/salman-obaid-al-mutairi/', 'l': '1-114'}]}]

# Reciters left out of the app on purpose (matched like POPULAR: every word must appear).
EXCLUDE = ['مشاري العفاسي']


def get(path):
    req = urllib.request.Request(API + path, headers={'User-Agent': 'quran-app-build'})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def norm(s):
    s = re.sub('[أإآٱ]', 'ا', s).replace('ة', 'ه').replace('ى', 'ي')
    return re.sub(r'\s+', '', s)


def ranges(nums):
    """[1,2,3,5,7,8] -> '1-3,5,7-8' (keeps data.js small; app.js parseList reverses it)."""
    out, i = [], 0
    while i < len(nums):
        j = i
        while j + 1 < len(nums) and nums[j + 1] == nums[j] + 1:
            j += 1
        out.append(str(nums[i]) if i == j else '%d-%d' % (nums[i], nums[j]))
        i = j + 1
    return ','.join(out)


def moshaf_name(n):
    n = re.sub(r'\s+', ' ', n)
    a, _, b = n.partition(' - ')
    return a if a == b else n  # "المصحف المجود - المصحف المجود" -> "المصحف المجود"


def fetch(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15',
                                               'Accept-Language': 'ar'})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read().decode('utf-8')


NAME_RE = r'(للشيخ|للقارىء|للقارئ|بصوت|القارىء|القارئ|الشيخ)?\s*ياسر( بن راشد)? الدوسر[يى]'


def tidy(t):
    t = re.sub(NAME_RE, ' ', t)
    t = re.sub(r'\|.*$|[A-Za-z\'].*$|\(\(|\)\)|\.\.+|1435(\s*هـ)?|_', ' ', t)
    t = re.sub(r'(?<=[\u0600-\u06FF])(?=\d)|(?<=\d)(?=[\u0600-\u06FF])', ' ', t)  # 'الأنعام74' reads backwards without a space
    t = re.sub(r'\s+', ' ', t).strip(' -')
    return re.sub(r'\s*بصوت$', '', t) or 'تلاوة'


def archive_moshaf(item, mid, name):
    """Extra list from an archive.org item: { i, n, x: [[title, mp3 url], …] }. Titles come from the files' ID3 tags."""
    d = json.loads(fetch('https://archive.org/metadata/' + item))
    files = []
    for f in d['files']:
        if not f['name'].lower().endswith('.mp3') or not f.get('title'):
            continue
        t = f['title']
        try:
            t = t.encode('latin1').decode('utf-8')  # some tags were stored as mis-decoded UTF-8
        except (UnicodeEncodeError, UnicodeDecodeError):
            pass
        files.append({'t': re.sub(r'^\d+', '', t), 'len': float(f.get('length') or 0), 'size': int(f.get('size') or 0),
                      'u': 'https://archive.org/download/%s/%s' % (item, urllib.parse.quote(f['name']))})
    files.sort(key=lambda f: f['size'])  # smaller copy first, so the duplicate that is kept downloads faster
    keep = []
    for f in files:  # the item holds some recordings twice under different names: same length = same recording
        if not any(abs(f['len'] - k['len']) < 3 for k in keep):
            keep.append(f)

    def key(f):
        night = re.search(r'ليلة (\d+)', f['t'])
        n = 1 if 'الأولى' in f['t'] else int(night.group(1)) if night else 99
        kind = 2 if 'دعاء' in f['t'] and f['len'] < 1200 else 1 if 'سورة' in f['t'] and not night else 0
        return kind, n
    keep.sort(key=key)
    return {'i': mid, 'n': name, 'x': [[tidy(f['t']), f['u']] for f in keep]}


def youtube_moshaf(playlist, mid, name):
    """Extra list from a YouTube playlist: { i, n, yt: 1, x: [[title, video id], …] }; it plays in YouTube's own player."""
    t = fetch('https://www.youtube.com/playlist?list=%s&hl=ar' % playlist)
    data = json.loads(re.search(r'var ytInitialData = (\{.*?\});</script>', t).group(1))
    out = []

    def walk(o):
        if isinstance(o, dict):
            v = o.get('lockupViewModel')
            if v and v.get('contentId'):
                title = v.get('metadata', {}).get('lockupMetadataViewModel', {}).get('title', {}).get('content', '')
                out.append([tidy(title), v['contentId']])
            for x in o.values():
                walk(x)
        elif isinstance(o, list):
            for x in o:
                walk(x)
    walk(data)
    return {'i': mid, 'n': name, 'yt': 1, 'x': out}


# Private extra lists: kept in private_lists.json (not in the public repo) and written to data-extra.js,
# which index.html loads after data.js when it exists. Format (ids above 900000 never clash with mp3quran's):
#   {"<reciter id>": [["archive", "<archive.org item>", 900001, "<list name>"],
#                     ["youtube", "<playlist id>", 900002, "<list name>"]]}
def load_extras():
    path = os.path.join(HERE, 'private_lists.json')
    if not os.path.exists(path):
        return {}
    kinds = {'archive': archive_moshaf, 'youtube': youtube_moshaf}
    return {int(rid): [(kinds[k], src, mid, name) for k, src, mid, name in lists]
            for rid, lists in json.load(open(path, encoding='utf-8')).items()}


def main():
    suwar = sorted(get('suwar?language=ar')['suwar'], key=lambda s: s['id'])
    assert [s['id'] for s in suwar] == list(range(1, 115)), 'unexpected suwar list'
    reciters = get('reciters?language=ar')['reciters']

    out, extras, extra_out = [], load_extras(), {}
    for r in reciters:
        ms = []
        for m in r['moshaf']:
            nums = sorted({int(x) for x in m['surah_list'].split(',') if x.strip()})
            if nums and m['server'].startswith('http'):
                ms.append({'i': m['id'], 'n': moshaf_name(m['name'].strip()),
                           's': m['server'].replace('http://', 'https://'), 'l': ranges(nums), 'c': len(nums)})
        if not ms:
            continue
        # Default moshaf first: Hafs murattal, then the most complete.
        ms.sort(key=lambda m: (m['n'] != 'حفص عن عاصم - مرتل', 'حفص' not in m['n'], -m['c']))
        for m in ms:
            del m['c']
        for make, src, mid, mname in extras.get(r['id'], []):
            try:
                ex = make(src, mid, mname)
                print('extra list: %s (%d)' % (ex['n'], len(ex['x'])))
                if ex['x']:
                    extra_out.setdefault(r['id'], []).append(ex)
            except Exception as e:  # a changed page must not break the build: skip that list
                print('skip extra list:', e)
        name = r['name'].strip()
        if any(all(norm(t) in norm(name) for t in q.split()) for q in EXCLUDE):
            print('excluded:', name)
            continue
        first = norm(name)[:1]
        out.append({'i': r['id'], 'n': name, 'k': first, 'm': ms})

    out += [dict(r, k=norm(r['n'])[:1], m=[dict(m) for m in r['m']]) for r in OTHER]

    popular, used = [], set()
    for q in POPULAR:
        toks = [norm(t) for t in q.split()]
        hits = [r for r in out if r['i'] not in used and all(t in norm(r['n']) for t in toks)]
        if not hits:
            print('skip (not found):', q)
            continue
        hit = min(hits, key=lambda r: len(r['n']))
        if len(hits) > 1:
            print('note: %s matched %s, using %s' % (q, [h['n'] for h in hits], hit['n']))
        used.add(hit['i'])
        popular.append(dict(hit, p=1))
    rest = sorted((r for r in out if r['i'] not in used), key=lambda r: norm(r['n']))

    data = popular + rest
    js = ('// Generated by build_data.py from https://www.mp3quran.net/api/v3 — do not edit by hand.\n'
          'var SUWAR = ' + json.dumps([s['name'] for s in suwar], ensure_ascii=False, separators=(',', ':')) + ';\n'
          'var RECITERS = ' + json.dumps(data, ensure_ascii=False, separators=(',', ':')).replace('},{"i"', '},\n{"i"') + ';\n')
    with open(os.path.join(HERE, 'data.js'), 'w', encoding='utf-8') as f:
        f.write(js)
    write_extra(extra_out)
    print('reciters: %d (popular %d), moshaf: %d, data.js: %d KB' % (
        len(data), len(popular), sum(len(r['m']) for r in data), len(js.encode()) // 1024))


def write_extra(extra):
    """data-extra.js: adds the private lists to their reciters' pages (no file when there are none)."""
    path = os.path.join(HERE, 'data-extra.js')
    if not extra:
        if os.path.exists(path):
            os.remove(path)
        return
    with open(path, 'w', encoding='utf-8') as f:
        f.write('// Private lists, generated by build_data.py from private_lists.json. Not in the public repo.\n'
                '(function (x) { RECITERS.forEach(function (r) { if (x[r.i]) r.m = r.m.concat(x[r.i]); }); })(' +
                json.dumps({str(k): v for k, v in extra.items()}, ensure_ascii=False, separators=(',', ':')) + ');\n')


if __name__ == '__main__':
    main()
